using System.Globalization;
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

// One payment page for an online order: a single line ("Order #12") with the amount to hold. Every value
// comes from the request row, so creating it again with the same idempotency key sends the same
// parameters, which Stripe requires (design §12, step 12).
public sealed record StripeCheckoutInput(
    Guid RequestId,
    string LineName,
    long AmountCents,
    string Currency,
    string Locale,
    DateTime ExpiresAt,
    string SuccessUrl,
    string CancelUrl
);

public sealed record CreatedStripeCheckout(string Id, string Url);

// A payment page as Stripe reports it now. Status is open, complete or expired; Url exists while open.
public sealed record StripeCheckout(
    string Id,
    string Status,
    string? ClientReferenceId,
    string? Currency,
    long? AmountTotal,
    string? Url,
    StripePaymentIntent? PaymentIntent
);

// AuthorizedAt is when the card was authorized: the latest charge's creation (measured in the sandbox).
public sealed record StripePaymentIntent(
    string Id,
    string Status,
    long? Amount,
    long? AmountCapturable,
    string? Currency,
    DateTime? AuthorizedAt
);

// A payment intent as Stripe reports it: Status is requires_capture while held, succeeded once
// captured and canceled once the hold is released; AmountReceived is what was captured. AmountRefunded
// is its charge's refunded total, dashboard refunds included, read only with the charge expanded.
public sealed record StripePaymentState(
    string Id,
    string Status,
    long? Amount,
    long? AmountReceived,
    long? AmountRefunded,
    string? Currency,
    long? AmountCapturable
);

// Stripe's REST API with each restaurant's own restricted key, sent per request and never as a default
// header. The named HttpClient has no default loggers and follows no redirects, and every call pins the
// API version measured in the sandbox (design §12, step 12), so responses keep their shape when the
// account upgrades. A failure logs one warning with the restaurant, the HTTP status and Stripe's error
// type and code: never the key, a request or response body, or Stripe's message, which names the key's
// last characters and the account.
public sealed class StripeClient(IHttpClientFactory clients, ILogger<StripeClient> logger)
{
    public const string HttpClientName = "stripe";
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);
    public const string Endpoint = "https://api.stripe.com";
    public const string ApiVersion = "2026-11-18.endive";
    public const string WebhookEvent = "checkout.session.completed";
    public const int MaxIdLength = 255;
    public const string CheckoutComplete = "complete";
    public const string CheckoutOpen = "open";
    public const string CheckoutExpired = "expired";
    public const string RequiresCapture = "requires_capture";
    public const string CapturedStatus = "succeeded";
    public const string CanceledStatus = "canceled";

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

    // A payment page that holds the amount for capture on acceptance: cards only (Apple Pay and Google
    // Pay included), without Link, in the customer's language. The idempotency key is the request's, so a
    // repeat returns the same page instead of a second one the customer could also pay.
    public async Task<CreatedStripeCheckout> CreateCheckoutAsync(
        string key,
        StripeCheckoutInput input,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Post,
            "/v1/checkout/sessions",
            key,
            [
                new("mode", "payment"),
                new("client_reference_id", input.RequestId.ToString("D")),
                new("line_items[0][quantity]", "1"),
                new("line_items[0][price_data][currency]", input.Currency),
                new(
                    "line_items[0][price_data][unit_amount]",
                    input.AmountCents.ToString(CultureInfo.InvariantCulture)
                ),
                new("line_items[0][price_data][product_data][name]", input.LineName),
                new("payment_intent_data[capture_method]", "manual"),
                new("allowed_payment_method_types[]", "card"),
                new("wallet_options[link][display]", "never"),
                new("locale", input.Locale),
                new(
                    "expires_at",
                    new DateTimeOffset(input.ExpiresAt, TimeSpan.Zero)
                        .ToUnixTimeSeconds()
                        .ToString(CultureInfo.InvariantCulture)
                ),
                new("success_url", input.SuccessUrl),
                new("cancel_url", input.CancelUrl),
            ],
            ct,
            $"checkout:{input.RequestId:D}"
        );
        if (
            Succeeded(reply)
            && Text(reply.Body, "id") is { Length: > 0 and <= MaxIdLength } id
            && Text(reply.Body, "url") is { } url
            && url.StartsWith("https://", StringComparison.Ordinal)
        )
            return new(id, url);
        throw Fail(reply, "checkout creation", restaurantId);
    }

    // The payment page with its payment intent and that intent's latest charge, in one read.
    public async Task<StripeCheckout> GetCheckoutAsync(
        string key,
        string id,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Get,
            $"/v1/checkout/sessions/{Uri.EscapeDataString(id)}?expand[]=payment_intent.latest_charge",
            key,
            null,
            ct
        );
        if (
            !Succeeded(reply)
            || Text(reply.Body, "id") is not { } sessionId
            || sessionId != id
            || Text(reply.Body, "status") is not { } status
            || status is not (CheckoutOpen or CheckoutComplete or CheckoutExpired)
        )
            throw Fail(reply, "checkout read", restaurantId);
        StripePaymentIntent? intent = null;
        if (
            reply.Body.TryGetProperty("payment_intent", out var value)
            && value.ValueKind == JsonValueKind.Object
            && Text(value, "id") is { } intentId
            && Text(value, "status") is { } intentStatus
        )
        {
            if (intentId.Length is 0 or > MaxIdLength)
                throw Fail(reply, "checkout read", restaurantId);
            DateTime? authorizedAt = null;
            if (
                value.TryGetProperty("latest_charge", out var charge)
                && Number(charge, "created") is { } created
            )
            {
                if (
                    created < DateTimeOffset.MinValue.ToUnixTimeSeconds()
                    || created > DateTimeOffset.MaxValue.ToUnixTimeSeconds()
                )
                    throw Fail(reply, "checkout read", restaurantId);
                authorizedAt = DateTimeOffset.FromUnixTimeSeconds(created).UtcDateTime;
            }
            intent = new(
                intentId,
                intentStatus,
                Number(value, "amount"),
                Number(value, "amount_capturable"),
                Text(value, "currency"),
                authorizedAt
            );
        }
        return new(
            sessionId,
            status,
            Text(reply.Body, "client_reference_id"),
            Text(reply.Body, "currency"),
            Number(reply.Body, "amount_total"),
            Text(reply.Body, "url"),
            intent
        );
    }

    // The request's idempotency key protects concurrent captures. A replay can return an
    // old answer and Stripe eventually drops keys, so acceptance checks the intent first.
    public async Task<StripePaymentState> CaptureAsync(
        string key,
        string paymentIntentId,
        Guid requestId,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Post,
            $"/v1/payment_intents/{Uri.EscapeDataString(paymentIntentId)}/capture",
            key,
            [],
            ct,
            $"capture:{requestId:D}"
        );
        return Intent(reply, paymentIntentId, "capture", restaurantId);
    }

    // Acceptance and settlement both need the charge's current refunded total.
    public async Task<StripePaymentState> GetPaymentIntentAsync(
        string key,
        string paymentIntentId,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Get,
            $"/v1/payment_intents/{Uri.EscapeDataString(paymentIntentId)}?expand[]=latest_charge",
            key,
            null,
            ct
        );
        return Intent(reply, paymentIntentId, "payment intent read", restaurantId);
    }

    // Releases a hold that was never captured. Releasing costs nothing, unlike a refund.
    public async Task<StripePaymentState> CancelAsync(
        string key,
        string paymentIntentId,
        Guid requestId,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var reply = await SendAsync(
            HttpMethod.Post,
            $"/v1/payment_intents/{Uri.EscapeDataString(paymentIntentId)}/cancel",
            key,
            [],
            ct,
            $"cancel:{requestId:D}"
        );
        return Intent(reply, paymentIntentId, "hold release", restaurantId);
    }

    // Refunds part of a captured payment. The idempotency key names the amount, because Stripe refuses a
    // key repeated with other parameters; callers read what was already refunded first, so a later
    // retry asks only for the rest under its own key. True once Stripe accepted the refund (it reaches
    // the card days later). A refund requiring further action remains unsettled.
    public async Task<bool> RefundAsync(
        string key,
        string paymentIntentId,
        long amountCents,
        string idempotencyId,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var amount = amountCents.ToString(CultureInfo.InvariantCulture);
        var reply = await SendAsync(
            HttpMethod.Post,
            "/v1/refunds",
            key,
            [new("payment_intent", paymentIntentId), new("amount", amount)],
            ct,
            $"refund:{idempotencyId}:{amount}"
        );
        if (
            !Succeeded(reply)
            || Text(reply.Body, "payment_intent") != paymentIntentId
            || Number(reply.Body, "amount") != amountCents
            || Text(reply.Body, "status") is not { } status
        )
            throw Fail(reply, "refund", restaurantId);
        return status is "pending" or "succeeded";
    }

    private StripePaymentState Intent(
        Reply reply,
        string paymentIntentId,
        string operation,
        Guid restaurantId
    )
    {
        if (
            Succeeded(reply)
            && Text(reply.Body, "id") == paymentIntentId
            && Text(reply.Body, "status") is { } status
        )
            return new(
                paymentIntentId,
                status,
                Number(reply.Body, "amount"),
                Number(reply.Body, "amount_received"),
                reply.Body.TryGetProperty("latest_charge", out var charge)
                    ? Number(charge, "amount_refunded")
                    : null,
                Text(reply.Body, "currency"),
                Number(reply.Body, "amount_capturable")
            );
        throw Fail(reply, operation, restaurantId);
    }

    private async Task<Reply> SendAsync(
        HttpMethod method,
        string path,
        string key,
        Form? form,
        CancellationToken ct,
        string? idempotencyKey = null
    )
    {
        using var request = new HttpRequestMessage(method, Endpoint + path);
        request.Headers.Authorization = new("Bearer", key);
        request.Headers.Add("Stripe-Version", ApiVersion);
        if (idempotencyKey is not null)
            request.Headers.Add("Idempotency-Key", idempotencyKey);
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

    private static long? Number(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object
        && element.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.Number
        && value.TryGetInt64(out var number)
            ? number
            : null;

    private readonly record struct Reply(HttpStatusCode? Status, JsonElement Body, string? Failure);
}
