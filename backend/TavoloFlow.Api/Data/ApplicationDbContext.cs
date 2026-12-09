using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Data;

public sealed class ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
    : DbContext(options)
{
    public DbSet<PlatformUser> PlatformUsers => Set<PlatformUser>();
    public DbSet<Restaurant> Restaurants => Set<Restaurant>();
    public DbSet<RestaurantSubscriptionPeriod> RestaurantSubscriptionPeriods =>
        Set<RestaurantSubscriptionPeriod>();
    public DbSet<RestaurantUser> RestaurantUsers => Set<RestaurantUser>();
    public DbSet<RestaurantTable> RestaurantTables => Set<RestaurantTable>();
    public DbSet<MenuCategory> MenuCategories => Set<MenuCategory>();
    public DbSet<MenuItem> MenuItems => Set<MenuItem>();
    public DbSet<MenuItemImage> MenuItemImages => Set<MenuItemImage>();
    public DbSet<MenuOptionGroup> MenuOptionGroups => Set<MenuOptionGroup>();
    public DbSet<MenuOption> MenuOptions => Set<MenuOption>();
    public DbSet<MenuItemOptionGroup> MenuItemOptionGroups => Set<MenuItemOptionGroup>();
    public DbSet<DiningSession> DiningSessions => Set<DiningSession>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<OnlineHour> OnlineHours => Set<OnlineHour>();
    public DbSet<OnlineCounter> OnlineCounters => Set<OnlineCounter>();
    public DbSet<OnlineRequest> OnlineRequests => Set<OnlineRequest>();
    public DbSet<OnlineCoupon> OnlineCoupons => Set<OnlineCoupon>();
    public DbSet<DeliveryTier> DeliveryTiers => Set<DeliveryTier>();
    public DbSet<StripeAccount> StripeAccounts => Set<StripeAccount>();
    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();

    public DbSet<SubscriptionNotice> SubscriptionNotices => Set<SubscriptionNotice>();
    public DbSet<PlatformSubscriptionReceipt> PlatformSubscriptionReceipts =>
        Set<PlatformSubscriptionReceipt>();
    public DbSet<PlatformPushSubscription> PlatformPushSubscriptions =>
        Set<PlatformPushSubscription>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ApplicationDbContext).Assembly);
    }
}
