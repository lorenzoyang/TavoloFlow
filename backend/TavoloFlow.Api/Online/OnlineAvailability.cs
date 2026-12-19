using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Online;

public static class OnlineStatus
{
    public const string Open = "OPEN";
    public const string Busy = "BUSY";
    public const string Paused = "PAUSED";
    public const string ClosedHours = "CLOSED_HOURS";

    // Outside the hours, with scheduled pickup on and a time to offer: only reservations, which wait for
    // the opening.
    public const string ScheduledOnly = "SCHEDULED_ONLY";
    public const string NotOffered = "NOT_OFFERED";
    public const string Suspended = "SUSPENDED";
}

// NextOpensAt only accompanies CLOSED_HOURS and SCHEDULED_ONLY.
public sealed record OnlineAvailabilityResult(string Status, DateTime? NextOpensAt)
{
    // Every order: immediate pickup and delivery too.
    public bool IsOpen => Status == OnlineStatus.Open;

    // Some order: SCHEDULED_ONLY takes scheduled pickups only.
    public bool AcceptsOrders => IsOpen || Status == OnlineStatus.ScheduledOnly;
}

// Whether customers can order online right now. This is the only place that decides it: the settings
// page, the online menu and submission all call it with the time from TimeProvider.
public static class OnlineAvailability
{
    // Requests waiting for staff beyond which customers cannot submit more.
    public const int MaxWaitingRequests = 20;

    public static OnlineAvailabilityResult Evaluate(
        Restaurant restaurant,
        OnlineSlot[] hours,
        int waitingRequests,
        DateTimeOffset now
    )
    {
        if (restaurant.ServiceStatus != RestaurantServiceStatus.Active)
            return new(OnlineStatus.Suspended, null);
        if (!restaurant.OnlineEnabled || restaurant.PublicPhone is null)
            return new(OnlineStatus.NotOffered, null);
        if (IsPaused(restaurant, now))
            return new(OnlineStatus.Paused, null);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(restaurant.TimeZone);
        var local = OnlineSchedule.Local(zone, now);
        if (OnlineSchedule.Current(hours, local) is null)
        {
            var next = OnlineSchedule.NextOpensAt(hours, local, zone);
            if (!TakesReservations(restaurant, hours, zone, now))
                return new(OnlineStatus.ClosedHours, next);
            return waitingRequests >= MaxWaitingRequests
                ? new(OnlineStatus.Busy, null)
                : new(OnlineStatus.ScheduledOnly, next);
        }
        if (waitingRequests >= MaxWaitingRequests)
            return new(OnlineStatus.Busy, null);
        return new(OnlineStatus.Open, null);
    }

    // Outside the hours: scheduled pickup is on, staff can decide within six days and some time fits.
    private static bool TakesReservations(
        Restaurant restaurant,
        OnlineSlot[] hours,
        TimeZoneInfo zone,
        DateTimeOffset now
    ) =>
        restaurant.PickupMinNoticeMinutes is { } notice
        && OnlinePickup.DecisionOpensAt(hours, zone, now.UtcDateTime) is not null
        && OnlinePickup
            .Calendar(hours, zone, now, notice, restaurant.PickupMaxDaysAhead)
            .Times()
            .Any();

    // A pause lapses on its own once its time passes; nothing clears the column.
    public static bool IsPaused(Restaurant restaurant, DateTimeOffset now) =>
        restaurant.OnlinePausedUntil is { } until && until > now.UtcDateTime;

    // Loads what Evaluate needs, inside the caller's transaction, and evaluates it.
    public static async Task<(OnlineSlot[] Hours, OnlineAvailabilityResult Result)> ReadAsync(
        ApplicationDbContext db,
        Restaurant restaurant,
        DateTimeOffset now,
        CancellationToken ct
    )
    {
        var hours = await HoursAsync(db, restaurant.Id, ct);
        var waiting = await db
            .OnlineRequests.Waiting(restaurant.Id, now.UtcDateTime)
            .CountAsync(ct);
        return (hours, Evaluate(restaurant, hours, waiting, now));
    }

    public static async Task<OnlineSlot[]> HoursAsync(
        ApplicationDbContext db,
        Guid restaurantId,
        CancellationToken ct
    ) =>
        await db
            .OnlineHours.AsNoTracking()
            .Where(h => h.RestaurantId == restaurantId)
            .OrderBy(h => h.Weekday)
            .ThenBy(h => h.OpensMinute)
            .Select(h => new OnlineSlot(h.Weekday, h.OpensMinute, h.ClosesMinute))
            .ToArrayAsync(ct);
}
