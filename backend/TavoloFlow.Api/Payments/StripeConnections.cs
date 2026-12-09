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
public sealed class StripeConnections(
    ApplicationDbContext db,
    StripeClient stripe,
    StripeSecrets secrets,
    IOptions<StripeOptions> options,
    TimeProvider clock,
    ILogger<StripeConnections> logger
)
{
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
        // Leftovers of lost results and concurrent connections share this restaurant's URL.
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

    // Read before a restaurant's permanent deletion, so its webhook can go once the row has cascaded.
    public Task<StripeAccount?> FindAsync(Guid restaurantId, CancellationToken ct) =>
        db
            .StripeAccounts.AsNoTracking()
            .SingleOrDefaultAsync(a => a.RestaurantId == restaurantId, ct);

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
