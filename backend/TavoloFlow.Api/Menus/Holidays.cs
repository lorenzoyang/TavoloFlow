using System.Globalization;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Menus;

// When each holiday decorates the customer menus: the only copy of the dates. They are the restaurant's
// local dates, first and last day included, and no two seasons overlap in any year.
public static class Holidays
{
    public static readonly IReadOnlyList<Holiday> All = Enum.GetValues<Holiday>();

    // First days of the lunar years, known until 2100.
    private static readonly ChineseLunisolarCalendar LunarCalendar = new();

    // The holiday decorating the menu now, if the restaurant has it on.
    public static Holiday? Current(
        IReadOnlyCollection<string> enabled,
        string timeZone,
        DateTimeOffset now
    )
    {
        var today = Today(timeZone, now);
        return All.Where(holiday => enabled.Contains(ApiEnum.Text(holiday)))
            .Where(holiday => Season(holiday, today).StartsOn <= today)
            .Select(holiday => (Holiday?)holiday)
            .FirstOrDefault();
    }

    // The season running on a day, otherwise the next one.
    public static (DateOnly StartsOn, DateOnly EndsOn) Season(Holiday holiday, DateOnly today) =>
        // Christmas ends in January, so the season running now may have started last year.
        Enumerable
            .Range(today.Year - 1, 3)
            .Select(year => SeasonOf(holiday, year))
            .First(season => season.EndsOn >= today);

    public static DateOnly Today(string timeZone, DateTimeOffset now) =>
        DateOnly.FromDateTime(
            TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById(timeZone)).DateTime
        );

    private static (DateOnly StartsOn, DateOnly EndsOn) SeasonOf(Holiday holiday, int year) =>
        holiday switch
        {
            // From the Immaculate Conception, when Italian homes put up the tree, to the Epiphany.
            Holiday.Christmas => (new(year, 12, 8), new(year + 1, 1, 6)),
            // A week before, until the Lantern Festival on the fifteenth day.
            Holiday.LunarNewYear => Around(LunarNewYear(year), 7, 14),
            // A week before, until Easter Monday.
            Holiday.Easter => Around(Easter(year), 7, 1),
            Holiday.Halloween => (new(year, 10, 24), new(year, 10, 31)),
            _ => throw new ArgumentOutOfRangeException(nameof(holiday)),
        };

    private static (DateOnly StartsOn, DateOnly EndsOn) Around(
        DateOnly day,
        int before,
        int after
    ) => (day.AddDays(-before), day.AddDays(after));

    private static DateOnly LunarNewYear(int year) =>
        DateOnly.FromDateTime(LunarCalendar.ToDateTime(year, 1, 1, 0, 0, 0, 0));

    // Easter Sunday in the Gregorian calendar (the Meeus/Jones/Butcher algorithm).
    private static DateOnly Easter(int year)
    {
        int a = year % 19,
            b = year / 100,
            c = year % 100;
        var h = (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
        var l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
        var m = (a + 11 * h + 22 * l) / 451;
        var n = h + l - 7 * m + 114;
        return new(year, n / 31, n % 31 + 1);
    }
}
