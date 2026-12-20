using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;

namespace TavoloFlow.Api.Tests;

public sealed class OnlineScheduleTests
{
    private static readonly TimeZoneInfo Rome = TimeZoneInfo.FindSystemTimeZoneById("Europe/Rome");

    // Monday 16 November 2026 in Rome (CET, UTC+1).
    private static DateTime Monday(int hour, int minute = 0) => new(2026, 11, 16, hour, minute, 0);

    private static readonly OnlineSlot[] Week =
    [
        new(1, 12 * 60, 15 * 60),
        new(1, 18 * 60, 1440),
        new(3, 12 * 60, 15 * 60),
    ];

    private static DateTime Utc(int year, int month, int day, int hour, int minute = 0) =>
        new(year, month, day, hour, minute, 0, DateTimeKind.Utc);

    [Theory]
    [InlineData(11, 59, null)]
    [InlineData(12, 0, 720)]
    [InlineData(14, 59, 720)]
    [InlineData(15, 0, null)]
    [InlineData(18, 0, 1080)]
    [InlineData(23, 59, 1080)]
    public void Current_LocalMinute_OpensInclusiveClosesExclusive(
        int hour,
        int minute,
        int? opensMinute
    ) => Assert.Equal(opensMinute, OnlineSchedule.Current(Week, Monday(hour, minute))?.OpensMinute);

    [Fact]
    public void Current_AdjacentSlots_SecondStartsWhenFirstEnds()
    {
        OnlineSlot[] slots = [new(1, 720, 900), new(1, 900, 1200)];
        Assert.Equal(900, OnlineSchedule.Current(slots, Monday(15))?.OpensMinute);
    }

    [Fact]
    public void Weekday_Sunday_IsSeven()
    {
        Assert.Equal(1, OnlineSchedule.Weekday(Monday(12)));
        Assert.Equal(7, OnlineSchedule.Weekday(new DateTime(2026, 11, 22)));
    }

    [Fact]
    public void SlotEnd_ClosesAtMidnight_EndsAtNextLocalMidnight()
    {
        var slot = OnlineSchedule.Current(Week, Utc(2026, 11, 16, 19))!.Value;
        Assert.Equal(
            Utc(2026, 11, 16, 23),
            OnlineSchedule.SlotEndUtc(slot, Utc(2026, 11, 16, 19), Rome)
        );
        Assert.Equal(
            Utc(2026, 11, 16, 14),
            OnlineSchedule.SlotEndUtc(Week[0], Utc(2026, 11, 16, 11, 30), Rome)
        );
    }

    [Fact]
    public void NextOpensAt_LaterTodayNextDayAndNextWeek()
    {
        Assert.Equal(
            Utc(2026, 11, 16, 17),
            OnlineSchedule.NextOpensAt(Week, Utc(2026, 11, 16, 15), Rome)
        );
        Assert.Equal(
            Utc(2026, 11, 16, 11),
            OnlineSchedule.NextOpensAt(Week, Utc(2026, 11, 16, 8), Rome)
        );
        // After Monday's last start, Wednesday comes next.
        Assert.Equal(
            Utc(2026, 11, 18, 11),
            OnlineSchedule.NextOpensAt(Week, Utc(2026, 11, 16, 18), Rome)
        );
        // A single weekly slot that just started returns the same weekday next week.
        Assert.Equal(
            Utc(2026, 11, 23, 11),
            OnlineSchedule.NextOpensAt([new(1, 720, 900)], Utc(2026, 11, 16, 11, 1), Rome)
        );
        Assert.Null(OnlineSchedule.NextOpensAt([], Utc(2026, 11, 16, 11), Rome));
    }

    [Fact]
    public void ToUtc_SpringForwardGap_MovesToTheJump()
    {
        // 29 March 2026: Rome jumps from 02:00 CET to 03:00 CEST, so 02:30 does not exist.
        Assert.Equal(Utc(2026, 3, 29, 1), OnlineSchedule.ToUtc(new(2026, 3, 29, 2, 30, 0), Rome));
        OnlineSlot[] sunday = [new(7, 150, 240)];
        Assert.Equal(
            Utc(2026, 3, 29, 1),
            OnlineSchedule.NextOpensAt(sunday, Utc(2026, 3, 28, 22), Rome)
        );
        Assert.Equal(Utc(2026, 3, 29, 10), OnlineSchedule.ToUtc(new(2026, 3, 29, 12, 0, 0), Rome));
    }

    [Fact]
    public void DecideBy_RepeatedHour_NeverExpiresBeforeSubmission()
    {
        OnlineSlot[] slots = [new(7, 150, 240)];
        var secondQuarterPastTwo = Utc(2026, 10, 25, 1, 15);
        Assert.Equal(
            Utc(2026, 10, 25, 1, 40),
            OnlinePickup.DecideBy(slots, Rome, secondQuarterPastTwo)
        );
        Assert.Equal(
            Utc(2026, 10, 25, 1, 45),
            OnlineSchedule.SlotEndUtc(new(7, 120, 165), secondQuarterPastTwo, Rome)
        );
        // After the first 02:45 closing, the same slot opens again when the clock returns to 02:00.
        Assert.Equal(
            Utc(2026, 10, 25, 1),
            OnlinePickup.DecisionOpensAt([new(7, 60, 165)], Rome, Utc(2026, 10, 25, 0, 50))
        );
    }

    [Fact]
    public void DecisionOpensAt_SpringGap_SkipsAWholeMissingSlot()
    {
        OnlineSlot[] slots = [new(7, 120, 165), new(7, 720, 780)];
        Assert.Equal(
            Utc(2026, 3, 29, 10),
            OnlinePickup.DecisionOpensAt(slots, Rome, Utc(2026, 3, 29, 0, 30))
        );
    }

    [Fact]
    public void ToUtc_FallBackRepeatedHour_TakesTheFirstOccurrence()
    {
        // 25 October 2026: Rome goes back from 03:00 CEST to 02:00 CET, so 02:30 happens twice.
        Assert.Equal(
            Utc(2026, 10, 25, 0, 30),
            OnlineSchedule.ToUtc(new(2026, 10, 25, 2, 30, 0), Rome)
        );
        Assert.Equal(
            Utc(2026, 10, 25, 11),
            OnlineSchedule.ToUtc(new(2026, 10, 25, 12, 0, 0), Rome)
        );
    }

    [Fact]
    public void PickupCalendar_FiltersEmptyDaysAndGroupsAvailableTimesByOnlinePeriod()
    {
        OnlineSlot[] hours = [new(6, 1080, 1200), new(6, 720, 840), new(1, 720, 730)];
        var now = new DateTimeOffset(Utc(2026, 11, 21, 18, 50));
        var calendar = OnlinePickup.Calendar(hours, Rome, now, 30, 7);

        Assert.Equal(new DateOnly(2026, 11, 21), calendar.Today);
        var day = Assert.Single(calendar.Days);
        Assert.Equal(new DateOnly(2026, 11, 28), day.Date);
        Assert.Equal(2, day.Periods.Length);
        Assert.Equal(Utc(2026, 11, 28, 11, 15), day.Periods[0][0]);
        Assert.Equal(Utc(2026, 11, 28, 17, 15), day.Periods[1][0]);
    }

    [Fact]
    public void PickupTimes_SpringGap_SkipsMissingTimesAndRequiresPreparationInTheSlot()
    {
        // Saturday 23:00-24:00 is open now, so the notice counts from now.
        OnlineSlot[] hours = [new(7, 120, 240), new(6, 1380, 1440)];
        var now = new DateTimeOffset(Utc(2026, 3, 28, 22));
        var slots = OnlinePickup.Calendar(hours, Rome, now, 60, 1).Times().ToArray();

        Assert.Equal(
            new[] { Utc(2026, 3, 29, 1, 15), Utc(2026, 3, 29, 1, 30), Utc(2026, 3, 29, 1, 45) },
            slots
        );
        Assert.Null(OnlinePickup.PreparationStart(hours, Rome, slots[0], 20, now.UtcDateTime));
    }

    [Fact]
    public void PickupTimes_RepeatedHour_OffersEachWallTimeOnce()
    {
        // Saturday 22:00-23:00 is open now, so the notice counts from now.
        OnlineSlot[] hours = [new(7, 120, 240), new(6, 1320, 1380)];
        var now = new DateTimeOffset(Utc(2026, 10, 24, 20));
        var slots = OnlinePickup.Calendar(hours, Rome, now, 60, 1).Times().ToArray();

        Assert.Contains(Utc(2026, 10, 25, 0, 30), slots);
        Assert.DoesNotContain(Utc(2026, 10, 25, 1, 30), slots);
        Assert.Equal(
            slots.Length,
            slots.Select(t => OnlineSchedule.Local(Rome, t)).Distinct().Count()
        );
    }

    [Fact]
    public void PickupCalendar_OutsideTheHours_CountsTheNoticeFromTheOpening()
    {
        // Monday 16:00 in Rome, between the slots: dinner opens at 18:00.
        var now = new DateTimeOffset(Utc(2026, 11, 16, 15));
        var times = OnlinePickup.Calendar(Week, Rome, now, 30, 1).Times().ToArray();

        Assert.Equal(Utc(2026, 11, 16, 17, 30), times[0]);
    }

    [Fact]
    public void DecideBy_WaitsForTheNextOpening_AtMostSixDays()
    {
        // Monday 12:00 in Rome, open: ten minutes, as always.
        Assert.Equal(
            Utc(2026, 11, 16, 11, 10),
            OnlinePickup.DecideBy(Week, Rome, Utc(2026, 11, 16, 11))
        );
        // Monday 16:00, between the slots: ten minutes after dinner opens at 18:00.
        Assert.Equal(
            Utc(2026, 11, 16, 17, 10),
            OnlinePickup.DecideBy(Week, Rome, Utc(2026, 11, 16, 15))
        );
        // Tuesday 08:00: Wednesday's lunch.
        Assert.Equal(
            Utc(2026, 11, 18, 11, 10),
            OnlinePickup.DecideBy(Week, Rome, Utc(2026, 11, 17, 7))
        );
        OnlineSlot[] mondays = [new(1, 720, 900)];
        // Tuesday 13:00: next Monday's opening is under six days away.
        Assert.Equal(
            Utc(2026, 11, 23, 11),
            OnlinePickup.DecisionOpensAt(mondays, Rome, Utc(2026, 11, 17, 12))
        );
        // Monday 16:00: next Monday is further than a card hold allows, so no reservations wait for it.
        Assert.Null(OnlinePickup.DecisionOpensAt(mondays, Rome, Utc(2026, 11, 16, 15)));
        Assert.Equal(
            Utc(2026, 11, 16, 15, 10),
            OnlinePickup.DecideBy(mondays, Rome, Utc(2026, 11, 16, 15))
        );
    }

    [Fact]
    public void Evaluate_OutsideTheHours_TakesOnlyReservations()
    {
        // Monday 16:00 in Rome, between the slots.
        var mondayBreak = new DateTimeOffset(2026, 11, 16, 15, 0, 0, TimeSpan.Zero);
        Restaurant Restaurant(int? notice, int daysAhead = 1) =>
            new()
            {
                Name = "Online",
                DefaultLanguage = "it",
                ServiceStatus = RestaurantServiceStatus.Active,
                OnlineEnabled = true,
                Slug = "online",
                PublicPhone = "+390212345678",
                PickupMinNoticeMinutes = notice,
                PickupMaxDaysAhead = daysAhead,
            };
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.ScheduledOnly, Utc(2026, 11, 16, 17)),
            OnlineAvailability.Evaluate(Restaurant(30), Week, 0, mondayBreak)
        );
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.Busy, null),
            OnlineAvailability.Evaluate(Restaurant(30), Week, 20, mondayBreak)
        );
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.ClosedHours, Utc(2026, 11, 16, 17)),
            OnlineAvailability.Evaluate(Restaurant(null), Week, 0, mondayBreak)
        );
        // Thursday 08:00, reservations up to Friday: no slot until Monday.
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.ClosedHours, Utc(2026, 11, 23, 11)),
            OnlineAvailability.Evaluate(
                Restaurant(30),
                Week,
                0,
                new DateTimeOffset(2026, 11, 19, 7, 0, 0, TimeSpan.Zero)
            )
        );
        // Next Monday has times in range, but staff could only decide after a card hold lapses.
        Assert.Equal(
            OnlineStatus.ClosedHours,
            OnlineAvailability
                .Evaluate(Restaurant(30, 7), [new(1, 720, 900)], 0, mondayBreak)
                .Status
        );
        var paused = Restaurant(30);
        paused.OnlinePausedUntil = mondayBreak.UtcDateTime.AddHours(9);
        Assert.Equal(
            OnlineStatus.Paused,
            OnlineAvailability.Evaluate(paused, Week, 0, mondayBreak).Status
        );
    }

    [Fact]
    public void EndOfDay_AcrossDst_IsTheNextLocalMidnight()
    {
        Assert.Equal(
            Utc(2026, 3, 28, 23),
            OnlineSchedule.EndOfDayUtc(new DateTime(2026, 3, 28, 20, 0, 0), Rome)
        );
        Assert.Equal(
            Utc(2026, 3, 29, 22),
            OnlineSchedule.EndOfDayUtc(new DateTime(2026, 3, 29, 20, 0, 0), Rome)
        );
        Assert.Equal(
            Utc(2026, 10, 25, 23),
            OnlineSchedule.EndOfDayUtc(new DateTime(2026, 10, 25, 20, 0, 0), Rome)
        );
    }

    [Fact]
    public void Evaluate_RestaurantState_DecidesInPriorityOrder()
    {
        var mondayNoon = new DateTimeOffset(2026, 11, 16, 11, 0, 0, TimeSpan.Zero);
        Restaurant Restaurant() =>
            new()
            {
                Name = "Online",
                DefaultLanguage = "it",
                ServiceStatus = RestaurantServiceStatus.Active,
                OnlineEnabled = true,
                Slug = "online",
                PublicPhone = "+390212345678",
            };
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.Open, null),
            OnlineAvailability.Evaluate(Restaurant(), Week, 0, mondayNoon)
        );
        var suspended = Restaurant();
        suspended.ServiceStatus = RestaurantServiceStatus.Suspended;
        suspended.PublicPhone = null;
        Assert.Equal(
            OnlineStatus.Suspended,
            OnlineAvailability.Evaluate(suspended, Week, 0, mondayNoon).Status
        );
        var noPhone = Restaurant();
        noPhone.PublicPhone = null;
        Assert.Equal(
            OnlineStatus.NotOffered,
            OnlineAvailability.Evaluate(noPhone, Week, 0, mondayNoon).Status
        );
        var off = Restaurant();
        off.OnlineEnabled = false;
        Assert.Equal(
            OnlineStatus.NotOffered,
            OnlineAvailability.Evaluate(off, Week, 0, mondayNoon).Status
        );
        var paused = Restaurant();
        paused.OnlinePausedUntil = mondayNoon.UtcDateTime.AddMinutes(1);
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.Paused, null),
            OnlineAvailability.Evaluate(paused, [], 0, mondayNoon)
        );
        // A pause that has passed no longer counts.
        paused.OnlinePausedUntil = mondayNoon.UtcDateTime;
        Assert.Equal(
            OnlineStatus.Open,
            OnlineAvailability.Evaluate(paused, Week, 0, mondayNoon).Status
        );
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.ClosedHours, Utc(2026, 11, 16, 17)),
            OnlineAvailability.Evaluate(Restaurant(), Week, 0, mondayNoon.AddHours(4))
        );
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.ClosedHours, null),
            OnlineAvailability.Evaluate(Restaurant(), [], 0, mondayNoon)
        );
        // The waiting cap comes last: closed hours and pauses explain more than "too busy".
        Assert.Equal(
            OnlineStatus.Open,
            OnlineAvailability.Evaluate(Restaurant(), Week, 19, mondayNoon).Status
        );
        Assert.Equal(
            new OnlineAvailabilityResult(OnlineStatus.Busy, null),
            OnlineAvailability.Evaluate(Restaurant(), Week, 20, mondayNoon)
        );
        Assert.Equal(
            OnlineStatus.ClosedHours,
            OnlineAvailability.Evaluate(Restaurant(), Week, 20, mondayNoon.AddHours(4)).Status
        );
    }
}
