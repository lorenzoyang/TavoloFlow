using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using TavoloFlow.Api.Accounts;
using TavoloFlow.Api.Billing;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;

namespace TavoloFlow.Api.Controllers;

// The staff online orders page and banner: STAFF and OWNER both accept and reject.
[ApiController]
[Authorize(Policy = StoreAuthentication.StaffPolicy)]
public sealed class OnlineOrdersController(
    OnlineStaffService service,
    BillingService billing,
    CurrentAccount current
) : ControllerBase
{
    private Guid RestaurantId => current.RequireUser().RestaurantId;

    [HttpGet("api/staff/online/pending")]
    public async Task<IActionResult> Pending(CancellationToken ct) =>
        Ok(await service.PendingAsync(RestaurantId, ct));

    [HttpGet("api/staff/online/active")]
    public async Task<IActionResult> Active(CancellationToken ct) =>
        Ok(await service.ActiveAsync(RestaurantId, ct));

    [HttpGet("api/staff/online/not-accepted")]
    public async Task<IActionResult> NotAccepted(CancellationToken ct) =>
        Ok(await service.NotAcceptedAsync(RestaurantId, ct));

    [HttpPost("api/staff/online/requests/{id:guid}/accept")]
    public async Task<IActionResult> Accept(
        Guid id,
        OnlineAcceptInput input,
        CancellationToken ct
    ) => Ok(await service.AcceptAsync(RestaurantId, id, input, ct));

    [HttpPost("api/staff/online/sessions/{id:guid}/cancel-reservation")]
    public async Task<IActionResult> CancelReservation(
        Guid id,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] OnlineCancelReservationInput? input,
        CancellationToken ct
    )
    {
        ReservationCancelReason? reason = null;
        if (input?.Reason is { } text)
        {
            if (!ApiEnum.TryParse(text, out ReservationCancelReason parsed))
                throw ApiException.Validation(
                    "Choose a listed reason.",
                    "reason",
                    "Invalid reason."
                );
            reason = parsed;
        }
        await billing.CancelReservationAsync(RestaurantId, id, reason, ct);
        return NoContent();
    }

    [HttpPost("api/staff/online/requests/{id:guid}/reject")]
    public async Task<IActionResult> Reject(Guid id, OnlineRejectInput input, CancellationToken ct)
    {
        await service.RejectAsync(RestaurantId, id, input, ct);
        return NoContent();
    }
}
