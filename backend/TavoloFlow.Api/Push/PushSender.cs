using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Data;

namespace TavoloFlow.Api.Push;

// What a device receives, encrypted for it alone. The service worker turns it into "New online order
// #12" in the device's language, with "(paid)" for a held online payment, or "New booking #12 · Sat
// 12:30 pickup" for a reservation (PickupAt); it never carries a customer's name, phone or address,
// because notifications pass through Apple's, Google's or Mozilla's servers.
public sealed record PushPayload(
    int Number,
    string Language,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Paid = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        DateTime? PickupAt = null
);

// Sends each queued online request to the restaurant's devices, best effort: no retries, and a failed
// device only costs its own notification. A push service answering 404 or 410 means the browser
// dropped the subscription, so the row is deleted.
public sealed class PushSender(
    PushQueue queue,
    IServiceScopeFactory scopes,
    WebPushDelivery delivery,
    TimeProvider clock,
    ILogger<PushSender> logger
) : BackgroundService
{
    public const string HttpClientName = WebPushDelivery.HttpClientName;

    public static readonly TimeSpan MaxTtl = TimeSpan.FromDays(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await foreach (var item in queue.Reader.ReadAllAsync(stoppingToken))
            {
                try
                {
                    await SendAsync(item, stoppingToken);
                }
                catch (Exception error) when (!stoppingToken.IsCancellationRequested)
                {
                    logger.LogWarning(
                        "Push for restaurant {RestaurantId} failed: {Error}.",
                        item.RestaurantId,
                        error.GetType().Name
                    );
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    private async Task SendAsync(OnlineRequestPush item, CancellationToken ct)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        // Once the request has expired, staff can no longer accept it. A reservation made outside the
        // hours can wait days, and push services limit how long they keep a message, so a notification
        // lives at most a day: the pending list, not the notification, is what staff decide from.
        var ttl = (int)Math.Min((item.ExpiresAt - now).TotalSeconds, MaxTtl.TotalSeconds);
        if (ttl <= 0)
            return;
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        await PushTargets.RemoveLapsedAsync(db, item.RestaurantId, now, ct);
        var registrations = await db
            .PushSubscriptions.AsNoTracking()
            .Where(s => s.RestaurantId == item.RestaurantId)
            .Select(s => new
            {
                Device = new PushDevice(s.Id, s.Endpoint, s.P256dh, s.Auth, s.Language),
                s.UpdatedAt,
            })
            .ToArrayAsync(ct);
        var gone = await delivery.SendAsync(
            registrations.Select(r => r.Device).ToArray(),
            d => new PushPayload(item.Number, d.Language, item.Paid, item.PickupAt),
            ttl,
            ct
        );
        // An endpoint keeps its id when re-registered, even if it moves to another restaurant.
        foreach (var registration in registrations.Where(r => gone.Contains(r.Device.Id)))
            await db
                .PushSubscriptions.Where(s =>
                    s.RestaurantId == item.RestaurantId
                    && s.Id == registration.Device.Id
                    && s.UpdatedAt == registration.UpdatedAt
                )
                .ExecuteDeleteAsync(ct);
    }
}
