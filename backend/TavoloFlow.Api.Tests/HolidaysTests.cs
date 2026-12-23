using TavoloFlow.Api.Common;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Menus;

namespace TavoloFlow.Api.Tests;

public sealed class HolidaysTests
{
    private static readonly string[] Everything = Holidays
        .All.Select(holiday => ApiEnum.Text(holiday))
        .ToArray();

    // Noon in Rome, so the day is the same in UTC.
    private static Holiday? On(DateOnly day, string[] enabled) =>
        Holidays.Current(
            enabled,
            "Europe/Rome",
            new DateTimeOffset(day, new TimeOnly(11, 0), TimeSpan.Zero)
        );

    [Theory]
    [InlineData(Holiday.Christmas, "2026-12-08", "2027-01-06")]
    [InlineData(Holiday.LunarNewYear, "2027-01-30", "2027-02-20")]
    [InlineData(Holiday.Easter, "2027-03-21", "2027-03-29")]
    [InlineData(Holiday.Halloween, "2027-10-24", "2027-10-31")]
    public void Current_FirstAndLastDay_AreIncluded(Holiday holiday, string first, string last)
    {
        var (startsOn, endsOn) = (DateOnly.Parse(first), DateOnly.Parse(last));
        Assert.Null(On(startsOn.AddDays(-1), Everything));
        Assert.Equal(holiday, On(startsOn, Everything));
        Assert.Equal(holiday, On(endsOn, Everything));
        Assert.Null(On(endsOn.AddDays(1), Everything));
        // Every other holiday being on does not decorate this one's days.
        Assert.Null(On(startsOn, Everything.Except([ApiEnum.Text(holiday)]).ToArray()));
    }

    [Theory]
    [InlineData("2026-02-17", "2026-04-05")]
    [InlineData("2027-02-06", "2027-03-28")]
    [InlineData("2028-01-26", "2028-04-16")]
    [InlineData("2029-02-13", "2029-04-01")]
    [InlineData("2030-02-03", "2030-04-21")]
    [InlineData("2031-01-23", "2031-04-13")]
    [InlineData("2032-02-11", "2032-03-28")]
    [InlineData("2033-01-31", "2033-04-17")]
    public void Season_MovableHolidays_FollowTheirCalendars(string lunarNewYear, string easter)
    {
        var (newYear, sunday) = (DateOnly.Parse(lunarNewYear), DateOnly.Parse(easter));
        Assert.Equal(
            (newYear.AddDays(-7), newYear.AddDays(14)),
            Holidays.Season(Holiday.LunarNewYear, newYear)
        );
        Assert.Equal(
            (sunday.AddDays(-7), sunday.AddDays(1)),
            Holidays.Season(Holiday.Easter, sunday)
        );
    }

    [Fact]
    public void Season_EveryDayUntil2099_RunsOneHolidayAtMost()
    {
        for (var day = new DateOnly(2026, 1, 1); day.Year < 2100; day = day.AddDays(1))
        {
            var seasons = Holidays.All.Select(holiday => Holidays.Season(holiday, day)).ToArray();
            Assert.True(seasons.Count(season => season.StartsOn <= day) <= 1, $"{day:O}");
            Assert.All(seasons, season => Assert.True(season.EndsOn >= day));
        }
    }
}
