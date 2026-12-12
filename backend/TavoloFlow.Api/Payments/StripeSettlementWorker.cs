using System.Threading.Channels;

namespace TavoloFlow.Api.Payments;

// Wakes the settlement after a committed write that leaves it work: a rejected prepaid request, a
// closure with something to refund, or a capture whose acceptance failed. Wakes coalesce: one pending
// wake runs one more round, however many writes asked for it.
public sealed class SettlementSignal
{
    private readonly Channel<bool> channel = Channel.CreateBounded<bool>(
        new BoundedChannelOptions(1)
        {
            FullMode = BoundedChannelFullMode.DropWrite,
            SingleReader = true,
        }
    );

    public void Wake() => channel.Writer.TryWrite(true);

    internal async Task WaitAsync(CancellationToken ct)
    {
        await channel.Reader.WaitToReadAsync(ct);
        channel.Reader.TryRead(out _);
    }
}

// Runs the settlement (design §17.7) at startup, then every minute or as soon as a write wakes it. One
// loop, so rounds never overlap. It only decides how soon customers get their money back: captures
// happen only on acceptance, and a stopped worker leaves holds to lapse at Stripe after seven days.
public sealed class StripeSettlementWorker(
    IServiceScopeFactory scopes,
    SettlementSignal signal,
    TimeProvider clock,
    ILogger<StripeSettlementWorker> logger
) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (true)
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    await scope
                        .ServiceProvider.GetRequiredService<StripeSettlement>()
                        .RunOnceAsync(stoppingToken);
                }
                catch (Exception error) when (!stoppingToken.IsCancellationRequested)
                {
                    logger.LogWarning("Payment settlement failed: {Error}.", error.GetType().Name);
                }
                using var wait = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                await Task.WhenAny(
                    Task.Delay(Interval, clock, wait.Token),
                    signal.WaitAsync(wait.Token)
                );
                await wait.CancelAsync();
                stoppingToken.ThrowIfCancellationRequested();
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }
}
