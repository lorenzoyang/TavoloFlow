using System.Net;
using System.Text.Json;
using Form = System.Collections.Generic.KeyValuePair<string, string>[];

namespace TavoloFlow.Api.Payments;

// The write permissions a restaurant's restricted key needs, named after the rows of Stripe's dashboard.
// Write includes read, so the key needs no read permission besides these.
public enum StripePermission
{
    CheckoutSessions,
    PaymentIntents,
    ChargesAndRefunds,
    WebhookEndpoints,
}

public enum StripeFailure
{
    // 401 or 403: the key was revoked or lacks a permission.
    KeyRefused,

    // No answer, a timeout, 429 or 5xx: worth trying again later.
    Unavailable,

    // Any other 4xx: this request cannot succeed as sent.
    Rejected,
}

// Thrown after StripeClient logged the failure, so callers only translate it.
public sealed class StripeException(StripeFailure failure)
    : Exception($"The Stripe call failed: {failure}.")
{
    public StripeFailure Failure { get; } = failure;
}

public sealed record StripeWebhook(string Id, string Url);

public sealed record CreatedStripeWebhook(string Id, string Secret);

// Stripe's REST API with each restaurant's own restricted key, sent per request and never as a default
// header. The named HttpClient has no default loggers and follows no redirects, and every call pins the
// API version measured in the sandbox (design §12, step 12), so responses keep their shape when the
// account upgrades. A failure logs one warning with the restaurant, the HTTP status and Stripe's error
// type and code: never the key, a request or response body, or Stripe's message, which names the key's
// last characters and the account.
public sealed class StripeClient(IHttpClientFactory clients, ILogger<StripeClient> logger)
{
    public const string HttpClientName = "stripe";
    public const string Endpoint = "https://api.stripe.com";
    public const string ApiVersion = "2026-11-18.endive";
    public const string WebhookEvent = "checkout.session.completed";
    public const int MaxIdLength = 255;

    // Each probe writes with deliberately invalid parameters, so nothing is ever created. Stripe checks
    // the key's permission before the parameters and the object (measured in the sandbox): 403 without
    // the permission, 400 or 404 with it.
    private static readonly (StripePermission Permission, string Path, Form Form)[] Probes =
    [
        (
            StripePermission.CheckoutSessions,
            "/v1/checkout/sessions",
            [new("mode", "tavoloflow_probe")]
        ),
        (StripePermission.PaymentIntents, "/v1/payment_intents/pi_tavoloflow_probe/capture", []),
        (
            StripePermission.ChargesAndRefunds,
            "/v1/refunds",
            [new("payment_intent", "pi_tavoloflow_probe")]
        ),
        (StripePermission.WebhookEndpoints, "/v1/webhook_endpoints", [new("url", "invalid")]),
    ];

    public async Task<StripePermission[]> MissingPermissionsAsync(
        string key,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var replies = await Task.WhenAll(
            Probes.Select(probe => SendAsync(HttpMethod.Post, probe.Path, key, probe.Form, ct))
        );
        var missing = new List<StripePermission>();
        foreach (var (probe, reply) in Probes.Zip(replies))
        {
            if (reply.Status == HttpStatusCode.Forbidden)
                missing.Add(probe.Permission);
            else if (reply.Status is not (HttpStatusCode.BadRequest or HttpStatusCode.NotFound))
                throw Fail(reply, "permission check", restaurantId);
        }
        return missing.ToArray();
    }

    // Stripe allows 16 webhooks per account, so one page holds them all.
    public async Task<StripeWebhook[]> ListWebhooksAsync(
        string key,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Get,
            "/v1/webhook_endpoints?limit=100",
            key,
            null,
            ct
        );
        if (
            !Succeeded(reply)
            || !reply.Body.TryGetProperty("data", out var data)
            || data.ValueKind != JsonValueKind.Array
        )
            throw Fail(reply, "webhook list", restaurantId);
        return data.EnumerateArray()
            .Select(webhook => (Id: Text(webhook, "id"), Url: Text(webhook, "url")))
            .Where(webhook => webhook.Id is not null && webhook.Url is not null)
            .Select(webhook => new StripeWebhook(webhook.Id!, webhook.Url!))
            .ToArray();
    }

    // The signing secret appears only in this response; a later read of the webhook never returns it.
    public async Task<CreatedStripeWebhook> CreateWebhookAsync(
        string key,
        string url,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Post,
            "/v1/webhook_endpoints",
            key,
            [
                new("url", url),
                new("enabled_events[]", WebhookEvent),
                new("api_version", ApiVersion),
                new("description", "TavoloFlow"),
            ],
            ct
        );
        if (
            Succeeded(reply)
            && Text(reply.Body, "id") is { Length: > 0 and <= MaxIdLength } id
            && Text(reply.Body, "secret") is { Length: > 0 } secret
        )
            return new(id, secret);
        throw Fail(reply, "webhook creation", restaurantId);
    }

    // Best effort: true once the webhook is gone, including when Stripe no longer had it.
    public async Task<bool> TryDeleteWebhookAsync(
        string key,
        string id,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Delete,
            $"/v1/webhook_endpoints/{Uri.EscapeDataString(id)}",
            key,
            null,
            ct
        );
        if (Succeeded(reply) || reply.Status == HttpStatusCode.NotFound)
            return true;
        _ = Fail(reply, "webhook deletion", restaurantId);
        return false;
    }

    private async Task<Reply> SendAsync(
        HttpMethod method,
        string path,
        string key,
        Form? form,
        CancellationToken ct
    )
    {
        using var request = new HttpRequestMessage(method, Endpoint + path);
        request.Headers.Authorization = new("Bearer", key);
        request.Headers.Add("Stripe-Version", ApiVersion);
        if (form is not null)
            request.Content = new FormUrlEncodedContent(form);
        try
        {
            using var response = await clients.CreateClient(HttpClientName).SendAsync(request, ct);
            var body = await response.Content.ReadAsByteArrayAsync(ct);
            try
            {
                return new(
                    response.StatusCode,
                    JsonSerializer.Deserialize<JsonElement>(body),
                    null
                );
            }
            catch (JsonException) when (!response.IsSuccessStatusCode)
            {
                // A proxy's error page: the status still tells what happened.
                return new(response.StatusCode, default, null);
            }
        }
        catch (Exception error)
            when (error is HttpRequestException or JsonException
                || (error is OperationCanceledException && !ct.IsCancellationRequested)
            )
        {
            return new(null, default, error.GetType().Name);
        }
    }

    private static bool Succeeded(Reply reply) =>
        reply.Status is >= HttpStatusCode.OK and < HttpStatusCode.MultipleChoices
        && reply.Body.ValueKind == JsonValueKind.Object;

    private StripeException Fail(Reply reply, string operation, Guid restaurantId)
    {
        if (reply.Status is { } status)
        {
            var error =
                reply.Body.ValueKind == JsonValueKind.Object
                && reply.Body.TryGetProperty("error", out var value)
                    ? value
                    : default;
            logger.LogWarning(
                "Stripe {Operation} for restaurant {RestaurantId} failed with HTTP {Status} ({ErrorType}, {ErrorCode}).",
                operation,
                restaurantId,
                (int)status,
                Text(error, "type"),
                Text(error, "code")
            );
        }
        else
            logger.LogWarning(
                "Stripe {Operation} for restaurant {RestaurantId} failed: {Failure}.",
                operation,
                restaurantId,
                reply.Failure
            );
        return new(
            reply.Status switch
            {
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => StripeFailure.KeyRefused,
                null
                or HttpStatusCode.TooManyRequests
                or >= HttpStatusCode.InternalServerError
                or < HttpStatusCode.BadRequest => StripeFailure.Unavailable,
                _ => StripeFailure.Rejected,
            }
        );
    }

    private static string? Text(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object
        && element.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private readonly record struct Reply(HttpStatusCode? Status, JsonElement Body, string? Failure);
}
