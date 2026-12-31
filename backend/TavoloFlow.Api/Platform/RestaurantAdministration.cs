using System.Data;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Query;
using Microsoft.Extensions.Options;
using Npgsql;
using TavoloFlow.Api.Accounts;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Menus;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Platform;

public sealed class RestaurantAdministration(
    ApplicationDbContext db,
    IPasswordHasher<RestaurantUser> hasher,
    ILogger<RestaurantAdministration> logger,
    SubscriptionService subscriptions,
    IOptions<GeoapifyOptions> geoapify,
    TimeProvider clock
)
{
    public async Task<RestaurantPage> ListAsync(
        string? search,
        string? status,
        string? subscriptionStatus,
        string? sort,
        int page,
        int pageSize,
        CancellationToken ct
    )
    {
        InputRules.ValidateText(search, "search");
        RestaurantServiceStatus? state = null;
        if (ApiEnum.TryParse(status, out RestaurantServiceStatus parsed))
            state = parsed;
        if (
            page < 1
            || page > 100000
            || pageSize is < 1 or > 100
            // A search longer than any restaurant name cannot match anything.
            || search?.Length > InputRules.MaxRestaurantNameLength
            || (status is not null && state is null)
            || (
                subscriptionStatus is not null
                && !SubscriptionSummary.Filters.Contains(subscriptionStatus)
            )
            || (sort is not null && sort != "EXPIRY")
        )
            throw ApiException.Validation("Check the paging, name and status filters.");
        await using var transaction = await db.Database.BeginTransactionAsync(
            IsolationLevel.RepeatableRead,
            ct
        );
        var query = db.Restaurants.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(search))
            query = query.Where(r => r.Name.Contains(search.Trim()));
        if (state is { } filter)
            query = query.Where(r => r.ServiceStatus == filter);
        // Subscription filters use each restaurant's local day and contiguous service periods.
        var restaurants = await query
            .OrderByDescending(r => r.CreatedAt)
            .ThenByDescending(r => r.Id)
            .ToArrayAsync(ct);
        var summaries = await subscriptions.SummariesAsync(restaurants, ct);
        IEnumerable<Restaurant> filtered = restaurants;
        if (subscriptionStatus is not null)
            filtered = filtered.Where(r => summaries[r.Id].Matches(subscriptionStatus));
        if (sort == "EXPIRY")
            filtered = filtered
                .OrderBy(r =>
                    summaries[r.Id].Renewal?.Deadline
                    ?? summaries[r.Id].ExpiresOn
                    ?? DateOnly.MaxValue
                )
                .ThenBy(r => r.Id);
        var selected = filtered.ToArray();
        var rows = selected
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(r => RestaurantSummary.From(r) with { Subscription = summaries[r.Id] })
            .ToArray();
        await transaction.CommitAsync(ct);
        return new(rows, selected.Length, page, pageSize);
    }

    public async Task<RestaurantDetail> ReadAsync(Guid id, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(
            IsolationLevel.RepeatableRead,
            ct
        );
        var restaurant =
            await db.Restaurants.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        var users = await db
            .RestaurantUsers.AsNoTracking()
            .Where(u => u.RestaurantId == id)
            .OrderBy(u => u.Role)
            .ToArrayAsync(ct);
        var summary = (await subscriptions.SummariesAsync([restaurant], ct))[id];
        var stripeAccount = await db
            .StripeAccounts.AsNoTracking()
            .SingleOrDefaultAsync(a => a.RestaurantId == id, ct);
        var tiers = await OnlineDelivery.TiersAsync(db, id, ct);
        await transaction.CommitAsync(ct);
        return new(
            RestaurantSummary.From(restaurant) with
            {
                Subscription = summary,
                Stripe = stripeAccount is null ? null : StripeConnectionSummary.From(stripeAccount),
                Delivery = new(
                    restaurant.DeliveryEnabled,
                    DeliveryQuoteService.AutoQuote(geoapify.Value.Enabled, restaurant, tiers)
                ),
                Holidays = HolidaySeasons(restaurant),
            },
            users.Select(ManagedAccount.From).ToArray()
        );
    }

    public async Task<CreatedRestaurant> CreateAsync(
        CreateRestaurantInput input,
        Guid actor,
        CancellationToken ct
    )
    {
        InputRules.ValidateText(input.Name, "name");
        InputRules.ValidateText(input.OwnerUsername, "ownerUsername");
        InputRules.ValidateText(input.StaffUsername, "staffUsername");
        var owner = AccountInput.NormalizeUsername(input.OwnerUsername);
        var staff = AccountInput.NormalizeUsername(input.StaffUsername);
        if (
            input.Id == Guid.Empty
            || !InputRules.IsRestaurantName(input.Name)
            || !AccountInput.IsValidUsername(owner)
            || !AccountInput.IsValidUsername(staff)
            || owner == staff
            || !InputRules.IsLanguage(input.DefaultLanguage)
        )
            throw ApiException.Validation(
                "Enter the restaurant name, language and two different usernames."
            );
        var mapsUrl = MapsUrl(input.GoogleMapsUrl);
        var theme = Theme(input.Theme);
        var (dineIn, online) = Services(input.Services);
        var slug = InputRules.TrimToNull(input.Slug);
        if (slug is not null && !InputRules.IsSlug(slug))
            throw AdministrationErrors.InvalidSlug();
        if (online && slug is null)
            throw AdministrationErrors.InvalidServices();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (await db.Restaurants.AnyAsync(r => r.Id == input.Id, ct))
            throw new ApiException(
                409,
                "RESTAURANT_EXISTS",
                "This creation ID already exists. Check the original restaurant."
            );
        var restaurant = new Restaurant
        {
            Id = input.Id,
            Name = input.Name.Trim(),
            DefaultLanguage = input.DefaultLanguage,
            GoogleMapsUrl = mapsUrl,
            JoinCodeRequired = input.JoinCodeRequired,
            Theme = theme,
            DineInEnabled = dineIn,
            OnlineEnabled = online,
            Slug = slug,
        };
        var credentials = new List<TemporaryAccount>();
        foreach (
            var (name, role) in new[]
            {
                (owner, RestaurantUserRole.Owner),
                (staff, RestaurantUserRole.Staff),
            }
        )
        {
            var password = NewPassword();
            var user = new RestaurantUser
            {
                Id = Guid.CreateVersion7(),
                RestaurantId = restaurant.Id,
                Username = name,
                Role = role,
                PasswordHash = "",
            };
            user.PasswordHash = hasher.HashPassword(user, password);
            restaurant.Users.Add(user);
            credentials.Add(new(ManagedAccount.From(user), password));
        }
        db.Restaurants.Add(restaurant);
        subscriptions.Initialize(
            restaurant,
            input.OwnerContact,
            input.DefaultMonthlyFeeCents,
            input.InitialPeriod
        );
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException error) when (IsSlugConflict(error))
        {
            throw AdministrationErrors.SlugConflict();
        }
        // PostgreSQL's locale can fold a character that invariant casing leaves alone.
        catch (DbUpdateException error)
            when (error.InnerException
                    is PostgresException
                    {
                        SqlState: PostgresErrorCodes.CheckViolation,
                        ConstraintName: "ck_restaurant_user_username"
                    }
            )
        {
            throw ApiException.Validation(
                "Choose different usernames for the restaurant accounts."
            );
        }
        catch (DbUpdateException error)
            when (error.InnerException
                    is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation }
            )
        {
            throw new ApiException(
                409,
                "CREATE_CONFLICT",
                "Restaurant ID or username already in use. Check the original result or change the username."
            );
        }
        await transaction.CommitAsync(ct);
        logger.LogInformation(
            "Platform {ActorId} created restaurant {RestaurantId}.",
            actor,
            restaurant.Id
        );
        return new(RestaurantSummary.From(restaurant), credentials.ToArray());
    }

    public async Task<RestaurantSummary> SetStatusAsync(
        Guid id,
        string status,
        Guid actor,
        CancellationToken ct
    )
    {
        if (!ApiEnum.TryParse(status, out RestaurantServiceStatus target))
            throw ApiException.Validation("Invalid service status.");
        var suspending = target == RestaurantServiceStatus.Suspended;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        // UPDATE waits for the restaurant SHARE locks taken by opening, joining and ordering.
        var restaurant =
            await RowLocks.RestaurantAsync(db, id, RowLock.Update, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        await db
            .Restaurants.Where(r => r.Id == id)
            .ExecuteUpdateAsync(
                update =>
                {
                    update.SetProperty(r => r.ServiceStatus, target);
                    // Suspending also stops ordering; restoring ACTIVE leaves ordering off until the store enables it.
                    if (suspending)
                        update.SetProperty(r => r.OrderingEnabled, false);
                },
                ct
            );
        await transaction.CommitAsync(ct);
        restaurant.ServiceStatus = target;
        if (suspending)
            restaurant.OrderingEnabled = false;
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} service to {ServiceStatus}.",
            actor,
            id,
            status
        );
        return RestaurantSummary.From(restaurant);
    }

    // UPDATE waits for the restaurant SHARE locks taken by opening, joining, ordering and online
    // submissions, so no new visit or request can start between the open-work check and the switch.
    public async Task<RestaurantSummary> SetServicesAsync(
        Guid id,
        ServicesInput input,
        Guid actor,
        CancellationToken ct
    )
    {
        var (dineIn, online) = Services(input);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restaurant =
            await RowLocks.RestaurantAsync(db, id, RowLock.Update, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        if (online && restaurant.Slug is null)
            throw AdministrationErrors.InvalidServices();
        if (restaurant.DineInEnabled && !dineIn && await HasOpenDineInAsync(id, ct))
            throw AdministrationErrors.ServiceHasOpenWork();
        // Keep the fulfillment workflow fixed for the lifetime of an accepted order.
        if (
            restaurant.DineInEnabled != dineIn
            && restaurant.OnlineEnabled
            && online
            && await HasActiveOnlineAsync(id, ct)
        )
            throw AdministrationErrors.ServiceHasOpenWork();
        if (restaurant.OnlineEnabled && !online && await HasOpenOnlineAsync(id, ct))
            throw AdministrationErrors.ServiceHasOpenWork();
        await db
            .Restaurants.Where(r => r.Id == id)
            .ExecuteUpdateAsync(
                update =>
                    update
                        .SetProperty(r => r.DineInEnabled, dineIn)
                        .SetProperty(r => r.OnlineEnabled, online),
                ct
            );
        await transaction.CommitAsync(ct);
        restaurant.DineInEnabled = dineIn;
        restaurant.OnlineEnabled = online;
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} services dineIn={DineIn} online={Online}.",
            actor,
            id,
            dineIn,
            online
        );
        return RestaurantSummary.From(restaurant);
    }

    private Task<bool> HasOpenDineInAsync(Guid id, CancellationToken ct) =>
        db.DiningSessions.AnyAsync(
            s =>
                s.RestaurantId == id
                && s.Status == DiningSessionStatus.Active
                && s.Channel == SessionChannel.DineIn,
            ct
        );

    // A request still waiting for staff or for the customer's online payment, or an accepted online order
    // not yet closed. Expired requests never count, so they cannot keep online ordering on forever.
    private async Task<bool> HasOpenOnlineAsync(Guid id, CancellationToken ct) =>
        await db.OnlineRequests.Undecided(id, clock.GetUtcNow().UtcDateTime).AnyAsync(ct)
        || await HasActiveOnlineAsync(id, ct);

    private Task<bool> HasActiveOnlineAsync(Guid id, CancellationToken ct) =>
        db.DiningSessions.AnyAsync(
            s =>
                s.RestaurantId == id
                && s.Status == DiningSessionStatus.Active
                && s.Channel != SessionChannel.DineIn,
            ct
        );

    // Keep the UPDATE lock until the response snapshot is read. Otherwise another platform
    // write can replace the value or delete the restaurant between these two statements.
    private async Task<Restaurant> UpdateSettingAsync(
        Guid id,
        Action<UpdateSettersBuilder<Restaurant>> update,
        CancellationToken ct
    )
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var target = db.Restaurants.Where(r => r.Id == id);
        if (await target.ExecuteUpdateAsync(update, ct) == 0)
            throw AdministrationErrors.RestaurantNotFound();
        var restaurant = await target.AsNoTracking().SingleAsync(ct);
        await transaction.CommitAsync(ct);
        return restaurant;
    }

    // Changing the link breaks the old one and any printed QR code for it; table QR codes stay valid.
    // The slug is never cleared, so turning online ordering back on restores the same link.
    public async Task<RestaurantSummary> SetSlugAsync(
        Guid id,
        string? slug,
        Guid actor,
        CancellationToken ct
    )
    {
        var value = slug?.Trim();
        if (!InputRules.IsSlug(value))
            throw AdministrationErrors.InvalidSlug();
        Restaurant restaurant;
        try
        {
            // Checkout retries must keep the original cancellation URL even if Stripe's
            // first response was lost. Submission holds SHARE until its request commits.
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            restaurant =
                await RowLocks.RestaurantAsync(db, id, RowLock.Update, ct)
                ?? throw AdministrationErrors.RestaurantNotFound();
            if (restaurant.Slug != value)
            {
                if (
                    await db
                        .OnlineRequests.AwaitingPayment(id, clock.GetUtcNow().UtcDateTime)
                        .AnyAsync(ct)
                )
                    throw new ApiException(
                        409,
                        "SLUG_CHANGE_PAYMENT_PENDING",
                        "Wait for pending online payments before changing the link."
                    );
                await db
                    .Restaurants.Where(r => r.Id == id)
                    .ExecuteUpdateAsync(u => u.SetProperty(r => r.Slug, value), ct);
                restaurant.Slug = value;
            }
            await tx.CommitAsync(ct);
        }
        catch (Exception error) when (IsSlugConflict(error))
        {
            throw AdministrationErrors.SlugConflict();
        }
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} online link to {Slug}.",
            actor,
            id,
            value
        );
        return RestaurantSummary.From(restaurant);
    }

    public async Task<RestaurantSummary> SetGoogleMapsUrlAsync(
        Guid id,
        string? url,
        Guid actor,
        CancellationToken ct
    )
    {
        var value = MapsUrl(url);
        var restaurant = await UpdateSettingAsync(
            id,
            u => u.SetProperty(r => r.GoogleMapsUrl, value),
            ct
        );
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} map link.",
            actor,
            id
        );
        return RestaurantSummary.From(restaurant);
    }

    // A single-column UPDATE waits for the restaurant SHARE lock each guest join holds, so every join
    // sees one value. Grants issued earlier stay valid when join codes are turned back on.
    public async Task<RestaurantSummary> SetJoinCodeRequiredAsync(
        Guid id,
        bool required,
        Guid actor,
        CancellationToken ct
    )
    {
        var restaurant = await UpdateSettingAsync(
            id,
            u => u.SetProperty(r => r.JoinCodeRequired, required),
            ct
        );
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} join code required={Required}.",
            actor,
            id,
            required
        );
        return RestaurantSummary.From(restaurant);
    }

    public async Task<RestaurantSummary> SetThemeAsync(
        Guid id,
        string? theme,
        Guid actor,
        CancellationToken ct
    )
    {
        var value = Theme(theme);
        var restaurant = await UpdateSettingAsync(id, u => u.SetProperty(r => r.Theme, value), ct);
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} theme to {Theme}.",
            actor,
            id,
            theme
        );
        return RestaurantSummary.From(restaurant);
    }

    public async Task<RestaurantSummary> SetHolidaysAsync(
        Guid id,
        string?[]? holidays,
        Guid actor,
        CancellationToken ct
    )
    {
        var all = Holidays.All.Select(holiday => ApiEnum.Text(holiday)).ToArray();
        if (holidays is null || holidays.Except(all).Any())
            throw AdministrationErrors.InvalidHolidays();
        var value = all.Intersect(holidays).ToArray();
        var restaurant = await UpdateSettingAsync(
            id,
            u => u.SetProperty(r => r.Holidays, value),
            ct
        );
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} holidays to {Holidays}.",
            actor,
            id,
            string.Join(',', value)
        );
        return RestaurantSummary.From(restaurant) with { Holidays = HolidaySeasons(restaurant) };
    }

    // The menu's default language: the guest and online menus open in it and the owner's forms show it
    // first. A single-column UPDATE waits for the restaurant locks that ordering (SHARE) and menu writes
    // (UPDATE) hold, so each sees one value.
    public async Task<RestaurantSummary> SetDefaultLanguageAsync(
        Guid id,
        string? language,
        Guid actor,
        CancellationToken ct
    )
    {
        if (!InputRules.IsLanguage(language))
            throw ApiException.Validation(
                "Choose Chinese, Italian or English.",
                "defaultLanguage",
                "The language code must be zh, it or en."
            );
        var restaurant = await UpdateSettingAsync(
            id,
            u => u.SetProperty(r => r.DefaultLanguage, language),
            ct
        );
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} default language to {Language}.",
            actor,
            id,
            language
        );
        return RestaurantSummary.From(restaurant);
    }

    // The point delivery routes start from. Changing it makes signed delivery quotes for the old point
    // invalid, as quotes already carry the coordinates. Delivery needs it, so it cannot be cleared while
    // delivery is on; the restaurant lock keeps the owner's delivery switch from changing meanwhile.
    public async Task<RestaurantSummary> SetDeliveryOriginAsync(
        Guid id,
        DeliveryOriginInput input,
        Guid actor,
        CancellationToken ct
    )
    {
        var (lat, lng) =
            OnlineDelivery.Origin(input.OriginLat, input.OriginLng)
            ?? throw ApiException.Validation(
                "Send both coordinates (latitude -90 to 90, longitude -180 to 180), or neither.",
                "originLat",
                "Invalid coordinates."
            );
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restaurant =
            await RowLocks.RestaurantAsync(db, id, RowLock.Update, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        if (lat is null && restaurant.DeliveryEnabled)
            throw ApiException.Validation(
                "Delivery needs the restaurant's location; the owner turns delivery off first.",
                "originLat",
                "Delivery is on."
            );
        await db
            .Restaurants.Where(r => r.Id == id)
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.DeliveryOriginLat, lat)
                        .SetProperty(r => r.DeliveryOriginLng, lng),
                ct
            );
        await transaction.CommitAsync(ct);
        restaurant.DeliveryOriginLat = lat;
        restaurant.DeliveryOriginLng = lng;
        logger.LogInformation(
            "Platform {ActorId} {Action} restaurant {RestaurantId} delivery location.",
            actor,
            lat is null ? "cleared" : "set",
            id
        );
        return RestaurantSummary.From(restaurant);
    }

    // How online customers pay. Online payment needs the Stripe connection; disconnecting holds the same
    // restaurant lock and sets the mode back to offline, so the two never disagree. A change applies to
    // later submissions only.
    public async Task<RestaurantSummary> SetPaymentAsync(
        Guid id,
        PaymentInput input,
        Guid actor,
        CancellationToken ct
    )
    {
        var mode = ApiEnum.Parse<PaymentMode>(input.Mode!);
        var prepay = input.PrepayScheduledPickup!.Value;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restaurant =
            await RowLocks.RestaurantAsync(db, id, RowLock.Update, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        if (!restaurant.OnlineEnabled)
            throw OnlineErrors.NotOffered();
        if (
            mode != PaymentMode.OfflineOnly
            && !await db.StripeAccounts.AnyAsync(a => a.RestaurantId == id, ct)
        )
            throw PaymentErrors.NotConnected();
        await db
            .Restaurants.Where(r => r.Id == id)
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.PaymentMode, mode)
                        .SetProperty(r => r.PrepayScheduledPickup, prepay),
                ct
            );
        await transaction.CommitAsync(ct);
        restaurant.PaymentMode = mode;
        restaurant.PrepayScheduledPickup = prepay;
        logger.LogInformation(
            "Platform {ActorId} set restaurant {RestaurantId} payment mode to {Mode}, prepay scheduled pickup={Prepay}.",
            actor,
            id,
            input.Mode,
            prepay
        );
        return RestaurantSummary.From(restaurant);
    }

    // The restaurant UPDATE lock holds off a reactivation (status writes take it too) and any new pending
    // payment (a payment page is stored under its SHARE lock; submissions and acceptances refuse a
    // suspended restaurant) between the checks and the delete. Pending payments would lose the Stripe
    // connection the settlement needs to release or refund them, so they refuse the deletion.
    // PostgreSQL cascades the whole tenant graph and waits for store transactions holding its rows. Kitchen work
    // may still run while suspended and could deadlock with the cascade; PostgreSQL then aborts one side, and
    // an aborted delete is an unknown result the browser recovers by GET.
    public async Task<StripeAccount?> DeleteAsync(Guid id, Guid actor, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restaurant =
            await RowLocks.RestaurantAsync(db, id, RowLock.Update, ct)
            ?? throw AdministrationErrors.RestaurantNotFound();
        if (restaurant.ServiceStatus != RestaurantServiceStatus.Suspended)
            throw AdministrationErrors.NotSuspended();
        if (await PendingPayments.FirstAsync(db, id, ct) is not null)
            throw PaymentErrors.PaymentsPending();
        // Keep the connection that actually cascades, under the same lock as replacement.
        var account = await db
            .StripeAccounts.AsNoTracking()
            .SingleOrDefaultAsync(a => a.RestaurantId == id, ct);
        await db.Restaurants.Where(r => r.Id == id).ExecuteDeleteAsync(ct);
        await transaction.CommitAsync(ct);
        // The data is gone, so this line is the only remaining trace of the restaurant.
        logger.LogInformation(
            "Platform {ActorId} deleted restaurant {RestaurantId} ({RestaurantName}).",
            actor,
            id,
            restaurant.Name
        );
        return account;
    }

    public async Task<ManagedAccount> StaffAsync(Guid restaurantId, CancellationToken ct) =>
        ManagedAccount.From(
            await db
                .RestaurantUsers.AsNoTracking()
                .SingleOrDefaultAsync(
                    u => u.RestaurantId == restaurantId && u.Role == RestaurantUserRole.Staff,
                    ct
                )
                ?? throw AdministrationErrors.AccountNotFound()
        );

    public async Task<TemporaryAccount> ResetAsync(
        Guid restaurantId,
        Guid userId,
        int version,
        string actor,
        CancellationToken ct
    )
    {
        var user = await FindAsync(restaurantId, userId, ct);
        if (user.CredentialVersion != version || version == int.MaxValue)
            throw AdministrationErrors.AccountChanged();
        var password = NewPassword();
        var hash = hasher.HashPassword(user, password);
        var count = await db
            .RestaurantUsers.Where(u =>
                u.RestaurantId == restaurantId && u.Id == userId && u.CredentialVersion == version
            )
            .ExecuteUpdateAsync(
                update =>
                    update
                        .SetProperty(u => u.PasswordHash, hash)
                        .SetProperty(u => u.MustChangePassword, true)
                        .SetProperty(u => u.CredentialVersion, u => u.CredentialVersion + 1),
                ct
            );
        if (count != 1)
            throw AdministrationErrors.AccountChanged();
        user.PasswordHash = hash;
        user.MustChangePassword = true;
        user.CredentialVersion++;
        logger.LogInformation(
            "{Actor} reset account {AccountId} in restaurant {RestaurantId}.",
            actor,
            userId,
            restaurantId
        );
        return new(ManagedAccount.From(user), password);
    }

    public async Task<ManagedAccount> SetActiveAsync(
        Guid restaurantId,
        Guid userId,
        int version,
        bool active,
        Guid actor,
        CancellationToken ct
    )
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var user =
            await db
                .RestaurantUsers.FromSql(
                    $"SELECT * FROM restaurant_users WHERE restaurant_id = {restaurantId} AND id = {userId} FOR UPDATE"
                )
                .SingleOrDefaultAsync(ct)
            ?? throw AdministrationErrors.AccountNotFound();
        if (user.CredentialVersion != version || version == int.MaxValue)
            throw AdministrationErrors.AccountChanged();
        if (user.IsActive != active)
        {
            user.IsActive = active;
            user.CredentialVersion++;
            await db.SaveChangesAsync(ct);
        }
        await transaction.CommitAsync(ct);
        logger.LogInformation(
            "Platform {ActorId} set account {AccountId} active={Active}.",
            actor,
            userId,
            active
        );
        return ManagedAccount.From(user);
    }

    private async Task<RestaurantUser> FindAsync(
        Guid restaurantId,
        Guid userId,
        CancellationToken ct
    ) =>
        await db
            .RestaurantUsers.AsNoTracking()
            .SingleOrDefaultAsync(u => u.Id == userId && u.RestaurantId == restaurantId, ct)
        ?? throw AdministrationErrors.AccountNotFound();

    private static string? MapsUrl(string? input)
    {
        var value = InputRules.TrimText(input, "googleMapsUrl");
        if (value is null)
            return null;
        const string prefix = "https://";
        if (
            !value.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
            || !InputRules.IsGoogleMapsUrl(value)
        )
            throw ApiException.Validation("Enter a Google Maps link starting with https://.");
        // The database requires the literal prefix. Preserve the case-sensitive share code.
        return prefix + value[prefix.Length..];
    }

    private static (bool DineIn, bool Online) Services(ServicesInput? input)
    {
        if (input?.DineIn is not { } dineIn || input.Online is not { } online)
            throw AdministrationErrors.InvalidServices();
        if (!dineIn && !online)
            throw AdministrationErrors.InvalidServices();
        return (dineIn, online);
    }

    private static bool IsSlugConflict(Exception error) =>
        (error as PostgresException ?? error.InnerException as PostgresException)
            is {
                SqlState: PostgresErrorCodes.UniqueViolation,
                ConstraintName: InputRules.SlugIndex,
            };

    private static RestaurantTheme Theme(string? input) =>
        ApiEnum.TryParse(input, out RestaurantTheme theme)
            ? theme
            : throw AdministrationErrors.InvalidTheme();

    private RestaurantHoliday[] HolidaySeasons(Restaurant restaurant)
    {
        var today = Holidays.Today(restaurant.TimeZone, clock.GetUtcNow());
        return Holidays
            .All.Select(holiday =>
            {
                var text = ApiEnum.Text(holiday);
                var (startsOn, endsOn) = Holidays.Season(holiday, today);
                return new RestaurantHoliday(
                    text,
                    restaurant.Holidays.Contains(text),
                    startsOn,
                    endsOn
                );
            })
            .ToArray();
    }

    private static string NewPassword() =>
        Convert
            .ToBase64String(RandomNumberGenerator.GetBytes(18))
            .Replace('+', '-')
            .Replace('/', '_');
}
