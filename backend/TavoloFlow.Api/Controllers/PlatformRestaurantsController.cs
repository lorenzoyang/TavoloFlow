using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TavoloFlow.Api.Payments;
using TavoloFlow.Api.Platform;

namespace TavoloFlow.Api.Controllers;

[ApiController]
[Route("api/platform/restaurants")]
[Authorize(Policy = PlatformAuthentication.Policy)]
public sealed class PlatformRestaurantsController(
    RestaurantAdministration service,
    StripeConnections stripe,
    CurrentPlatformAccount current
) : ControllerBase
{
    private Guid Actor => current.RequireUser().Id;

    [HttpGet]
    public async Task<IActionResult> List(
        string? search,
        string? status,
        string? subscriptionStatus,
        string? sort,
        int page = 1,
        int pageSize = 20,
        CancellationToken ct = default
    ) => Ok(await service.ListAsync(search, status, subscriptionStatus, sort, page, pageSize, ct));

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Detail(Guid id, CancellationToken ct) =>
        Ok(await service.ReadAsync(id, ct));

    [HttpPost]
    public async Task<IActionResult> Create(CreateRestaurantInput input, CancellationToken ct) =>
        StatusCode(201, await service.CreateAsync(input, Actor, ct));

    // The connection cascades with the restaurant; its webhook in Stripe goes afterwards, best effort.
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        var stripeAccount = await stripe.FindAsync(id, ct);
        await service.DeleteAsync(id, Actor, ct);
        if (stripeAccount is not null)
            await stripe.RemoveWebhookAsync(stripeAccount);
        return NoContent();
    }

    [HttpPatch("{id:guid}/service-status")]
    public async Task<IActionResult> Status(
        Guid id,
        ServiceStatusInput input,
        CancellationToken ct
    ) => Ok(await service.SetStatusAsync(id, input.Status, Actor, ct));

    [HttpPatch("{id:guid}/google-maps-url")]
    public async Task<IActionResult> MapsUrl(
        Guid id,
        GoogleMapsUrlInput input,
        CancellationToken ct
    ) => Ok(await service.SetGoogleMapsUrlAsync(id, input.GoogleMapsUrl, Actor, ct));

    [HttpPatch("{id:guid}/join-code-required")]
    public async Task<IActionResult> JoinCodeRequired(
        Guid id,
        JoinCodeRequiredInput input,
        CancellationToken ct
    ) => Ok(await service.SetJoinCodeRequiredAsync(id, input.JoinCodeRequired!.Value, Actor, ct));

    [HttpPatch("{id:guid}/services")]
    public async Task<IActionResult> Services(Guid id, ServicesInput input, CancellationToken ct) =>
        Ok(await service.SetServicesAsync(id, input, Actor, ct));

    [HttpPatch("{id:guid}/slug")]
    public async Task<IActionResult> Slug(Guid id, SlugInput input, CancellationToken ct) =>
        Ok(await service.SetSlugAsync(id, input.Slug, Actor, ct));

    [HttpPatch("{id:guid}/theme")]
    public async Task<IActionResult> Theme(Guid id, ThemeInput input, CancellationToken ct) =>
        Ok(await service.SetThemeAsync(id, input.Theme, Actor, ct));

    [HttpPatch("{id:guid}/holidays")]
    public async Task<IActionResult> Holidays(Guid id, HolidaysInput input, CancellationToken ct) =>
        Ok(await service.SetHolidaysAsync(id, input.Holidays, Actor, ct));

    [HttpPatch("{id:guid}/default-language")]
    public async Task<IActionResult> DefaultLanguage(
        Guid id,
        DefaultLanguageInput input,
        CancellationToken ct
    ) => Ok(await service.SetDefaultLanguageAsync(id, input.DefaultLanguage, Actor, ct));

    [HttpPatch("{id:guid}/delivery-origin")]
    public async Task<IActionResult> DeliveryOrigin(
        Guid id,
        DeliveryOriginInput input,
        CancellationToken ct
    ) => Ok(await service.SetDeliveryOriginAsync(id, input, Actor, ct));

    [HttpPut("{id:guid}/payment")]
    public async Task<IActionResult> Payment(Guid id, PaymentInput input, CancellationToken ct) =>
        Ok(await service.SetPaymentAsync(id, input, Actor, ct));

    [HttpPut("{id:guid}/stripe")]
    public async Task<IActionResult> ConnectStripe(
        Guid id,
        StripeConnectionInput input,
        CancellationToken ct
    ) => Ok(await stripe.ConnectAsync(id, input.RestrictedKey, Actor, ct));

    [HttpDelete("{id:guid}/stripe")]
    public async Task<IActionResult> DisconnectStripe(Guid id, CancellationToken ct)
    {
        await stripe.DisconnectAsync(id, Actor, ct);
        return NoContent();
    }

    [HttpPatch("{id:guid}/users/{userId:guid}/active")]
    public async Task<IActionResult> Active(
        Guid id,
        Guid userId,
        AccountActiveInput input,
        CancellationToken ct
    ) =>
        Ok(
            await service.SetActiveAsync(
                id,
                userId,
                input.ExpectedCredentialVersion!.Value,
                input.IsActive!.Value,
                Actor,
                ct
            )
        );

    [HttpPost("{id:guid}/users/{userId:guid}/reset-password")]
    public async Task<IActionResult> Reset(
        Guid id,
        Guid userId,
        ResetAccountInput input,
        CancellationToken ct
    ) =>
        Ok(
            await service.ResetAsync(
                id,
                userId,
                input.ExpectedCredentialVersion!.Value,
                $"platform:{Actor}",
                ct
            )
        );
}
