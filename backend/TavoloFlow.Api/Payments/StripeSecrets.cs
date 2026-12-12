using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;

namespace TavoloFlow.Api.Payments;

// Encrypts a restaurant's Stripe restricted key and webhook signing secret with Data Protection. The
// purpose names the restaurant, so a ciphertext copied to another restaurant's row does not decrypt.
// Without the server's key ring (a move that left the keys behind) nothing decrypts, and the platform
// connects the restaurant again.
public sealed class StripeSecrets(IDataProtectionProvider protection)
{
    private const string KeyPurpose = "TavoloFlow.Payments.StripeKey.v1";
    private const string WebhookSecretPurpose = "TavoloFlow.Payments.StripeWebhookSecret.v1";

    public string ProtectKey(Guid restaurantId, string key) =>
        Protector(KeyPurpose, restaurantId).Protect(key);

    public string? UnprotectKey(Guid restaurantId, string ciphertext) =>
        Unprotect(KeyPurpose, restaurantId, ciphertext);

    public string ProtectWebhookSecret(Guid restaurantId, string secret) =>
        Protector(WebhookSecretPurpose, restaurantId).Protect(secret);

    public string? UnprotectWebhookSecret(Guid restaurantId, string ciphertext) =>
        Unprotect(WebhookSecretPurpose, restaurantId, ciphertext);

    private IDataProtector Protector(string purpose, Guid restaurantId) =>
        protection.CreateProtector(purpose, restaurantId.ToString());

    private string? Unprotect(string purpose, Guid restaurantId, string ciphertext)
    {
        try
        {
            return Protector(purpose, restaurantId).Unprotect(ciphertext);
        }
        catch (Exception error) when (error is CryptographicException or FormatException)
        {
            return null;
        }
    }
}
