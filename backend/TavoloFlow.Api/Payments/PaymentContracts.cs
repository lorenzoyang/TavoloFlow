using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Payments;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record StripeConnectionInput(
    [Required, StringLength(StripeKeys.MaxInputLength)] string? RestrictedKey
);

// What the platform sees of a connection: never the key, only its last four characters.
public sealed record StripeConnectionSummary(
    bool TestMode,
    string Last4,
    bool Webhook,
    DateTime ConnectedAt,
    DateTime? FailedAt
)
{
    public static StripeConnectionSummary From(StripeAccount account) =>
        new(
            account.TestMode,
            account.KeyLast4,
            account.WebhookEndpointId is not null,
            account.ConnectedAt,
            account.FailedAt
        );
}

// Restricted keys only (rk_live_ or rk_test_): a secret key (sk_) could do anything on the account.
// Stripe's sandbox keys also start with rk_test_.
public static partial class StripeKeys
{
    public const int MaxInputLength = 300;

    public static string? Normalize(string? input)
    {
        var key = input?.Trim();
        return key is not null && Format().IsMatch(key) ? key : null;
    }

    public static bool IsTestMode(string key) =>
        key.StartsWith("rk_test_", StringComparison.Ordinal);

    [GeneratedRegex("^rk_(live|test)_[A-Za-z0-9]{24,247}$")]
    private static partial Regex Format();
}

public static class PaymentErrors
{
    public static ApiException InvalidKey() =>
        ApiException.Validation(
            "Paste a Stripe restricted key, starting with rk_live_ or rk_test_.",
            "restrictedKey",
            "Not a restricted key."
        );

    public static ApiException KeyRejected() =>
        new(
            400,
            "STRIPE_KEY_REJECTED",
            "Stripe refused the restricted key: check that it was copied whole and is still active."
        );

    public static ApiException PermissionsMissing(StripePermission[] missing) =>
        new(
            400,
            "STRIPE_PERMISSIONS_MISSING",
            "The restricted key lacks write permissions the connection needs."
        )
        {
            Extensions = new() { ["missing"] = missing.Select(ApiEnum.Text).ToArray() },
        };

    public static ApiException Unavailable() =>
        new(503, "STRIPE_UNAVAILABLE", "Stripe couldn't be reached. Try again in a moment.");

    public static ApiException NotConnected() =>
        new(
            409,
            "STRIPE_NOT_CONNECTED",
            "Online payment needs a Stripe account connected by the platform first."
        );

    public static ApiException PaymentsPending() =>
        new(
            409,
            "PAYMENTS_PENDING",
            "Online payments are still pending (holds, open prepaid orders or refunds): until they are settled the Stripe connection stays, and only a key of the same Stripe account can replace it."
        );
}
