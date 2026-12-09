using Microsoft.Extensions.Options;

namespace TavoloFlow.Api.Payments;

// Where customers and Stripe reach this server: https://{DOMAIN} in production, the Vite origin in
// development. Connecting a restaurant creates its Stripe webhook only for an HTTPS origin, because
// Stripe cannot deliver to localhost or a LAN address; there the payment page's return check confirms
// payments instead.
public sealed class StripeOptions
{
    public const string Section = "Stripe";

    public string? PublicOrigin { get; set; }

    // Development only: the signing secret `stripe listen --print-secret` prints, used for a restaurant
    // that has no stored webhook secret (local connections create no webhook).
    public string? DevelopmentWebhookSecret { get; set; }

    public string? WebhookUrl(Guid restaurantId) =>
        PublicOrigin is { } origin && origin.StartsWith("https://", StringComparison.Ordinal)
            ? $"{origin}/api/webhooks/stripe/{restaurantId}"
            : null;
}

internal sealed class StripeOptionsValidator(IHostEnvironment environment)
    : IValidateOptions<StripeOptions>
{
    public ValidateOptionsResult Validate(string? name, StripeOptions options)
    {
        if (!string.IsNullOrEmpty(options.DevelopmentWebhookSecret))
        {
            if (!environment.IsDevelopment())
                return ValidateOptionsResult.Fail(
                    "Stripe:DevelopmentWebhookSecret is for local development only. Remove it here."
                );
            if (!options.DevelopmentWebhookSecret.StartsWith("whsec_", StringComparison.Ordinal))
                return ValidateOptionsResult.Fail(
                    "Set Stripe:DevelopmentWebhookSecret to the whsec_ secret that stripe listen prints."
                );
        }
        var origin = options.PublicOrigin;
        if (string.IsNullOrEmpty(origin) && !environment.IsProduction())
            return ValidateOptionsResult.Success;
        // Exactly scheme://host[:port], as Uri writes it: lowercase, no path, query or trailing slash.
        var valid =
            Uri.TryCreate(origin, UriKind.Absolute, out var uri)
            && (
                uri.Scheme == Uri.UriSchemeHttps
                || (uri.Scheme == Uri.UriSchemeHttp && !environment.IsProduction())
            )
            && uri.UserInfo.Length == 0
            && uri.GetLeftPart(UriPartial.Authority) == origin;
        return valid
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail(
                "Set Stripe:PublicOrigin to this server's public origin, such as https://app.example.com "
                    + "(HTTPS in production, without a path or trailing slash)."
            );
    }
}
