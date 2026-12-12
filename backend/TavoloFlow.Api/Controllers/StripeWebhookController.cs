using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Controllers;

// Stripe's servers call this, not a browser: no identity, no CSRF token and no customer rate limit. Each
// request proves itself with the restaurant's signing secret (StripeWebhooks). 2xx tells Stripe to stop;
// a 5xx (Stripe unavailable while reading the payment page back) makes it retry for up to three days.
[ApiController]
[AllowAnonymous]
[ExternalCallback]
public sealed class StripeWebhookController(StripeWebhooks webhooks) : ControllerBase
{
    [HttpPost("api/webhooks/stripe/{restaurantId:guid}")]
    [RequestSizeLimit(65_536)]
    public async Task<IActionResult> Receive(Guid restaurantId, CancellationToken ct)
    {
        using var body = new MemoryStream();
        await Request.Body.CopyToAsync(body, ct);
        var outcome = await webhooks.HandleAsync(
            restaurantId,
            body.ToArray(),
            Request.Headers["Stripe-Signature"].ToString(),
            ct
        );
        return outcome == StripeWebhookOutcome.Handled
            ? NoContent()
            : BadRequest(
                ApiError.Create(
                    HttpContext,
                    "STRIPE_SIGNATURE_INVALID",
                    "The Stripe signature is missing, invalid or too old."
                )
            );
    }
}
