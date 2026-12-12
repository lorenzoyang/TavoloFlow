using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Data;

namespace TavoloFlow.Api.Payments;

public enum StripeWebhookOutcome
{
    // Recorded, already recorded, or not for this server: Stripe stops retrying.
    Handled,

    // No usable signing secret, or the signature is missing, wrong or too old.
    SignatureRejected,
}

// Stripe's signature: HMAC-SHA256 over "{timestamp}.{body}" with the endpoint's signing secret, sent as
// t=...,v1=... in Stripe-Signature. The timestamp must be within five minutes of now (TimeProvider).
public static class StripeSignatures
{
    public static readonly TimeSpan Tolerance = TimeSpan.FromMinutes(5);

    public static bool Verify(byte[] payload, string? header, string secret, DateTimeOffset now)
    {
        if (string.IsNullOrEmpty(header))
            return false;
        long? timestamp = null;
        var signatures = new List<byte[]>();
        foreach (var part in header.Split(','))
        {
            var pair = part.Split('=', 2);
            if (pair.Length != 2)
                continue;
            if (
                pair[0] == "t"
                && long.TryParse(
                    pair[1],
                    NumberStyles.None,
                    CultureInfo.InvariantCulture,
                    out var t
                )
            )
                timestamp = t;
            else if (pair[0] == "v1" && pair[1].Length == 64)
            {
                try
                {
                    signatures.Add(Convert.FromHexString(pair[1]));
                }
                catch (FormatException) { }
            }
        }
        if (timestamp is not { } seconds || signatures.Count == 0)
            return false;
        if (seconds < now.ToUnixTimeSeconds() - (long)Tolerance.TotalSeconds)
            return false;
        if (seconds > now.ToUnixTimeSeconds() + (long)Tolerance.TotalSeconds)
            return false;
        byte[] signed =
        [
            .. Encoding.UTF8.GetBytes(seconds.ToString(CultureInfo.InvariantCulture) + "."),
            .. payload,
        ];
        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed);
        return signatures.Any(signature =>
            CryptographicOperations.FixedTimeEquals(signature, expected)
        );
    }
}

// POST /api/webhooks/stripe/{restaurantId}: each restaurant's endpoint, created when the platform connects
// its Stripe account and subscribed to checkout.session.completed only. Nothing here is trusted until the
// signature matches that restaurant's secret, and even then the payment page is read back from Stripe
// (OnlinePayments). Never logs the body, the signature or the secret.
public sealed class StripeWebhooks(
    ApplicationDbContext db,
    StripeSecrets secrets,
    IOptions<StripeOptions> options,
    OnlinePayments payments,
    TimeProvider clock,
    ILogger<StripeWebhooks> logger
)
{
    public async Task<StripeWebhookOutcome> HandleAsync(
        Guid restaurantId,
        byte[] payload,
        string? signature,
        CancellationToken ct
    )
    {
        var stored = await db
            .StripeAccounts.AsNoTracking()
            .Where(a => a.RestaurantId == restaurantId)
            .Select(a => new { a.WebhookSecretCiphertext })
            .SingleOrDefaultAsync(ct);
        // Local connections create no webhook; `stripe listen` signs with its own secret, which the
        // options validator allows in Development only.
        var secret = stored switch
        {
            null => null,
            { WebhookSecretCiphertext: { } ciphertext } => secrets.UnprotectWebhookSecret(
                restaurantId,
                ciphertext
            ),
            _ => InputRules.TrimToNull(options.Value.DevelopmentWebhookSecret),
        };
        if (
            secret is null
            || !StripeSignatures.Verify(payload, signature, secret, clock.GetUtcNow())
        )
        {
            logger.LogWarning(
                "Stripe webhook for restaurant {RestaurantId} rejected: {Reason}.",
                restaurantId,
                secret is null ? "no signing secret" : "invalid signature"
            );
            return StripeWebhookOutcome.SignatureRejected;
        }
        if (Completed(payload) is { } completed)
            await payments.ConfirmCompletedAsync(
                restaurantId,
                completed.CheckoutId,
                completed.ClientReferenceId,
                ct
            );
        return StripeWebhookOutcome.Handled;
    }

    // The payment page a checkout.session.completed event names; null for any other event.
    private static (string CheckoutId, string? ClientReferenceId)? Completed(byte[] payload)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            var root = document.RootElement;
            if (
                root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("type", out var type)
                || type.ValueKind != JsonValueKind.String
                || type.GetString() != StripeClient.WebhookEvent
                || !root.TryGetProperty("data", out var data)
                || data.ValueKind != JsonValueKind.Object
                || !data.TryGetProperty("object", out var checkout)
                || checkout.ValueKind != JsonValueKind.Object
                || !checkout.TryGetProperty("id", out var id)
                || id.ValueKind != JsonValueKind.String
                || id.GetString() is not { Length: > 0 and <= StripeClient.MaxIdLength } checkoutId
            )
                return null;
            var reference =
                checkout.TryGetProperty("client_reference_id", out var value)
                && value.ValueKind == JsonValueKind.String
                    ? value.GetString()
                    : null;
            return (checkoutId, reference);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
