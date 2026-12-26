using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Platform;

namespace TavoloFlow.Api.Payments;

// The platform connects a restaurant's own Stripe account with a restricted key pasted on the restaurant
// page. Stripe is called outside every transaction, like Geoapify and Turnstile; the restaurant UPDATE
// lock then orders the stored connection against the OWNER's payment settings and other connections.
// Webhook clean-up after a commit is best effort: a webhook left behind only receives events it can no
// longer verify, and the next connection of the restaurant removes it.
// While payments are pending (PendingPayments), the settlement still needs the restaurant's Stripe
// account to release holds and make refunds: disconnecting is refused, and a new key must belong to the
// same account, which it proves by reading one of those payments (PAYMENTS_PENDING otherwise).
public sealed class StripeConnections(
    ApplicationDbContext db,
    StripeClient stripe,
    StripeSecrets secrets,
    IOptions<StripeOptions> options,
    TimeProvider clock,
    ILogger<StripeConnections> logger
)
{
    // In the single API process, serialize creation through cleanup per restaurant. Otherwise
    // an older sweep can delete the replacement webhook before or after its commit.
    private static readonly ConcurrentDictionary<Guid, TaskCompletionSource> Connecting = new();

    public async Task<StripeConnectionSummary> ConnectAsync(
        Guid restaurantId,
        string? restrictedKey,
        Guid actor,
        CancellationToken ct
    )
    {
        var key = StripeKeys.Normalize(restrictedKey) ?? throw PaymentErrors.InvalidKey();
        if (!await db.Restaurants.AnyAsync(r => r.Id == restaurantId, ct))
            throw AdministrationErrors.RestaurantNotFound();
        var missing = await Call(() => stripe.MissingPermissionsAsync(key, restaurantId, ct));
        if (missing.Length > 0)
            throw PaymentErrors.PermissionsMissing(missing);
        var turn = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        while (!Connecting.TryAdd(restaurantId, turn))
        {
            if (Connecting.TryGetValue(restaurantId, out var current))
                await current.Task.WaitAsync(ct);
        }
        try
        {
            return await ConnectVerifiedAsync(restaurantId, key, actor, ct);
        }
        finally
        {
            Connecting.TryRemove(restaurantId, out _);
            turn.SetResult();
        }
    }

    private async Task<StripeConnectionSummary> ConnectVerifiedAsync(
        Guid restaurantId,
        string key,
        Guid actor,
        CancellationToken ct
    )
    {
        var check = await SameAccountAsync(restaurantId, key, ct);
        var url = options.Value.WebhookUrl(restaurantId);
        var webhook = url is null
            ? null
            : await Call(() => stripe.CreateWebhookAsync(key, url, restaurantId, ct));

        StripeAccount? previous;
        StripeAccount account;
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            _ =
                await RowLocks.RestaurantAsync(db, restaurantId, RowLock.Update, ct)
                ?? throw AdministrationErrors.RestaurantNotFound();
            previous = await db
                .StripeAccounts.AsNoTracking()
                .SingleOrDefaultAsync(a => a.RestaurantId == restaurantId, ct);
            // Payments pending now must have been checked with the new key against the connection still
            // stored: a page stored since the check, or a connection replaced since, was not.
            if (
                await PendingPayments.FirstAsync(db, restaurantId, ct) is not null
                && !(check.Verified && check.Ciphertext == previous?.RestrictedKeyCiphertext)
            )
                throw PaymentErrors.PaymentsPending();
            account = new StripeAccount
            {
                RestaurantId = restaurantId,
                RestrictedKeyCiphertext = secrets.ProtectKey(restaurantId, key),
                KeyLast4 = key[^4..],
                TestMode = StripeKeys.IsTestMode(key),
                WebhookEndpointId = webhook?.Id,
                WebhookSecretCiphertext = webhook is null
                    ? null
                    : secrets.ProtectWebhookSecret(restaurantId, webhook.Secret),
                ConnectedAt = clock.GetUtcNow().UtcDateTime,
            };
            if (previous is null)
                db.StripeAccounts.Add(account);
            else
                db.StripeAccounts.Update(account);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        catch
        {
            if (webhook is not null)
                await stripe.TryDeleteWebhookAsync(
                    key,
                    webhook.Id,
                    restaurantId,
                    CancellationToken.None
                );
            throw;
        }
        logger.LogInformation(
            "Platform {ActorId} connected restaurant {RestaurantId} to Stripe (test mode {TestMode}, webhook {Webhook}).",
            actor,
            restaurantId,
            account.TestMode,
            webhook is not null
        );

        // The previous key may belong to another Stripe account: only it can remove that webhook.
        if (
            previous is { WebhookEndpointId: { } previousWebhook }
            && previousWebhook != webhook?.Id
        )
            await RemoveWebhookAsync(previous);
        // Leftovers of lost results share this restaurant's URL.
        if (url is not null)
            await SweepAsync(key, url, webhook?.Id, restaurantId);
        return StripeConnectionSummary.From(account);
    }

    public async Task DisconnectAsync(Guid restaurantId, Guid actor, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        _ =
            await RowLocks.RestaurantAsync(db, restaurantId, RowLock.Update, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        var account = await db
            .StripeAccounts.AsNoTracking()
            .SingleOrDefaultAsync(a => a.RestaurantId == restaurantId, ct);
        if (account is null)
        {
            await transaction.CommitAsync(ct);
            return;
        }
        if (await PendingPayments.FirstAsync(db, restaurantId, ct) is not null)
            throw PaymentErrors.PaymentsPending();
        await db.StripeAccounts.Where(a => a.RestaurantId == restaurantId).ExecuteDeleteAsync(ct);
        await db
            .Restaurants.Where(r => r.Id == restaurantId)
            .ExecuteUpdateAsync(
                u => u.SetProperty(r => r.PaymentMode, PaymentMode.OfflineOnly),
                ct
            );
        await transaction.CommitAsync(ct);
        logger.LogInformation(
            "Platform {ActorId} disconnected restaurant {RestaurantId} from Stripe.",
            actor,
            restaurantId
        );
        await RemoveWebhookAsync(account);
    }

    // Best effort, after the commit that forgot the connection: Stripe would otherwise keep retrying events
    // to a URL that can no longer verify them.
    public async Task RemoveWebhookAsync(StripeAccount account)
    {
        if (account.WebhookEndpointId is not { } webhook)
            return;
        var key = secrets.UnprotectKey(account.RestaurantId, account.RestrictedKeyCiphertext);
        if (key is null)
        {
            logger.LogWarning(
                "The Stripe key of restaurant {RestaurantId} no longer decrypts; its webhook stays in Stripe.",
                account.RestaurantId
            );
            return;
        }
        await stripe.TryDeleteWebhookAsync(
            key,
            webhook,
            account.RestaurantId,
            CancellationToken.None
        );
    }

    // Before replacing a connection while payments are pending, the new key reads one of them: Stripe
    // answers 404 for another account's objects, and for the other mode's (test or live). One is enough,
    // because every pending payment was made with the stored connection (OnlinePayments stores a page
    // only while its key is still connected, and this check guards every replacement). Outside any
    // transaction and not through StripeAccess: the new key is not the restaurant's connection yet, so a
    // refusal must not mark the stored one failed.
    private async Task<PendingCheck> SameAccountAsync(
        Guid restaurantId,
        string key,
        CancellationToken ct
    )
    {
        var ciphertext = await db
            .StripeAccounts.AsNoTracking()
            .Where(a => a.RestaurantId == restaurantId)
            .Select(a => a.RestrictedKeyCiphertext)
            .SingleOrDefaultAsync(ct);
        if (await PendingPayments.FirstAsync(db, restaurantId, ct) is not { } pending)
            return new(false, ciphertext);
        try
        {
            if (pending.PaymentIntentId is { } intent)
                await stripe.GetPaymentIntentAsync(key, intent, restaurantId, ct);
            else
                await stripe.GetCheckoutAsync(key, pending.CheckoutSessionId, restaurantId, ct);
        }
        catch (StripeException error)
        {
            throw error.Failure switch
            {
                StripeFailure.Rejected => PaymentErrors.PaymentsPending(),
                StripeFailure.KeyRefused => PaymentErrors.KeyRejected(),
                _ => PaymentErrors.Unavailable(),
            };
        }
        return new(true, ciphertext);
    }

    // Verified: the new key read a pending payment of the connection whose key had this ciphertext.
    private sealed record PendingCheck(bool Verified, string? Ciphertext);

    private async Task SweepAsync(string key, string url, string? keep, Guid restaurantId)
    {
        try
        {
            var webhooks = await stripe.ListWebhooksAsync(
                key,
                restaurantId,
                CancellationToken.None
            );
            foreach (var webhook in webhooks.Where(w => w.Url == url && w.Id != keep))
                await stripe.TryDeleteWebhookAsync(
                    key,
                    webhook.Id,
                    restaurantId,
                    CancellationToken.None
                );
        }
        catch (StripeException)
        {
            // Already logged; the next connection sweeps again.
        }
    }

    private static async Task<T> Call<T>(Func<Task<T>> call)
    {
        try
        {
            return await call();
        }
        catch (StripeException error)
        {
            throw error.Failure switch
            {
                StripeFailure.KeyRefused => PaymentErrors.KeyRejected(),
                _ => PaymentErrors.Unavailable(),
            };
        }
    }
}
