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
// the key's last characters and the account, so tests can prove neither reaches the logs. Step 13 adds
// payment pages with manual capture and idempotency keys: a key repeats the first answer for the same
// endpoint and parameters and is refused otherwise. Step 14 adds captures: a payment intent captures
// once from requires_capture, and any other state is payment_intent_unexpected_state; a hold is
// released (canceled) only from requires_capture; refunds need a captured intent and never exceed what
// is left of it, and the intent's latest charge reports the refunded total.
public sealed class FakeStripeService : HttpMessageHandler
{
    public sealed class Account
    {
        public string Id { get; } = "acct_" + Random(16);
        public ConcurrentDictionary<string, Webhook> Webhooks { get; } = new();
        public ConcurrentDictionary<string, Checkout> Checkouts { get; } = new();
        public ConcurrentDictionary<string, Idempotent> Idempotency { get; } = new();
    }

    // A payment page. Completing it creates its payment intent, authorized for capture at AuthorizedAt.
    public sealed class Checkout
    {
        public required string Id { get; init; }
        public required Dictionary<string, string> Form { get; init; }
        public string Status { get; set; } = "open";
        public string? PaymentIntentId { get; set; }
        public string IntentStatus { get; set; } = "requires_capture";
        public long? CapturableCents { get; set; }
        public long ReceivedCents { get; set; }
        public long RefundedCents { get; set; }
        public bool OmitExpandedCharge { get; set; }
        public DateTimeOffset? AuthorizedAt { get; set; }
        public long AmountCents => long.Parse(Form["line_items[0][price_data][unit_amount]"]);
        public string Currency => Form["line_items[0][price_data][currency]"];
        public string Url => $"https://checkout.stripe.test/c/pay/{Id}";
    }

    public sealed record Idempotent(
        string Path,
        string Parameters,
        HttpStatusCode Status,
        string Body
    );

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
        Dictionary<string, string> Form,
        string? IdempotencyKey = null,
        string Query = ""
    );

    public ConcurrentDictionary<string, KeyInfo> Keys { get; } = new();
    public ConcurrentQueue<Call> Calls { get; } = new();

    // Answers a matching call with this status instead, like an outage.
    public Func<Call, HttpStatusCode?>? Failure { get; set; }

    // Fails a matching call before it reaches Stripe, like a network error.
    public Func<Call, bool>? NetworkError { get; set; }

    // Runs while Stripe handles a matching call, after the key checks: a test can change the database or
    // the clock in the middle of an acceptance.
    public Func<Call, Task>? During { get; set; }

    // Stripe handles a matching call (and keeps its idempotent answer) but the answer never arrives.
    public Func<Call, bool>? LoseResponse { get; set; }

    // Payment intents actually captured, once each; idempotent repeats are not counted.
    public ConcurrentQueue<string> Captures { get; } = new();

    // Holds actually released and refunds actually made; idempotent repeats are not counted.
    public ConcurrentQueue<string> Cancels { get; } = new();
    public ConcurrentQueue<(string PaymentIntentId, long Cents)> Refunds { get; } = new();

    // What Stripe answers for a new refund: succeeded, or pending, failed or canceled.
    public string RefundStatus { get; set; } = "succeeded";

    // Stripe's clock, for payment pages' minimum lifetime; AccountTestHost sets the test clock.
    public Func<DateTimeOffset> Now { get; set; } = () => DateTimeOffset.UtcNow;

    // Every payment page of every account, by ID.
    public Checkout CheckoutOf(string id) =>
        Keys
            .Values.Select(k => k.Account)
            .Distinct()
            .SelectMany(a => a.Checkouts.Values)
            .Single(c => c.Id == id);

    public Checkout[] AllCheckouts() =>
        Keys.Values.Select(k => k.Account).Distinct().SelectMany(a => a.Checkouts.Values).ToArray();

    // The customer paid on the page: the card is authorized for capture.
    public void Complete(string checkoutId, DateTimeOffset authorizedAt)
    {
        var checkout = CheckoutOf(checkoutId);
        checkout.Status = "complete";
        checkout.PaymentIntentId = "pi_" + Random(24);
        checkout.CapturableCents = checkout.AmountCents;
        checkout.AuthorizedAt = authorizedAt;
    }

    // Stripe lapsed the payment page unpaid.
    public void Expire(string checkoutId) => CheckoutOf(checkoutId).Status = "expired";

    // The restaurant refunded part of a captured payment in Stripe's dashboard.
    public void RefundByHand(string paymentIntentId, long cents) =>
        IntentOf(paymentIntentId).RefundedCents += cents;

    public Checkout IntentOf(string paymentIntentId) =>
        AllCheckouts().Single(c => c.PaymentIntentId == paymentIntentId);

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
        var idempotencyKey = request.Headers.TryGetValues("Idempotency-Key", out var keys)
            ? keys.Single()
            : null;
        var call = new Call(request.Method, uri.AbsolutePath, key, form, idempotencyKey, uri.Query);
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
        var parameters = string.Join(
            '&',
            form.OrderBy(p => p.Key).Select(p => $"{p.Key}={p.Value}")
        );
        if (idempotencyKey is not null)
        {
            if (info.Account.Idempotency.TryGetValue(idempotencyKey, out var first))
                return first.Path == uri.AbsolutePath && first.Parameters == parameters
                    ? new(first.Status) { Content = new StringContent(first.Body) }
                    : Error(
                        HttpStatusCode.BadRequest,
                        "idempotency_error",
                        null,
                        "Keys for idempotent requests can only be used with the same parameters."
                    );
        }
        if (During is not null)
            await During(call);
        var response = Route(request.Method.Method, segments, form, uri.Query, info.Account);
        if (idempotencyKey is not null)
            info.Account.Idempotency[idempotencyKey] = new(
                uri.AbsolutePath,
                parameters,
                response.StatusCode,
                await response.Content.ReadAsStringAsync(ct)
            );
        if (LoseResponse?.Invoke(call) == true)
            throw new HttpRequestException("Simulated lost response.");
        return response;
    }

    private HttpResponseMessage Route(
        string method,
        string[] segments,
        Dictionary<string, string> form,
        string query,
        Account account
    )
    {
        var webhooks = account.Webhooks;
        return (method, segments) switch
        {
            ("POST", ["v1", "checkout", "sessions"])
                when form.GetValueOrDefault("mode")
                    is not ("payment" or "setup" or "subscription") => Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                null,
                "Invalid mode: must be one of payment, setup, or subscription"
            ),
            ("POST", ["v1", "checkout", "sessions"]) => CreateCheckout(account, form),
            ("GET", ["v1", "checkout", "sessions", var id]) => account.Checkouts.TryGetValue(
                id,
                out var checkout
            )
                ? Json(
                    HttpStatusCode.OK,
                    CheckoutBody(checkout, query.Contains("payment_intent.latest_charge"))
                )
                : Missing("checkout.session", id),
            ("POST", ["v1", "payment_intents", var id, "capture"]) => Capture(account, id),
            ("POST", ["v1", "payment_intents", var id, "cancel"]) => Cancel(account, id),
            ("GET", ["v1", "payment_intents", var id]) => account.Checkouts.Values.SingleOrDefault(
                c => c.PaymentIntentId == id
            )
                is { } held
                ? Json(HttpStatusCode.OK, IntentBody(held, query.Contains("latest_charge")))
                : Missing("payment_intent", id),
            ("POST", ["v1", "refunds"]) => Refund(account, form),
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
                $"{method} /{string.Join('/', segments)} is not faked yet."
            ),
        };
    }

    // Requires what TavoloFlow always sends, so a missing parameter fails the test instead of passing.
    private HttpResponseMessage CreateCheckout(Account account, Dictionary<string, string> form)
    {
        string[] required =
        [
            "client_reference_id",
            "line_items[0][quantity]",
            "line_items[0][price_data][currency]",
            "line_items[0][price_data][unit_amount]",
            "line_items[0][price_data][product_data][name]",
            "payment_intent_data[capture_method]",
            "allowed_payment_method_types[]",
            "locale",
            "expires_at",
            "success_url",
            "cancel_url",
        ];
        if (required.FirstOrDefault(name => !form.ContainsKey(name)) is { } missing)
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                "parameter_missing",
                $"Missing required param: {missing}."
            );
        var expiresAt = DateTimeOffset.FromUnixTimeSeconds(long.Parse(form["expires_at"]));
        if (expiresAt < Now().AddMinutes(30) || expiresAt > Now().AddHours(24))
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                "parameter_invalid_integer",
                "The `expires_at` timestamp must be between 30 minutes and 24 hours from now."
            );
        var checkout = new Checkout { Id = "cs_test_" + Random(40), Form = form };
        account.Checkouts[checkout.Id] = checkout;
        return Json(HttpStatusCode.OK, CheckoutBody(checkout, false));
    }

    // A hold captures once and in full; the permission probe's intent does not exist.
    private HttpResponseMessage Capture(Account account, string id)
    {
        if (
            account.Checkouts.Values.SingleOrDefault(c => c.PaymentIntentId == id)
            is not { } checkout
        )
            return Missing("payment_intent", id);
        if (checkout.IntentStatus != "requires_capture")
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                "payment_intent_unexpected_state",
                $"This PaymentIntent could not be captured because it has a status of {checkout.IntentStatus}."
            );
        checkout.IntentStatus = "succeeded";
        checkout.ReceivedCents = checkout.AmountCents;
        checkout.CapturableCents = 0;
        Captures.Enqueue(id);
        return Json(HttpStatusCode.OK, IntentBody(checkout, false));
    }

    // A hold is released only while it waits for capture.
    private HttpResponseMessage Cancel(Account account, string id)
    {
        if (
            account.Checkouts.Values.SingleOrDefault(c => c.PaymentIntentId == id)
            is not { } checkout
        )
            return Missing("payment_intent", id);
        if (checkout.IntentStatus != "requires_capture")
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                "payment_intent_unexpected_state",
                $"You cannot cancel this PaymentIntent because it has a status of {checkout.IntentStatus}."
            );
        checkout.IntentStatus = "canceled";
        checkout.CapturableCents = 0;
        Cancels.Enqueue(id);
        return Json(HttpStatusCode.OK, IntentBody(checkout, false));
    }

    // Only a captured payment refunds, at most what is left of it; the permission probe's intent does
    // not exist.
    private HttpResponseMessage Refund(Account account, Dictionary<string, string> form)
    {
        var id = form.GetValueOrDefault("payment_intent") ?? "";
        if (
            account.Checkouts.Values.SingleOrDefault(c => c.PaymentIntentId == id)
            is not { } checkout
        )
            return Missing("payment_intent", id);
        if (checkout.IntentStatus != "succeeded")
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                "charge_not_captured",
                "This charge has not been captured."
            );
        var amount = form.TryGetValue("amount", out var text)
            ? long.Parse(text)
            : checkout.ReceivedCents - checkout.RefundedCents;
        if (amount <= 0 || amount > checkout.ReceivedCents - checkout.RefundedCents)
            return Error(
                HttpStatusCode.BadRequest,
                "invalid_request_error",
                checkout.RefundedCents >= checkout.ReceivedCents ? "charge_already_refunded" : null,
                "Refund amount is greater than the unrefunded amount on the charge."
            );
        if (RefundStatus is "succeeded" or "pending")
        {
            checkout.RefundedCents += amount;
            Refunds.Enqueue((id, amount));
        }
        return Json(
            HttpStatusCode.OK,
            new
            {
                id = "re_" + Random(24),
                @object = "refund",
                amount,
                payment_intent = id,
                status = RefundStatus,
            }
        );
    }

    private static object IntentBody(Checkout checkout, bool expanded) =>
        new
        {
            id = checkout.PaymentIntentId,
            @object = "payment_intent",
            status = checkout.IntentStatus,
            amount = checkout.AmountCents,
            amount_capturable = checkout.CapturableCents,
            amount_received = checkout.ReceivedCents,
            currency = checkout.Currency,
            latest_charge = expanded && !checkout.OmitExpandedCharge
                ? new
                {
                    id = "ch_" + checkout.PaymentIntentId![3..],
                    created = checkout.AuthorizedAt!.Value.ToUnixTimeSeconds(),
                    amount_refunded = checkout.RefundedCents,
                    refunded = checkout.RefundedCents > 0
                        && checkout.RefundedCents >= checkout.ReceivedCents,
                }
                : (object)("ch_" + checkout.PaymentIntentId![3..]),
        };

    private static object CheckoutBody(Checkout checkout, bool expanded) =>
        new
        {
            id = checkout.Id,
            @object = "checkout.session",
            status = checkout.Status,
            payment_status = "unpaid",
            client_reference_id = checkout.Form["client_reference_id"],
            currency = checkout.Currency,
            amount_total = checkout.AmountCents,
            url = checkout.Status == "open" ? checkout.Url : null,
            customer_details = checkout.Status == "complete"
                ? new { email = "customer@example.test", name = "Test Customer" }
                : null,
            payment_intent = checkout.PaymentIntentId is not { } intent ? null
            : expanded ? IntentBody(checkout, true)
            : (object)intent,
        };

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
