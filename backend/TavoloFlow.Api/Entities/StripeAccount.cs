namespace TavoloFlow.Api.Entities;

// A restaurant's own Stripe account, connected by the platform with a restricted key. The key and the
// webhook signing secret are encrypted with purpose-bound Data Protection (StripeSecrets), used only on
// the server and never returned. The webhook exists only when the server has an HTTPS public origin.
public sealed class StripeAccount
{
    public Guid RestaurantId { get; set; }
    public required string RestrictedKeyCiphertext { get; set; }
    public required string KeyLast4 { get; set; }
    public bool TestMode { get; set; }
    public string? WebhookEndpointId { get; set; }
    public string? WebhookSecretCiphertext { get; set; }
    public DateTime ConnectedAt { get; set; }

    // When Stripe last refused the key (revoked or missing a permission); a later success clears it.
    public DateTime? FailedAt { get; set; }

    public Restaurant Restaurant { get; set; } = null!;
}
