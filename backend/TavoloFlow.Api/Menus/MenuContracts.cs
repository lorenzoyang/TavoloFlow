using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Menus;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CategoryInput(string? NameZh, string? NameIt, string? NameEn);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CategoryOrderInput(Guid[]? CategoryIds);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MenuItemOrderInput(Guid[]? ItemIds);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MenuItemInput(
    Guid CategoryId,
    string? ItemCode,
    string? NameZh,
    string? NameIt,
    string? NameEn,
    string? DescriptionZh,
    string? DescriptionIt,
    string? DescriptionEn,
    long PriceCents,
    // The reduced price, below PriceCents; null when the dish is not on sale. Required even when null,
    // so a page loaded before sale prices existed cannot end a sale by leaving the field out.
    [property: JsonRequired] long? SalePriceCents,
    string[]? AllergenCodes,
    bool AllergenReviewed,
    // Replaces the dish's option groups; an empty array means none.
    Guid[]? OptionGroupIds
);

// Replaces the whole group: options with an id are edited in place (keeping their availability), options
// without one are added, and options left out are removed. MenuItemIds replaces the dishes that use it.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OptionGroupInput(
    string? NameZh,
    string? NameIt,
    string? NameEn,
    int MinSelect,
    int MaxSelect,
    OptionInput?[]? Options,
    Guid[]? MenuItemIds,
    bool AllergenReviewed
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OptionInput(
    Guid? Id,
    string? NameZh,
    string? NameIt,
    string? NameEn,
    long PriceDeltaCents,
    string[]? AllergenCodes
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OptionGroupOrderInput(Guid[]? GroupIds);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AvailabilityInput([Required] bool? IsAvailable);

public sealed record CategoryResponse(Guid Id, string? NameZh, string? NameIt, string? NameEn)
{
    public static CategoryResponse From(MenuCategory category) =>
        new(category.Id, category.NameZh, category.NameIt, category.NameEn);
}

public sealed record MenuItemResponse(
    Guid Id,
    Guid CategoryId,
    string? ItemCode,
    string? NameZh,
    string? NameIt,
    string? NameEn,
    string? DescriptionZh,
    string? DescriptionIt,
    string? DescriptionEn,
    long PriceCents,
    // Charged instead of PriceCents while set; menus show PriceCents struck through beside it.
    long? SalePriceCents,
    string[] AllergenCodes,
    bool AllergenReviewed,
    bool IsAvailable,
    Guid? ImageId,
    // In the restaurant-wide group order.
    Guid[] OptionGroupIds
)
{
    public static MenuItemResponse From(MenuItem item, Guid[] optionGroupIds) =>
        new(
            item.Id,
            item.CategoryId,
            item.ItemCode,
            item.NameZh,
            item.NameIt,
            item.NameEn,
            item.DescriptionZh,
            item.DescriptionIt,
            item.DescriptionEn,
            item.PriceCents,
            item.SalePriceCents,
            item.AllergenCodes,
            item.AllergenReviewed,
            item.IsAvailable,
            item.ImageId,
            optionGroupIds
        );
}

public sealed record OptionResponse(
    Guid Id,
    Guid GroupId,
    string? NameZh,
    string? NameIt,
    string? NameEn,
    long PriceDeltaCents,
    string[] AllergenCodes,
    bool IsAvailable
)
{
    public static OptionResponse From(MenuOption option) =>
        new(
            option.Id,
            option.GroupId,
            option.NameZh,
            option.NameIt,
            option.NameEn,
            option.PriceDeltaCents,
            option.AllergenCodes,
            option.IsAvailable
        );
}

// Options are listed in their order within the group.
public sealed record OptionGroupResponse(
    Guid Id,
    string? NameZh,
    string? NameIt,
    string? NameEn,
    int MinSelect,
    int MaxSelect,
    OptionResponse[] Options
)
{
    public static OptionGroupResponse From(
        MenuOptionGroup group,
        IEnumerable<MenuOption> options
    ) =>
        new(
            group.Id,
            group.NameZh,
            group.NameIt,
            group.NameEn,
            group.MinSelect,
            group.MaxSelect,
            options.OrderBy(x => x.Position).ThenBy(x => x.Id).Select(OptionResponse.From).ToArray()
        );
}

public sealed record AllergenOption(string Code, string Label, string Description);

public sealed record MenuResponse(
    Guid RestaurantId,
    string DefaultLanguage,
    string[] AvailableLanguages,
    CategoryResponse[] Categories,
    MenuItemResponse[] Items,
    // In the restaurant-wide display order.
    OptionGroupResponse[] OptionGroups,
    IReadOnlyList<AllergenOption> Allergens
);

// Anonymous QR bootstrap: entrance state plus the menu, never join codes, orders or accounts.
public sealed record PublicRestaurantResponse(
    Guid Id,
    string Name,
    string CurrencyCode,
    string DefaultLanguage,
    string ServiceStatus,
    // False when the platform has not turned on QR dine-in: the menu is still shown, with a notice.
    bool DineInEnabled,
    bool OrderingEnabled,
    bool JoinCodeRequired,
    string Theme,
    // The holiday decorating the menu today (Menus/Holidays.cs), or null.
    string? Holiday
);

public sealed record PublicTableResponse(Guid Id, string TableLabel, bool IsEnabled);

public sealed record PublicMenuContent(
    string[] AvailableLanguages,
    CategoryResponse[] Categories,
    MenuItemResponse[] Items,
    OptionGroupResponse[] OptionGroups
);

public sealed record PublicMenuResponse(
    PublicRestaurantResponse Restaurant,
    PublicTableResponse Table,
    Guid? ActiveSessionId,
    PublicMenuContent Menu
);

public static class MenuErrors
{
    public static ApiException NotFound() =>
        new(404, "MENU_RESOURCE_NOT_FOUND", "Category or dish not found. Refresh the menu.");

    public static ApiException ImageInvalid() =>
        new(400, "IMAGE_INVALID", "Can't read the image. Upload a JPG, PNG or WebP photo.");

    public static ApiException ImageTooLarge() =>
        new(
            413,
            "IMAGE_TOO_LARGE",
            "Image too large: upload a photo up to 15 MB (about 50 megapixels)."
        );

    public static ApiException OptionGroupsChanged() =>
        new(
            409,
            "OPTION_GROUPS_CHANGED",
            "The option groups have changed. Refresh the menu and order them again."
        );

    public static ApiException CategoriesChanged() =>
        new(
            409,
            "CATEGORIES_CHANGED",
            "The categories have changed. Refresh the menu and order them again."
        );

    public static ApiException ImageNotFound() =>
        new(404, "MENU_IMAGE_NOT_FOUND", "The image doesn't exist.");

    public static ApiException CategoryItemsChanged() =>
        new(
            409,
            "CATEGORY_ITEMS_CHANGED",
            "The dishes in this category have changed. Reload the menu and order them again."
        );
}

public static class MenuAllergens
{
    // Application codes, based on the EU 14 categories; these are not a legal certification.
    public static readonly IReadOnlyList<AllergenOption> Options =
        Array.AsReadOnly<AllergenOption>([
            new(
                "GLUTEN",
                "Cereals containing gluten",
                "For example wheat, rye, barley, oats and products thereof"
            ),
            new(
                "CRUSTACEANS",
                "Crustaceans",
                "For example prawns, crabs, lobsters and products thereof"
            ),
            new("EGGS", "Eggs", "Eggs and products thereof"),
            new("FISH", "Fish", "Fish and products thereof"),
            new("PEANUTS", "Peanuts", "Peanuts and products thereof"),
            new("SOY", "Soy", "Soybeans and products thereof"),
            new("MILK", "Milk", "Milk and products thereof, including lactose"),
            new(
                "NUTS",
                "Tree nuts",
                "For example almonds, hazelnuts, walnuts, cashews and products thereof"
            ),
            new("CELERY", "Celery", "Celery and products thereof"),
            new("MUSTARD", "Mustard", "Mustard and products thereof"),
            new("SESAME", "Sesame", "Sesame seeds and products thereof"),
            new(
                "SULPHITES",
                "Sulphur dioxide and sulphites",
                "Above 10 mg/kg or 10 mg/L, expressed as total sulphur dioxide"
            ),
            new("LUPIN", "Lupin", "Lupin and products thereof"),
            new(
                "MOLLUSCS",
                "Molluscs",
                "For example mussels, oysters, squid, snails and products thereof"
            ),
        ]);
}
