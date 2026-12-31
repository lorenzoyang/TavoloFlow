using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Online;

public enum OnlineRequestPhase
{
    // An online payment's request until its card hold is confirmed; staff never see it.
    AwaitingPayment,
    Waiting,
    Expired,
    Rejected,
    Accepted,
}

// The only rule for where a request stands; requests have no status column. A request is undecided until
// someone accepts or rejects it, and expires at ExpiresAt exactly. While undecided, it waits for staff if
// it is paid offline or its online hold is authorized, and otherwise for the customer's payment. Now always
// comes from TimeProvider and is passed in as a parameter, never SQL now(). The queries and Phase must stay
// the same rule.
public static class OnlineRequestState
{
    // Restaurant-scoped and limited to a time range of ix_online_requests_waiting, so it never scans history.
    // Open work for the platform's services switch: waiting for staff or for payment.
    public static IQueryable<OnlineRequest> Undecided(
        this IQueryable<OnlineRequest> requests,
        Guid restaurantId,
        DateTime now
    ) =>
        requests.Where(r =>
            r.RestaurantId == restaurantId
            && r.AcceptedAt == null
            && r.RejectedAt == null
            && r.ExpiresAt > now
        );

    // What staff decide on, and what the waiting caps count.
    public static IQueryable<OnlineRequest> Waiting(
        this IQueryable<OnlineRequest> requests,
        Guid restaurantId,
        DateTime now
    ) =>
        requests
            .Undecided(restaurantId, now)
            .Where(r => r.PaymentMethod == OnlinePaymentMethod.Offline || r.AuthorizedAt != null);

    public static IQueryable<OnlineRequest> AwaitingPayment(
        this IQueryable<OnlineRequest> requests,
        Guid restaurantId,
        DateTime now
    ) =>
        requests
            .Undecided(restaurantId, now)
            .Where(r => r.PaymentMethod == OnlinePaymentMethod.Online && r.AuthorizedAt == null);

    // The local deadline stops us offering the page. Only settlement can rule out a lost
    // hold notice for a stored checkout. This affects customer answers, never staff or settlement.
    public static bool PaymentVerifying(
        DateTime expiresAt,
        DateTime? authorizedAt,
        bool hasCheckout,
        DateTime? settledAt,
        DateTime now
    ) => expiresAt <= now && authorizedAt is null && hasCheckout && settledAt is null;

    // The browser keeps its link while the page is payable or being verified.
    // ix_online_requests_unsettled excludes historical payments already reconciled.
    public static IQueryable<OnlineRequest> PendingCheckout(
        this IQueryable<OnlineRequest> requests,
        Guid restaurantId,
        string browserKey,
        DateTime now
    ) =>
        requests.Where(r =>
            r.RestaurantId == restaurantId
            && r.BrowserKey == browserKey
            && r.PaymentMethod == OnlinePaymentMethod.Online
            && r.AcceptedAt == null
            && r.AuthorizedAt == null
            && r.PaymentSettledAt == null
            && (r.ExpiresAt > now || r.CheckoutSessionId != null)
        );

    // Online payments that ended without acceptance (rejected, or expired by now) and that the
    // settlement has not finished with: only these can still hold a customer's money. Across
    // restaurants, through ix_online_requests_unsettled.
    public static IQueryable<OnlineRequest> Unsettled(
        this IQueryable<OnlineRequest> requests,
        DateTime now
    ) =>
        requests.Where(r =>
            r.PaymentMethod == OnlinePaymentMethod.Online
            && r.AcceptedAt == null
            && r.PaymentSettledAt == null
            && (r.RejectedAt != null || r.ExpiresAt <= now)
        );

    // How far back staff see requests that ended without acceptance.
    public static readonly TimeSpan NotAcceptedWindow = TimeSpan.FromHours(24);

    // Requests staff saw (offline, or with the online hold placed) that ended without acceptance in the
    // last 24 hours: rejected, or expired by now. A rejection comes before expiry, so the expires_at range
    // of ix_online_requests_unaccepted bounds both and the query never scans history.
    public static IQueryable<OnlineRequest> NotAccepted(
        this IQueryable<OnlineRequest> requests,
        Guid restaurantId,
        DateTime now
    )
    {
        var since = now - NotAcceptedWindow;
        return requests.Where(r =>
            r.RestaurantId == restaurantId
            && r.AcceptedAt == null
            && r.ExpiresAt > since
            && (r.PaymentMethod == OnlinePaymentMethod.Offline || r.AuthorizedAt != null)
            && (
                (r.RejectedAt != null && r.RejectedAt > since)
                || (r.RejectedAt == null && r.ExpiresAt <= now)
            )
        );
    }

    // When the customer's order ended: at expiry, at rejection, or when the accepted order's session
    // closed. Null while it goes on (awaiting payment, waiting, or accepted with the session still ACTIVE).
    public static DateTime? EndedAt(
        OnlineRequest request,
        DateTime? sessionClosedAt,
        DateTime now
    ) =>
        Phase(request, now) switch
        {
            OnlineRequestPhase.Expired => request.ExpiresAt,
            OnlineRequestPhase.Rejected => request.RejectedAt,
            OnlineRequestPhase.Accepted => sessionClosedAt,
            _ => null,
        };

    public static OnlineRequestPhase Phase(OnlineRequest request, DateTime now) =>
        request.AcceptedAt is not null ? OnlineRequestPhase.Accepted
        : request.RejectedAt is not null ? OnlineRequestPhase.Rejected
        : request.ExpiresAt <= now ? OnlineRequestPhase.Expired
        : AwaitsPayment(request) ? OnlineRequestPhase.AwaitingPayment
        : OnlineRequestPhase.Waiting;

    public static bool AwaitsPayment(OnlineRequest request) =>
        request.PaymentMethod == OnlinePaymentMethod.Online && request.AuthorizedAt is null;
}
