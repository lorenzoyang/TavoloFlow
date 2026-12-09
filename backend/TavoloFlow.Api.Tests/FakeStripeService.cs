using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using Microsoft.AspNetCore.WebUtilities;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Tests;

// Stands in for Stripe's API as measured in the sandbox (design §12, step 12): each restricted key belongs
// to an account and holds some write permissions; Stripe checks the permission before the parameters and
// the object, a webhook's signing secret appears only in its creation response, and error messages name
// the key's last characters and the account, so tests can prove neither reaches the logs. Steps 13 and 14
// add Checkout Sessions, PaymentIntents, refunds and idempotency keys.
public sealed class FakeStripeService : HttpMessageHandler
{
    public sealed class Account
    {
        public string Id { get; } = "acct_" + Random(16);
        public ConcurrentDictionary<string, Webhook> Webhooks { get; } = new();
    }

    public sealed record Webhook(
        string Id,
        string Url,
        string Secret,
        string ApiVersion,
        string[] Events
    );

    public sealed record KeyInfo(Account Account, StripePermission[] Permissions)
    {
        public bool Revoked { get; set; }
    }

    public sealed record Call(
        HttpMethod Method,
        string Path,
        string Key,
        Dictionary<string, string> Form
    );

    public ConcurrentDictionary<string, KeyInfo> Keys { get; } = new();
    public ConcurrentQueue<Call> Calls { get; } = new();

    // Answers a matching call with this status instead, like an outage.
    public Func<Call, HttpStatusCode?>? Failure { get; set; }

    // Fails a matching call before it reaches Stripe, like a network error.
    public Func<Call, bool>? NetworkError { get; set; }

    public string AddKey(
        Account? account = null,
        bool live = false,
        params StripePermission[] permissions
    )
    {
        var key = (live ? "rk_live_" : "rk_test_") + Random(99);
        Keys[key] = new(
            account ?? new Account(),
            permissions.Length > 0 ? permissions : Enum.GetValues<StripePermission>()
        );
        return key;
    }

    public Account AccountOf(string key) => Keys[key].Account;

    public static string Mask(string key) => $"{key[..8]}...{key[^4..]}";

    protected override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken ct
    )
    {
        var uri = request.RequestUri!;
        if (uri.GetLeftPart(UriPartial.Authority) != StripeClient.Endpoint)
            throw new InvalidOperationException("Unexpected Stripe endpoint.");
        if (
            !request.Headers.TryGetValues("Stripe-Version", out var versions)
            || versions.Single() != StripeClient.ApiVersion
        )
            throw new InvalidOperationException("Every Stripe call pins the API version.");
        var key = request.Headers.Authorization is { Scheme: "Bearer", Parameter: { } bearer }
            ? bearer
            : throw new InvalidOperationException("Stripe calls carry the key as a bearer token.");
        var form = request.Content is null
            ? new Dictionary<string, string>()
            : QueryHelpers
                .ParseQuery(await request.Content.ReadAsStringAsync(ct))
                .ToDictionary(pair => pair.Key, pair => pair.Value.ToString());
        var call = new Call(request.Method, uri.AbsolutePath, key, form);
        Calls.Enqueue(call);
        if (NetworkError?.Invoke(call) == true)
            throw new HttpRequestException("Simulated network error.");
        if (Failure?.Invoke(call) is { } status)
            return Error(status, "api_error", null, $"Simulated failure for {Mask(key)}.");
        if (!Keys.TryGetValue(key, out var info) || info.Revoked)
            return Error(
                HttpStatusCode.Unauthorized,
                "invalid_request_error",
                null,
                $"Invalid API Key provided: {Mask(key)}"
            );
        if (!info.Permissions.Contains(PermissionOf(uri.AbsolutePath)))
            return Error(
                HttpStatusCode.Forbidden,
                "invalid_request_error",
                "more_permissions_required",
                $"Permission denied. The provided key '{Mask(key)}' does not have the required "
                    + $"permissions for this endpoint on account '{info.Account.Id}'."
            );
        var webhooks = info.Account.Webhooks;
        var segments = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return (request.Method.Method, segments) switch
        {
            ("POST", ["v1", "checkout", "sessions"])
                when form.GetValueOrDefault("mode")
                    is not ("payment" or "setup" or "subscription") => Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                null,
                "Invalid mode: must be one of payment, setup, or subscription"
            ),
            ("POST", ["v1", "payment_intents", var id, "capture"]) => Missing("payment_intent", id),
            ("POST", ["v1", "refunds"]) => Missing(
                "payment_intent",
                form.GetValueOrDefault("payment_intent") ?? ""
            ),
            ("POST", ["v1", "webhook_endpoints"]) => CreateWebhook(webhooks, form),
            ("GET", ["v1", "webhook_endpoints"]) => Json(
                HttpStatusCode.OK,
                new
                {
                    @object = "list",
                    data = webhooks.Values.Select(w => new { id = w.Id, url = w.Url }),
                    has_more = false,
                }
            ),
            ("DELETE", ["v1", "webhook_endpoints", var id]) => webhooks.TryRemove(id, out _)
                ? Json(
                    HttpStatusCode.OK,
                    new
                    {
                        id,
                        @object = "webhook_endpoint",
                        deleted = true,
                    }
                )
                : Missing("webhook_endpoint", id),
            _ => throw new InvalidOperationException(
                $"{request.Method} {uri.AbsolutePath} is not faked yet."
            ),
        };
    }

    private static HttpResponseMessage CreateWebhook(
        ConcurrentDictionary<string, Webhook> webhooks,
        Dictionary<string, string> form
    )
    {
        var url = form.GetValueOrDefault("url");
        if (!Uri.TryCreate(url, UriKind.Absolute, out _))
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                "url_invalid",
                "Invalid URL: An explicit scheme (such as https) must be provided."
            );
        var webhook = new Webhook(
            "we_" + Random(24),
            url!,
            "whsec_" + Random(32),
            form.GetValueOrDefault("api_version") ?? "",
            [form.GetValueOrDefault("enabled_events[]") ?? ""]
        );
        webhooks[webhook.Id] = webhook;
        return Json(
            HttpStatusCode.OK,
            new
            {
                id = webhook.Id,
                @object = "webhook_endpoint",
                url = webhook.Url,
                secret = webhook.Secret,
                api_version = webhook.ApiVersion,
                enabled_events = webhook.Events,
                status = "enabled",
            }
        );
    }

    private static StripePermission PermissionOf(string path) =>
        path switch
        {
            _ when path.StartsWith("/v1/checkout/sessions", StringComparison.Ordinal) =>
                StripePermission.CheckoutSessions,
            _ when path.StartsWith("/v1/payment_intents", StringComparison.Ordinal) =>
                StripePermission.PaymentIntents,
            _ when path.StartsWith("/v1/refunds", StringComparison.Ordinal) =>
                StripePermission.ChargesAndRefunds,
            _ when path.StartsWith("/v1/webhook_endpoints", StringComparison.Ordinal) =>
                StripePermission.WebhookEndpoints,
            _ => throw new InvalidOperationException($"{path} is not faked yet."),
        };

    private static HttpResponseMessage Missing(string kind, string id) =>
        Error(
            HttpStatusCode.NotFound,
            "invalid_request_error",
            "resource_missing",
            $"No such {kind}: '{id}'"
        );

    private static HttpResponseMessage Error(
        HttpStatusCode status,
        string type,
        string? code,
        string message
    ) =>
        Json(
            status,
            new
            {
                error = new
                {
                    type,
                    code,
                    message,
                },
            }
        );

    private static HttpResponseMessage Json(HttpStatusCode status, object body) =>
        new(status) { Content = JsonContent.Create(body) };

    private static string Random(int length) =>
        RandomNumberGenerator.GetString(
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
            length
        );
}
