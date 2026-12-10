using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Data;

namespace TavoloFlow.Api.Payments;

// Every payment call made with a restaurant's own key once the platform connected it (payment pages, the
// capture on acceptance): reads and decrypts the key, marks the connection failed when Stripe refuses
// the key, and clears the mark after the next success, so the platform page shows whether the key works.
public sealed class StripeAccess(
    ApplicationDbContext db,
    StripeSecrets secrets,
    TimeProvider clock,
    ILogger<StripeAccess> logger
)
{
    public sealed record Connection(Guid RestaurantId, string Key, bool Failed);

    // Null when the restaurant has no connection, or when its key no longer decrypts (a server moved
    // without its Data Protection keys), which is logged: the platform must connect it again.
    public async Task<Connection?> ConnectionAsync(Guid restaurantId, CancellationToken ct)
    {
        var account = await db
            .StripeAccounts.AsNoTracking()
            .Where(a => a.RestaurantId == restaurantId)
            .Select(a => new { a.RestrictedKeyCiphertext, a.FailedAt })
            .SingleOrDefaultAsync(ct);
        if (account is null)
            return null;
        var key = secrets.UnprotectKey(restaurantId, account.RestrictedKeyCiphertext);
        if (key is null)
        {
            logger.LogWarning(
                "The Stripe key of restaurant {RestaurantId} no longer decrypts; the platform must connect it again.",
                restaurantId
            );
            return null;
        }
        return new(restaurantId, key, account.FailedAt is not null);
    }

    // Runs one call with the key. A StripeException (already logged by StripeClient) is rethrown for the
    // caller to translate, after a refused key marked the connection failed. The marks are written
    // without the request's cancellation, so a customer leaving cannot skip them.
    public async Task<T> CallAsync<T>(Connection connection, Func<string, Task<T>> call)
    {
        T result;
        try
        {
            result = await call(connection.Key);
        }
        catch (StripeException error) when (error.Failure == StripeFailure.KeyRefused)
        {
            var now = clock.GetUtcNow().UtcDateTime;
            await db
                .StripeAccounts.Where(a =>
                    a.RestaurantId == connection.RestaurantId && a.FailedAt == null
                )
                .ExecuteUpdateAsync(u => u.SetProperty(a => a.FailedAt, now));
            throw;
        }
        if (connection.Failed)
            await db
                .StripeAccounts.Where(a =>
                    a.RestaurantId == connection.RestaurantId && a.FailedAt != null
                )
                .ExecuteUpdateAsync(u => u.SetProperty(a => a.FailedAt, (DateTime?)null));
        return result;
    }
}
