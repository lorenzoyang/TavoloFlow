using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Push;

namespace TavoloFlow.Api.Payments;

// The customer side of an online payment (design §17.4): the Stripe payment page that holds the amount,
// and the one conditional write that records the hold, shared by Stripe's webhook and the status page's
// return check. Stripe is always called outside transactions, with the restaurant's own key. Staff see
// the request only once the hold is recorded, and have ten minutes from its authorization.
public sealed class OnlinePayments(
    ApplicationDbContext db,
    StripeClient stripe,
    StripeSecrets secrets,
    IOptions<StripeOptions> options,
    TimeProvider clock,
    PushQueue push,
    ILogger<OnlinePayments> logger
)
{
    // How long a new online payment's request waits for the customer to pay. Stripe's payment pages last
    // at least 30 minutes; five more leave room for the creation call. The page lapses at the same time.
    public static readonly TimeSpan PaymentWindow = TimeSpan.FromMinutes(35);

    private static readonly Dictionary<string, string> LineNames = new()
    {
        ["zh"] = "订单 #{0}",
        ["it"] = "Ordine #{0}",
        ["en"] = "Order #{0}",
    };

    // Stripe's payment page while the request still awaits its payment, otherwise null. The first call
    // creates the page with the request's idempotency key and stores its ID; later calls read it, and a
    // page completed meanwhile records the hold here instead of waiting for the webhook. Throws
    // ONLINE_PAYMENT_UNAVAILABLE when Stripe cannot be reached; the request stays and lapses unpaid.
    public async Task<string?> OpenAsync(Guid restaurantId, Guid requestId, CancellationToken ct)
    {
        var request = await db
            .OnlineRequests.AsNoTracking()
            .Where(r => r.RestaurantId == restaurantId && r.Id == requestId)
            .Select(r => new Payable(
                r.Id,
                r.Number,
                r.StatusToken,
                r.PaymentMethod,
                r.PaymentAmountCents,
                r.PaymentLanguage,
                r.CheckoutSessionId,
                r.AuthorizedAt,
                r.AcceptedAt,
                r.RejectedAt,
                r.ExpiresAt,
                r.Restaurant.Slug,
                r.Restaurant.CurrencyCode
            ))
            .SingleAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        if (
            request.Method != OnlinePaymentMethod.Online
            || request.AuthorizedAt is not null
            || request.AcceptedAt is not null
            || request.RejectedAt is not null
            || request.ExpiresAt <= now
        )
            return null;
        var connection = await ConnectionAsync(restaurantId, ct);
        if (request.CheckoutSessionId is not { } checkoutId)
        {
            var created = await CallAsync(
                connection,
                restaurantId,
                () =>
                    stripe.CreateCheckoutAsync(
                        connection.Key,
                        CheckoutInput(request),
                        restaurantId,
                        ct
                    )
            );
            // A repeat with the same key returns the same page, so whichever call stores it stores the same.
            await db
                .OnlineRequests.Where(r => r.Id == request.Id && r.CheckoutSessionId == null)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.CheckoutSessionId, created.Id), ct);
            return created.Url;
        }
        var checkout = await CallAsync(
            connection,
            restaurantId,
            () => stripe.GetCheckoutAsync(connection.Key, checkoutId, restaurantId, ct)
        );
        if (checkout.Status == StripeClient.CheckoutOpen)
            return checkout.Url;
        if (checkout.Status == StripeClient.CheckoutComplete)
            await RecordAsync(restaurantId, requestId, checkout, ct);
        return null;
    }

    // Stripe's webhook named a completed payment page; its body is not trusted, so the page is read back
    // with the restaurant's key before anything is written. Pages this server did not create (the
    // restaurant's own Stripe business) and holds already recorded are ignored.
    public async Task ConfirmCompletedAsync(
        Guid restaurantId,
        string checkoutId,
        string? clientReferenceId,
        CancellationToken ct
    )
    {
        if (!Guid.TryParseExact(clientReferenceId, "D", out var requestId))
            return;
        var request = await db
            .OnlineRequests.AsNoTracking()
            .Where(r => r.RestaurantId == restaurantId && r.Id == requestId)
            .Select(r => new { r.PaymentMethod, r.AuthorizedAt })
            .SingleOrDefaultAsync(ct);
        if (
            request is null
            || request.PaymentMethod != OnlinePaymentMethod.Online
            || request.AuthorizedAt is not null
        )
            return;
        var connection = await ConnectionAsync(restaurantId, ct);
        var checkout = await CallAsync(
            connection,
            restaurantId,
            () => stripe.GetCheckoutAsync(connection.Key, checkoutId, restaurantId, ct)
        );
        await RecordAsync(restaurantId, requestId, checkout, ct);
    }

    // The hold is recorded only for a completed page of this request whose payment intent waits for
    // capture with exactly the request's amount and currency. Authorization comes from Stripe's charge,
    // kept within [submission, now] so clock differences cannot break the row's checks; staff then have
    // ten minutes from it. A hold learned too late is recorded already expired, so staff never see it
    // and step 14's settlement releases it.
    private async Task RecordAsync(
        Guid restaurantId,
        Guid requestId,
        StripeCheckout checkout,
        CancellationToken ct
    )
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var request = await RowLocks.OnlineRequestAsync(
            db,
            restaurantId,
            requestId,
            RowLock.Update,
            ct
        );
        if (
            request is null
            || request.PaymentMethod != OnlinePaymentMethod.Online
            || request.AuthorizedAt is not null
            || request.AcceptedAt is not null
            || request.RejectedAt is not null
        )
            return;
        var currency = await db
            .Restaurants.Where(r => r.Id == restaurantId)
            .Select(r => r.CurrencyCode)
            .SingleAsync(ct);
        if (Mismatch(request, checkout, currency.ToLowerInvariant()) is { } problem)
        {
            logger.LogWarning(
                "Stripe payment page for restaurant {RestaurantId} does not confirm a hold: {Problem}.",
                restaurantId,
                problem
            );
            return;
        }
        var intent = checkout.PaymentIntent!;
        var now = clock.GetUtcNow().UtcDateTime;
        var authorizedAt = intent.AuthorizedAt!.Value;
        if (authorizedAt < request.SubmittedAt)
            authorizedAt = request.SubmittedAt;
        if (authorizedAt > now)
            authorizedAt = now;
        var expiresAt = authorizedAt + OnlineRequestService.WaitingTime;
        await db
            .OnlineRequests.Where(r => r.Id == requestId && r.AuthorizedAt == null)
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.AuthorizedAt, authorizedAt)
                        .SetProperty(r => r.PaymentIntentId, intent.Id)
                        .SetProperty(r => r.CheckoutSessionId, checkout.Id)
                        .SetProperty(r => r.ExpiresAt, expiresAt),
                ct
            );
        await transaction.CommitAsync(ct);
        // Only the write that records the hold announces it; PushSender skips it once expired.
        push.Enqueue(new(restaurantId, request.Number, expiresAt, Paid: true));
    }

    // Names the first check that fails, for the log; never amounts or IDs.
    private static string? Mismatch(OnlineRequest request, StripeCheckout checkout, string currency)
    {
        if (checkout.ClientReferenceId != request.Id.ToString("D"))
            return "another request";
        if (request.CheckoutSessionId is { } stored && stored != checkout.Id)
            return "another payment page";
        if (checkout.Status != StripeClient.CheckoutComplete)
            return "page not complete";
        if (checkout.PaymentIntent is not { } intent)
            return "no payment intent";
        if (intent.Status != StripeClient.RequiresCapture)
            return "payment not awaiting capture";
        if (intent.AuthorizedAt is null)
            return "no authorization time";
        var amount = request.PaymentAmountCents;
        if (
            checkout.AmountTotal != amount
            || intent.Amount != amount
            || intent.AmountCapturable != amount
        )
            return "amount differs";
        if (checkout.Currency != currency || intent.Currency != currency)
            return "currency differs";
        return null;
    }

    private StripeCheckoutInput CheckoutInput(Payable request)
    {
        var origin = options.Value.PublicOrigin;
        var language = request.Language!;
        return new(
            request.Id,
            string.Format(
                System.Globalization.CultureInfo.InvariantCulture,
                LineNames[language],
                request.Number
            ),
            request.AmountCents!.Value,
            request.Currency.ToLowerInvariant(),
            language,
            request.ExpiresAt,
            $"{origin}/o/{request.StatusToken}",
            $"{origin}/r/{request.Slug}"
        );
    }

    private async Task<Connection> ConnectionAsync(Guid restaurantId, CancellationToken ct)
    {
        var account =
            await db
                .StripeAccounts.AsNoTracking()
                .Where(a => a.RestaurantId == restaurantId)
                .Select(a => new { a.RestrictedKeyCiphertext, a.FailedAt })
                .SingleOrDefaultAsync(ct)
            ?? throw OnlineErrors.PaymentUnavailable();
        var key = secrets.UnprotectKey(restaurantId, account.RestrictedKeyCiphertext);
        if (key is null)
        {
            logger.LogWarning(
                "The Stripe key of restaurant {RestaurantId} no longer decrypts; the platform must connect it again.",
                restaurantId
            );
            throw OnlineErrors.PaymentUnavailable();
        }
        return new(key, account.FailedAt is not null);
    }

    // Stripe refusing the key marks the connection failed for the platform page; the next success clears
    // it. Every failure reaches the customer as ONLINE_PAYMENT_UNAVAILABLE; StripeClient already logged it.
    private async Task<T> CallAsync<T>(Connection connection, Guid restaurantId, Func<Task<T>> call)
    {
        T result;
        try
        {
            result = await call();
        }
        catch (StripeException error)
        {
            if (error.Failure == StripeFailure.KeyRefused)
            {
                var now = clock.GetUtcNow().UtcDateTime;
                await db
                    .StripeAccounts.Where(a => a.RestaurantId == restaurantId && a.FailedAt == null)
                    .ExecuteUpdateAsync(u => u.SetProperty(a => a.FailedAt, now));
            }
            throw OnlineErrors.PaymentUnavailable();
        }
        if (connection.Failed)
            await db
                .StripeAccounts.Where(a => a.RestaurantId == restaurantId && a.FailedAt != null)
                .ExecuteUpdateAsync(u => u.SetProperty(a => a.FailedAt, (DateTime?)null));
        return result;
    }

    private sealed record Connection(string Key, bool Failed);

    private sealed record Payable(
        Guid Id,
        int Number,
        string StatusToken,
        OnlinePaymentMethod Method,
        long? AmountCents,
        string? Language,
        string? CheckoutSessionId,
        DateTime? AuthorizedAt,
        DateTime? AcceptedAt,
        DateTime? RejectedAt,
        DateTime ExpiresAt,
        string? Slug,
        string Currency
    );
}
