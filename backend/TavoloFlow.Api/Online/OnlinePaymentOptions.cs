using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Online;

// The only server copy of which payment methods an online order may use; checkout's paymentOptions in
// features/online-order/state.ts repeats it. A delivery without a quoted fee cannot be paid online,
// because the hold must equal what acceptance captures.
public static class OnlinePaymentOptions
{
    public static bool Allows(
        PaymentMode mode,
        bool prepayScheduledPickup,
        OnlinePaymentMethod method,
        bool scheduled,
        bool deliveryWithoutQuote
    ) =>
        method == OnlinePaymentMethod.Online
            ? mode != PaymentMode.OfflineOnly && !deliveryWithoutQuote
            : mode switch
            {
                PaymentMode.OfflineOnly => true,
                PaymentMode.OnlineOnly => false,
                _ => !(scheduled && prepayScheduledPickup),
            };
}
