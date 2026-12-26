using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.Logging.Abstractions;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Tests;

public sealed class StripeClientTests
{
    [Fact]
    public async Task Capture_DifferentPaymentIntent_DoesNotConfirmCharge()
    {
        using var reply = new Reply(
            new
            {
                id = "pi_other",
                status = "succeeded",
                amount_received = 700,
            }
        );
        var client = reply.Client();
        await Assert.ThrowsAsync<StripeException>(() =>
            client.CaptureAsync("test", "pi_expected", Guid.NewGuid(), Guid.NewGuid(), default)
        );
    }

    [Fact]
    public async Task Cancel_DifferentPaymentIntent_DoesNotConfirmRelease()
    {
        using var reply = new Reply(new { id = "pi_other", status = "canceled" });
        var client = reply.Client();
        await Assert.ThrowsAsync<StripeException>(() =>
            client.CancelAsync("test", "pi_expected", Guid.NewGuid(), Guid.NewGuid(), default)
        );
    }

    [Fact]
    public async Task GetPaymentIntent_DifferentPaymentIntent_RefusesChargeDetails()
    {
        using var reply = new Reply(new { id = "pi_other", status = "succeeded" });
        var client = reply.Client();
        await Assert.ThrowsAsync<StripeException>(() =>
            client.GetPaymentIntentAsync("test", "pi_expected", Guid.NewGuid(), default)
        );
    }

    [Fact]
    public async Task GetCheckout_DifferentSession_DoesNotConfirmExpiry()
    {
        using var reply = new Reply(new { id = "cs_other", status = "expired" });
        var client = reply.Client();
        await Assert.ThrowsAsync<StripeException>(() =>
            client.GetCheckoutAsync("test", "cs_expected", Guid.NewGuid(), default)
        );
    }

    [Theory]
    [InlineData("pi_other", 700)]
    [InlineData("pi_expected", 500)]
    public async Task Refund_InconsistentResponse_DoesNotConfirmRefund(string intent, int amount)
    {
        using var reply = new Reply(
            new
            {
                payment_intent = intent,
                amount,
                status = "succeeded",
            }
        );
        var client = reply.Client();
        await Assert.ThrowsAsync<StripeException>(() =>
            client.RefundAsync("test", "pi_expected", 700, "request", Guid.NewGuid(), default)
        );
    }

    [Theory]
    [InlineData(0, 123)]
    [InlineData(256, 123)]
    [InlineData(12, long.MaxValue)]
    [InlineData(12, long.MinValue)]
    public async Task GetCheckout_InvalidIntent_ReportsAnInvalidStripeReply(
        int length,
        long created
    )
    {
        using var reply = new Reply(
            new
            {
                id = "cs_test",
                status = "complete",
                payment_intent = new
                {
                    id = new string('a', length),
                    status = "requires_capture",
                    latest_charge = new { created },
                },
            }
        );
        var error = await Assert.ThrowsAsync<StripeException>(() =>
            reply.Client().GetCheckoutAsync("test", "cs_test", Guid.NewGuid(), default)
        );
        Assert.Equal(StripeFailure.Unavailable, error.Failure);
    }

    private sealed class Reply(object body) : HttpMessageHandler, IHttpClientFactory
    {
        public StripeClient Client() => new(this, NullLogger<StripeClient>.Instance);

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken
        ) =>
            Task.FromResult(
                new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) }
            );
    }
}
