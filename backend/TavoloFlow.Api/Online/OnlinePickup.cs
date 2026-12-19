namespace TavoloFlow.Api.Online;

public sealed record OnlinePickupDay(DateOnly Date, DateTime[][] Periods);

public sealed record OnlinePickupCalendar(DateOnly Today, OnlinePickupDay[] Days)
{
    public IEnumerable<DateTime> Times() =>
        Days.SelectMany(day => day.Periods).SelectMany(period => period);
}

// Pickup slots and kitchen start times use the same restaurant calendar and server clock.
public static class OnlinePickup
{
    public static readonly int[] NoticeChoices = [30, 45, 60, 90, 120];

    // The last local day open to new reservations, today being day 0: tomorrow, 3 or 7 days ahead.
    public static readonly int[] DaysAheadChoices = [1, 3, 7];
    public static readonly int[] PreparationChoices = [10, 20, 30, 45];
    private const int Interval = 15;

    // A card hold lasts seven days, so a reservation never waits longer than this for the opening.
    public static readonly TimeSpan MaxDecisionWait = TimeSpan.FromDays(6);

    // When staff can next decide on a reservation made at `at`: then, while a slot is open; otherwise the
    // next opening, if it is at most six days away; otherwise null, and the restaurant takes no
    // reservations until then.
    public static DateTime? DecisionOpensAt(OnlineSlot[] hours, TimeZoneInfo zone, DateTime at)
    {
        var local = OnlineSchedule.Local(
            zone,
            new DateTimeOffset(DateTime.SpecifyKind(at, DateTimeKind.Utc))
        );
        if (OnlineSchedule.Current(hours, local) is not null)
            return at;
        return
            OnlineSchedule.NextOpensAt(hours, local, zone) is { } opens
            && opens - at <= MaxDecisionWait
            ? opens
            : null;
    }

    // A reservation's deadline: ten minutes after staff can next decide, so one made outside the hours
    // waits for the opening. Staff may decide earlier.
    public static DateTime DecideBy(OnlineSlot[] hours, TimeZoneInfo zone, DateTime at) =>
        (DecisionOpensAt(hours, zone, at) ?? at) + OnlineRequestService.WaitingTime;

    public static OnlinePickupCalendar Calendar(
        OnlineSlot[] hours,
        TimeZoneInfo zone,
        DateTimeOffset now,
        int noticeMinutes,
        int maxDaysAhead
    )
    {
        var today = OnlineSchedule.Local(zone, now).Date;
        // The notice counts from when staff can see the reservation: the opening, outside the hours.
        var earliest = (
            DecisionOpensAt(hours, zone, now.UtcDateTime) ?? now.UtcDateTime
        ).AddMinutes(noticeMinutes);
        var days = new List<OnlinePickupDay>();
        var orderedHours = hours.OrderBy(slot => slot.OpensMinute).ToArray();
        for (var day = 0; day <= maxDaysAhead; day++)
        {
            var date = today.AddDays(day);
            var weekday = OnlineSchedule.Weekday(date);
            var periods = new List<DateTime[]>();
            foreach (var slot in orderedHours.Where(slot => slot.Weekday == weekday))
            {
                var times = new List<DateTime>();
                var first = ((slot.OpensMinute + Interval - 1) / Interval) * Interval;
                for (var minute = first; minute < slot.ClosesMinute; minute += Interval)
                {
                    var wall = date.AddMinutes(minute);
                    if (zone.IsInvalidTime(wall))
                        continue;
                    var pickup = OnlineSchedule.ToUtc(wall, zone);
                    if (
                        pickup >= earliest
                        && PreparationStart(
                            hours,
                            zone,
                            pickup,
                            PreparationChoices[0],
                            now.UtcDateTime
                        )
                            is not null
                    )
                        times.Add(pickup);
                }
                if (times.Count > 0)
                    periods.Add(times.ToArray());
            }
            if (periods.Count > 0)
                days.Add(new(DateOnly.FromDateTime(date), periods.ToArray()));
        }
        return new(DateOnly.FromDateTime(today), days.ToArray());
    }

    public static DateTime? PreparationStart(
        OnlineSlot[] hours,
        TimeZoneInfo zone,
        DateTime pickup,
        int minutes,
        DateTime now
    )
    {
        var starts = pickup.AddMinutes(-minutes);
        if (starts < now)
            return null;
        var pickupLocal = OnlineSchedule.Local(zone, pickup);
        var startLocal = OnlineSchedule.Local(zone, starts);
        return
            startLocal.Date == pickupLocal.Date
            && OnlineSchedule.Current(hours, pickupLocal) is { } slot
            && OnlineSchedule.Current(hours, startLocal) == slot
            && starts >= OnlineSchedule.ToUtc(pickupLocal.Date.AddMinutes(slot.OpensMinute), zone)
            ? starts
            : null;
    }
}
