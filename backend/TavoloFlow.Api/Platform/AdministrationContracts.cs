using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using TavoloFlow.Api.Accounts;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Platform;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateRestaurantInput(
    Guid Id,
    [Required, StringLength(InputRules.MaxRestaurantNameLength)] string Name,
    // Checked against InputRules.Languages by RestaurantAdministration.CreateAsync.
    [Required] string DefaultLanguage,
    [Required, StringLength(AccountInput.MaxUsernameLength)] string OwnerUsername,
    [Required, StringLength(AccountInput.MaxUsernameLength)] string StaffUsername,
    [Required] ServicesInput Services,
    // Required while online ordering is on; checked against InputRules.IsSlug.
    [StringLength(InputRules.MaxSlugLength)] string? Slug = null,
    [StringLength(500)] string? OwnerContact = null,
    long? DefaultMonthlyFeeCents = null,
    InitialSubscriptionPeriod? InitialPeriod = null,
    [StringLength(2048)] string? GoogleMapsUrl = null,
    bool JoinCodeRequired = true,
    string Theme = "TERRACOTTA"
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ServiceStatusInput(
    [Required, RegularExpression("^(ACTIVE|SUSPENDED)$")] string Status
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record GoogleMapsUrlInput([StringLength(2048)] string? GoogleMapsUrl);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record JoinCodeRequiredInput([Required] bool? JoinCodeRequired);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ThemeInput([Required] string? Theme);

// The complete list of holidays that decorate the customer menus, empty for none.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record HolidaysInput([Required] string?[]? Holidays);

// Checked against InputRules.Languages.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DefaultLanguageInput(string? DefaultLanguage);

// The restaurant's point for delivery routes, pasted from Google Maps: both coordinates, or neither to
// clear them (refused while delivery is on).
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DeliveryOriginInput(decimal? OriginLat, decimal? OriginLng);

// How online customers pay; the switch matters only when both ways are offered.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PaymentInput(
    [Required, RegularExpression("^(OFFLINE_ONLY|ONLINE_ONLY|EITHER)$")] string? Mode,
    [Required] bool? PrepayScheduledPickup
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ServicesInput([Required] bool? DineIn, [Required] bool? Online);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SlugInput([Required, StringLength(InputRules.MaxSlugLength)] string? Slug);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ResetAccountInput(
    [Required, Range(1, int.MaxValue - 1)] int? ExpectedCredentialVersion
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AccountActiveInput(
    [Required] bool? IsActive,
    [Required, Range(1, int.MaxValue - 1)] int? ExpectedCredentialVersion
);

public sealed record ManagedAccount(
    Guid Id,
    string Username,
    string Role,
    bool IsActive,
    bool MustChangePassword,
    int CredentialVersion
)
{
    public static ManagedAccount From(RestaurantUser user) =>
        new(
            user.Id,
            user.Username,
            ApiEnum.Text(user.Role),
            user.IsActive,
            user.MustChangePassword,
            user.CredentialVersion
        );
}

// Platform-only: store and guest responses never carry the map link.
public sealed record RestaurantSummary(
    Guid Id,
    string Name,
    string DefaultLanguage,
    string TimeZone,
    string CurrencyCode,
    string ServiceStatus,
    bool OrderingEnabled,
    DateTime CreatedAt,
    string? GoogleMapsUrl,
    bool JoinCodeRequired,
    string Theme,
    RestaurantServices Services,
    string? Slug,
    RestaurantPayment Payment,
    DeliveryOrigin? DeliveryOrigin,
    SubscriptionSummary? Subscription = null,
    // Filled only by the detail read; null there means no Stripe account is connected.
    StripeConnectionSummary? Stripe = null,
    // Filled only by the detail read, for the payment form's delivery warning.
    RestaurantDelivery? Delivery = null,
    // Filled only by the detail read and the holidays write: every holiday, with its next dates.
    RestaurantHoliday[]? Holidays = null
)
{
    public static RestaurantSummary From(Restaurant restaurant) =>
        new(
            restaurant.Id,
            restaurant.Name,
            restaurant.DefaultLanguage,
            restaurant.TimeZone,
            restaurant.CurrencyCode,
            ApiEnum.Text(restaurant.ServiceStatus),
            restaurant.OrderingEnabled,
            restaurant.CreatedAt,
            restaurant.GoogleMapsUrl,
            restaurant.JoinCodeRequired,
            ApiEnum.Text(restaurant.Theme),
            RestaurantServices.From(restaurant),
            restaurant.Slug,
            new(ApiEnum.Text(restaurant.PaymentMode), restaurant.PrepayScheduledPickup),
            restaurant is { DeliveryOriginLat: { } lat, DeliveryOriginLng: { } lng }
                ? new(lat, lng)
                : null
        );
}

public sealed record RestaurantPayment(string Mode, bool PrepayScheduledPickup);

public sealed record DeliveryOrigin(decimal Lat, decimal Lng);

// Whether the restaurant delivers and whether checkout prices addresses automatically (a Geoapify key,
// coordinates and bands): with online payment only, an unpriced delivery cannot be ordered.
public sealed record RestaurantDelivery(bool Enabled, bool AutoQuote);

// Whether a holiday decorates the customer menus, and its season: the one running now or the next.
public sealed record RestaurantHoliday(
    string Holiday,
    bool Enabled,
    DateOnly StartsOn,
    DateOnly EndsOn
);

public sealed record RestaurantDetail(RestaurantSummary Restaurant, ManagedAccount[] Accounts);

public sealed record RestaurantPage(
    RestaurantSummary[] Items,
    int TotalCount,
    int Page,
    int PageSize
);

public sealed record TemporaryAccount(ManagedAccount Account, string TemporaryPassword);

public sealed record CreatedRestaurant(
    RestaurantSummary Restaurant,
    TemporaryAccount[] Credentials
);

public static class AdministrationErrors
{
    public static ApiException RestaurantNotFound() =>
        new(404, "RESTAURANT_NOT_FOUND", "The restaurant doesn't exist.");

    public static ApiException NotSuspended() =>
        new(
            409,
            "RESTAURANT_NOT_SUSPENDED",
            "Suspend the restaurant's service first, then delete it."
        );

    public static ApiException AccountNotFound() =>
        new(
            404,
            "ACCOUNT_NOT_FOUND",
            "The account doesn't exist or doesn't belong to this restaurant."
        );

    public static ApiException ServiceHasOpenWork() =>
        new(
            409,
            "SERVICE_HAS_OPEN_WORK",
            "The service being turned off still has open work. Finish it first."
        );

    public static ApiException SlugConflict() =>
        new(409, "SLUG_CONFLICT", "Another restaurant already uses this link.");

    public static ApiException InvalidServices() =>
        ApiException.Validation(
            "Turn on at least one service; online ordering needs a link.",
            "services",
            "Invalid services."
        );

    public static ApiException InvalidSlug() =>
        ApiException.Validation(
            "Use 3-40 lowercase letters, digits and hyphens, not starting or ending with a hyphen.",
            "slug",
            "Invalid link."
        );

    public static ApiException InvalidTheme() =>
        ApiException.Validation("Choose a valid theme.", "theme", "Unknown theme.");

    public static ApiException InvalidHolidays() =>
        ApiException.Validation("Choose valid holidays.", "holidays", "Unknown holiday.");

    public static ApiException AccountChanged() =>
        new(409, "ACCOUNT_CHANGED", "The account has changed. Reload and check again.");
}
