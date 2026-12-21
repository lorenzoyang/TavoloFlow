import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ApiError, withTimeout } from "@/lib/api";
import { randomUuid } from "@/lib/ids";
import { isLive, useLiveActive } from "@/lib/useLiveView";
import { useOperations } from "@/lib/useOperations";
import type { Language } from "@/lib/language";
import type { MenuItem } from "@/features/menu/api";
import {
  addItem,
  CartError,
  editLine,
  persistCart,
  refreshCart,
  type CartLine,
} from "@/features/orders/state";
import { freeDeliveryShortfall, normalizeCouponCode } from "@/features/online/state";
import { deviceStorage } from "@/features/public-menu/useGuestLanguage";
import {
  checkPayment,
  onlineMenuKey,
  onlineContextQuery,
  readCoupon,
  readDeliveryQuote,
  readOnlineMenu,
  readSubmission,
  submitOnlineRequest,
  type OnlineMenu,
  type OnlineStatus,
  type OnlineSubmission,
} from "./api";
import { onlineOrderError, type OnlineOrderMessage } from "./messages";
import {
  checkoutFormFromIntent,
  clearOrderToken,
  createOnlineIntent,
  currentQuote,
  deliveryMinOrderCents,
  deliveryShortfallCents,
  feeStatus,
  forgetReservations,
  MAX_ADDRESS_LENGTH,
  emptyCheckoutForm,
  emptyOnlineCart,
  existingSubmission,
  omitRefusedPickupTime,
  onlineCartAmounts,
  onlineCartKey,
  otherUnpaidOrder,
  paymentChoice,
  paymentOptions,
  paymentPage,
  pickupTimeIssue,
  quotedDeliveryTier,
  restoreOnlineCart,
  rememberOnlineOrder,
  scheduledOnlyForm,
  submissionFailure,
  submissionOutcome,
  type CheckoutForm,
  type OnlineCart,
} from "./state";

// Why the checkout cannot continue when the restaurant is not taking orders.
const closedMessages: Record<
  Exclude<OnlineStatus, "OPEN" | "SCHEDULED_ONLY">,
  OnlineOrderMessage
> = {
  BUSY: "busy",
  PAUSED: "paused",
  CLOSED_HOURS: "closed",
  NOT_OFFERED: "notOffered",
  SUSPENDED: "suspended",
};

// The customer's online cart in this tab and the request it becomes. The full intent (request ID,
// fulfillment, name, phone, address, lines and coupon) is saved and read back before the POST, so a lost
// result is recovered by GET with that request ID, and only an explicit retry resends the same request.
// One request at a time. An online payment leaves for Stripe's payment page with the intent still
// saved, so returning without paying finds it again: the customer continues paying or frees the cart.
// language is the page's, which an online payment's page speaks.
export function useOnlineCart(slug: string, data: OnlineMenu, language: Language) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const restaurantId = data.restaurant.id;
  const key = onlineCartKey(restaurantId);
  const [initial] = useState(() => {
    try {
      return { cart: restoreOnlineCart(sessionStorage.getItem(key), restaurantId), problem: null };
    } catch (e) {
      return {
        cart: emptyOnlineCart(restaurantId),
        problem: e instanceof CartError ? e.issue : ("storage" as const),
      };
    }
  });
  const [cart, setCart] = useState(initial.cart);
  const [blocked] = useState(initial.problem);
  const [message, setMessage] = useState<OnlineOrderMessage | null>(initial.problem);
  // The lines refreshed against the latest menu, shown with the checkout form until sent.
  const [review, setReview] = useState<OnlineCart | null>(null);
  const [form, setForm] = useState<CheckoutForm>(emptyCheckoutForm);
  const [refusedPickupTime, setRefusedPickupTime] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  // The cart's submission, found stored but not paid yet; only its own read sets it.
  const [unpaid, setUnpaid] = useState<OnlineSubmission | null>(null);
  // An unpaid order the customer gave up on in this tab, which the ordering context stops offering.
  const [released, setReleased] = useState<string | null>(null);
  const current = useRef(cart);
  const live = useRef(data);
  useLayoutEffect(() => {
    live.current = data;
  }, [data]);
  const ops = useOperations();
  const active = useLiveActive();
  const contextOptions = onlineContextQuery(slug);
  const context = useQuery({
    ...contextOptions,
    enabled: active,
    refetchInterval: (query) =>
      active && (query.state.data?.pending || query.state.data?.awaitingPayment) ? 10_000 : false,
    refetchIntervalInBackground: false,
  });
  const contextReady = !!context.data && !context.isError && !context.data.pending;
  const checkoutBlocked = !active || !contextReady;
  // Set for a moment after a delivery fee answer arrives, so a repeated tap on the button that asked
  // for it cannot place the order before the customer has seen the fee.
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);
  const tier = quotedDeliveryTier(form, data.restaurant.deliveryTiers);
  const amounts = onlineCartAmounts(cart, review, form, tier);
  // Delivery only: the minimum this order must reach (the quoted band's, otherwise the lowest band's)
  // and what the amount shown still lacks. A new delivery order cannot be sent while it lacks
  // anything; the server checks again.
  const minOrderCents =
    form.fulfillment === "DELIVERY"
      ? deliveryMinOrderCents(data.restaurant.deliveryTiers, tier)
      : null;
  const minOrderShortfall = cart.pending
    ? 0
    : deliveryShortfallCents(amounts.totalCents, minOrderCents);
  // What checkout says about the delivery fee for the address now typed.
  const addressFee = feeStatus(form, data.restaurant.deliveryAutoQuote);
  const fee = addressFee === "QUOTED" && !tier ? "OUT_OF_RANGE" : addressFee;
  const payOptions = paymentOptions(data.payment, form, fee);
  const payment = paymentChoice(payOptions, form.payment);
  // Outside the hours only a scheduled pickup can be ordered: entering the checkout, or the hours
  // ending while it is open, switches the form to one (scheduledOnlyForm). A sent intent stays as is.
  const scheduledOnly = data.status === "SCHEDULED_ONLY";
  useEffect(() => {
    if (scheduledOnly && review && !cart.pending)
      setForm((value) => scheduledOnlyForm(value, live.current.pickupCalendar));
  }, [scheduledOnly, review, cart.pending]);
  const waitingOrder = context.data?.pending;
  // Another unpaid order of this browser (another tab, or a cart since lost), which the menu offers to
  // finish paying (otherUnpaidOrder). Never while an order waits for the restaurant, so the device
  // never remembers it over the waiting one.
  const otherUnpaid = otherUnpaidOrder(context.data, { own: unpaid?.statusToken, released });
  useEffect(() => {
    const storage = deviceStorage();
    if (!storage) return;
    if (waitingOrder) rememberOnlineOrder(restaurantId, waitingOrder, storage);
    if (otherUnpaid) rememberOnlineOrder(restaurantId, otherUnpaid, storage);
  }, [restaurantId, waitingOrder, otherUnpaid]);

  const remember = useCallback(
    (next: OnlineCart, required = false) => {
      try {
        if (blocked) throw new CartError(blocked);
        persistCart(sessionStorage, key, next);
      } catch (e) {
        setMessage(e instanceof CartError ? e.issue : "storage");
        if (required) return false;
      }
      current.current = next;
      setCart(next);
      return true;
    },
    [blocked, key],
  );

  // Leaving the foreground or going offline abandons the request in flight; a pending intent stays
  // saved and is recovered by GET when the page is live again.
  const cancel = useCallback(() => {
    ops.cancelAll();
    setBusy(false);
  }, [ops]);
  useEffect(() => {
    const hidden = () => {
      if (!isLive()) cancel();
    };
    window.addEventListener("offline", hidden);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("offline", hidden);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [cancel]);

  function edit(change: (value: OnlineCart) => OnlineCart) {
    if (current.current.pending || ops.running()) return;
    try {
      const next = change(current.current);
      setMessage(null);
      setReview(null);
      remember(next);
    } catch (e) {
      setMessage(e instanceof CartError ? e.issue : "generic");
    }
  }

  function start(kind: "checkout" | "order") {
    if (ops.running()) return null;
    const op = ops.start(kind);
    if (!op) return null;
    setBusy(true);
    setMessage(null);
    return {
      signal: withTimeout(op.signal),
      active: op.isCurrent,
      finish: () => {
        if (op.finish()) setBusy(false);
      },
    };
  }

  // The submission is stored (submissionOutcome). Placed: forget the cart, remember the status link
  // for this restaurant and open it, except when a background read finds a payment completed on
  // Stripe, whose return already showed the status page: the customer came back to the menu on purpose.
  // Not paid yet: remember the link, keep the intent and open Stripe's page when there is one. Lapsed:
  // nothing reached the restaurant, so the cart is free again with its dishes and checkout filled in
  // as the order was sent.
  const success = useCallback(
    (result: OnlineSubmission, read = false) => {
      const outcome = submissionOutcome(result);
      const storage = deviceStorage();
      if (outcome === "lapsed") {
        const pending = current.current.pending;
        setUnpaid(null);
        setReview(null);
        if (pending) setForm(checkoutFormFromIntent(pending, live.current.pickupCalendar));
        remember({ ...current.current, pending: null });
        setMessage("paymentLapsed");
        return;
      }
      if (storage) rememberOnlineOrder(restaurantId, result, storage);
      if (outcome !== "placed") {
        setUnpaid(result);
        const page = paymentPage(result.paymentUrl);
        if (page) window.location.assign(page);
        return;
      }
      setUnpaid(null);
      remember(emptyOnlineCart(restaurantId));
      setReview(null);
      setForm((value) => ({ ...value, pickupDate: undefined, pickupTime: undefined }));
      setRefusedPickupTime(undefined);
      if (!(read && result.paymentStatus === "AUTHORIZED"))
        void navigate({ to: "/o/$token", params: { token: result.statusToken } });
    },
    [remember, restaurantId, navigate],
  );

  const recover = useCallback(async () => {
    const pending = current.current.pending;
    if (!pending || !isLive() || ops.running()) return;
    const op = ops.start("order");
    if (!op) return;
    setBusy(true);
    try {
      const result = await readSubmission(slug, pending.clientRequestId, withTimeout(op.signal));
      if (op.isCurrent() && current.current.pending?.clientRequestId === pending.clientRequestId)
        success(result, true);
    } catch (e) {
      if (op.isCurrent()) setMessage(e instanceof ApiError ? onlineOrderError(e.code) : "offline");
    } finally {
      if (op.finish()) setBusy(false);
    }
  }, [ops, slug, success]);

  const pendingId = cart.pending?.clientRequestId;
  useEffect(() => {
    if (!pendingId) return;
    // Mount and later checks recover with GET only; polling never replays the POST.
    const timer = window.setTimeout(() => void recover(), 0);
    const interval = window.setInterval(() => void recover(), 30_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [pendingId, recover]);

  // Continues paying an unpaid order: Stripe's page while it still awaits payment. Without one it was
  // paid, lapsed or decided meanwhile, which the cart's own read (or the ordering context) tells.
  // Nothing is persisted: checking only records a hold Stripe has placed, so repeating it is harmless.
  async function pay() {
    const order = current.current.pending ? unpaid : otherUnpaid;
    if (!order || !isLive()) return;
    const work = start("order");
    if (!work) return;
    let reread = false;
    try {
      const { paymentUrl } = await checkPayment(order.statusToken, work.signal);
      if (!work.active()) return;
      const page = paymentPage(paymentUrl);
      if (page) window.location.assign(page);
      else reread = true;
    } catch (e) {
      if (work.active()) setMessage(e instanceof ApiError ? onlineOrderError(e.code) : "offline");
    } finally {
      work.finish();
    }
    if (!reread) return;
    if (current.current.pending) void recover();
    else void client.invalidateQueries({ queryKey: contextOptions.queryKey });
  }

  // Gives up on the cart's unpaid order to change it: the dishes stay for a new checkout, filled in as
  // the order was sent, and the unpaid request lapses on its own, never reaching the restaurant. The
  // device forgets its link, and a reservation leaves the recent list too, so nothing offers to pay
  // it after the new order. A payment made on its page meanwhile still counts.
  function release() {
    const pending = current.current.pending;
    if (!unpaid || !pending || ops.running()) return;
    setReleased(unpaid.statusToken);
    setUnpaid(null);
    setReview(null);
    setMessage(null);
    setForm(checkoutFormFromIntent(pending, live.current.pickupCalendar));
    const storage = deviceStorage();
    if (storage) {
      if (unpaid.requestedPickupAt) forgetReservations(restaurantId, [unpaid.statusToken], storage);
      else clearOrderToken(restaurantId, unpaid.statusToken, storage);
    }
    remember({ ...current.current, pending: null });
  }

  // Rereads the menu and its status, so the checkout shows current prices and the restaurant is open.
  async function checkout() {
    if (!isLive()) return;
    if (current.current.pending || !current.current.lines.length || blocked) return;
    const work = start("checkout");
    if (!work) return;
    try {
      const latestContext = await client.fetchQuery(contextOptions);
      if (!work.active()) return;
      if (latestContext.pending) {
        setMessage("browserPending");
        return;
      }
      const latest = await readOnlineMenu(slug, work.signal);
      if (!work.active()) return;
      client.setQueryData(onlineMenuKey(slug), latest);
      if (latest.status !== "OPEN" && latest.status !== "SCHEDULED_ONLY") {
        setMessage(closedMessages[latest.status]);
        return;
      }
      const next = refreshCart(current.current, latest.menu.items, latest.menu.optionGroups);
      remember(next);
      setReview(next);
      setRequestId(randomUuid());
      // Delivery was turned off since the customer chose it: back to pickup, and say why.
      if (form.fulfillment === "DELIVERY" && !latest.restaurant.deliveryEnabled) {
        setForm({ ...form, fulfillment: "PICKUP" });
        setMessage("deliveryOff");
      }
      // The checkout is a page of its own, so the system back gesture returns to the menu.
      void navigate({ to: "/r/$slug/checkout", params: { slug } });
    } catch (e) {
      if (work.active())
        setMessage(
          e instanceof CartError
            ? e.issue
            : e instanceof ApiError
              ? onlineOrderError(e.code)
              : "offline",
        );
    } finally {
      work.finish();
    }
  }

  function back() {
    if (current.current.pending) return;
    // Closing during checkout preparation must not let a late response restore the review.
    if (ops.has("checkout")) cancel();
    setReview(null);
  }

  // Asks the restaurant whether a typed code works today before showing its discount; the order then
  // sends that percentage, which the server checks again.
  async function applyCoupon(text: string) {
    if (current.current.pending || !isLive()) return;
    const code = normalizeCouponCode(text);
    if (code === null) {
      setMessage("couponInvalid");
      return;
    }
    const work = start("checkout");
    if (!work) return;
    try {
      const coupon = await readCoupon(slug, code, work.signal);
      if (work.active()) setForm((value) => ({ ...value, coupon }));
    } catch (e) {
      if (work.active()) setMessage(e instanceof ApiError ? onlineOrderError(e.code) : "offline");
    } finally {
      work.finish();
    }
  }

  // Asks the server for the fee of the address as typed, only when the customer taps to calculate it,
  // so no address leaves for the map service unasked. It sends the trimmed text the order will send,
  // which the server binds the quote to, and the answer belongs to that text only: any change makes
  // it stale (currentQuote). A failed request counts as no automatic quote, so the price list shows
  // and the customer can ask again.
  async function lookupFee() {
    if (current.current.pending || !isLive() || !live.current.restaurant.deliveryAutoQuote) return;
    if (form.fulfillment !== "DELIVERY") return;
    const address = form.address.trim();
    if (!address || address.length > MAX_ADDRESS_LENGTH) return;
    const work = start("checkout");
    if (!work) return;
    const answer = (quote: Awaited<ReturnType<typeof readDeliveryQuote>>) => {
      setForm((value) =>
        value.address.trim() === address ? { ...value, quote: { ...quote, address } } : value,
      );
      setSettling(true);
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(() => setSettling(false), 1000);
    };
    try {
      const quote = await readDeliveryQuote(slug, address, work.signal);
      if (work.active()) answer(quote);
    } catch {
      if (work.active())
        answer({
          result: "UNKNOWN",
          town: null,
          distanceMeters: null,
          feeCents: null,
          quote: null,
        });
    } finally {
      work.finish();
    }
  }

  async function send(retry: boolean, turnstileToken: string | null) {
    if (blocked || !isLive()) return;
    if (!retry && (checkoutBlocked || minOrderShortfall > 0)) return;
    if (!retry && pickupTimeIssue(form, live.current.pickupTimes, refusedPickupTime)) return;
    if (!retry && (payment === null || payment === "choose")) return;
    // A delivery is placed only once its fee is known for this address, and never out of range.
    if (!retry && form.fulfillment === "DELIVERY" && (fee === "lookup" || fee === "OUT_OF_RANGE"))
      return;
    if ((!retry && (!review || current.current.pending)) || (retry && !current.current.pending))
      return;
    const work = start("order");
    if (!work) return;
    let sending = false;
    try {
      let pending = current.current.pending;
      if (retry && pending) {
        // A saved result is recoverable even while the verification provider is unavailable.
        try {
          const result = await readSubmission(slug, pending.clientRequestId, work.signal);
          if (work.active()) success(result);
          return;
        } catch (error) {
          if (!(
            error instanceof ApiError &&
            error.status === 404 &&
            error.code === "ONLINE_REQUEST_NOT_FOUND"
          ))
            throw error;
          if (!work.active()) return;
        }
      }
      if (live.current.turnstile && !turnstileToken) {
        setMessage("verificationRequired");
        return;
      }
      if (!retry) {
        if (!requestId) return;
        pending = createOnlineIntent(
          review!,
          form,
          requestId,
          { method: payment as "OFFLINE" | "ONLINE", language },
          amounts.deliveryFeeCents ?? undefined,
        );
        if (!remember({ ...review!, pending }, true)) return;
      }
      // A manual replay also needs durable storage; never silently rebuild a lost intent.
      if (retry && !remember(current.current, true)) return;
      sending = true;
      const result = await submitOnlineRequest(slug, pending!, work.signal, turnstileToken);
      if (work.active()) success(result);
    } catch (e) {
      if (!work.active()) return;
      const disposition = submissionFailure(
        e instanceof ApiError ? e.status : null,
        e instanceof ApiError ? e.code : null,
        retry,
      );
      // An understood rejection frees the cart for changes (see submissionFailure); anything else keeps it.
      if (sending && disposition === "editable") {
        if (e instanceof ApiError && e.code === "ONLINE_PICKUP_SLOT_CHANGED") {
          setRefusedPickupTime(current.current.pending?.requestedPickupAt);
          setRequestId(randomUuid());
        } else setReview(null);
        remember({ ...current.current, pending: null });
      }
      if (e instanceof ApiError && e.code === "ONLINE_BROWSER_PENDING") {
        const existing = existingSubmission(e.body.existingSubmission);
        // A background context read started before the conflict must not overwrite this result.
        await client.cancelQueries({ queryKey: contextOptions.queryKey });
        if (!work.active()) return;
        if (existing) {
          client.setQueryData(contextOptions.queryKey, {
            pending: existing,
            awaitingPayment: context.data?.awaitingPayment ?? null,
          });
        } else {
          void client.invalidateQueries({ queryKey: contextOptions.queryKey });
        }
      }
      // A lost or failed response leaves the intent pending, and its own notice already explains that
      // and offers the GET check, the retry and the phone. An understood rejection still says why.
      const lost = sending && !(e instanceof ApiError && e.status < 500);
      setMessage(
        lost
          ? null
          : e instanceof CartError
            ? e.issue
            : e instanceof ApiError
              ? onlineOrderError(e.code)
              : "offline",
      );
      // The menu carries the prices, the delivery switch and the minimum the server compared with.
      if (
        e instanceof ApiError &&
        [
          "MENU_CHANGED",
          "ONLINE_PICKUP_SLOT_CHANGED",
          "DELIVERY_NOT_OFFERED",
          "DELIVERY_MIN_ORDER",
          "DELIVERY_QUOTE_INVALID",
          "DELIVERY_FEE_CHANGED",
          "PAYMENT_METHOD_NOT_ALLOWED",
        ].includes(e.code)
      )
        void client.invalidateQueries({ queryKey: onlineMenuKey(slug) });
      // The quote expired or no longer matches: drop it, so checkout asks for a fresh one.
      if (e instanceof ApiError && e.code === "DELIVERY_QUOTE_INVALID")
        setForm((value) => ({ ...value, quote: null }));
      // The code no longer works: drop it, so the next checkout shows the full total.
      if (e instanceof ApiError && e.code === "COUPON_INVALID")
        setForm((value) => ({ ...value, coupon: null }));
    } finally {
      work.finish();
    }
  }

  return {
    verificationRequestId: cart.pending?.clientRequestId ?? requestId,
    waitingOrder: context.data?.pending ?? null,
    // The cart's own submission waiting for its payment; otherUnpaid is one from elsewhere.
    unpaid: cart.pending ? unpaid : null,
    otherUnpaid: cart.pending ? null : otherUnpaid,
    paymentOptions: payOptions,
    payment,
    pay,
    release,
    contextFailed: context.isError,
    contextChecking: !context.data && !context.isError,
    contextRefreshing: context.isFetching,
    live: active,
    contextReady,
    checkoutBlocked,
    settling,
    minOrderCents,
    minOrderShortfall,
    freeDeliveryShortfall:
      tier && !cart.pending ? freeDeliveryShortfall(tier, amounts.totalCents) : 0,
    feeStatus: fee,
    quote: currentQuote(form),
    lookupFee,
    refreshContext: () => void context.refetch(),
    cart,
    amounts,
    busy,
    message,
    review,
    blocked,
    form,
    pickupIssue: pickupTimeIssue(form, data.pickupTimes, refusedPickupTime),
    pickupCalendar: omitRefusedPickupTime(data.pickupCalendar, refusedPickupTime),
    setForm,
    choosePayment: (value: CheckoutForm["payment"]) =>
      setForm((current) => ({ ...current, payment: value })),
    editPickup: ({
      date,
      time,
      fulfillment,
    }: {
      date?: string;
      time?: string;
      fulfillment?: CheckoutForm["fulfillment"];
    }) => {
      setForm((current) => ({
        ...current,
        pickupDate: date,
        pickupTime: time,
        fulfillment: fulfillment ?? current.fulfillment,
      }));
      if (time && time !== refusedPickupTime) setRefusedPickupTime(undefined);
      setMessage((current) => (current === "pickupSlotChanged" ? null : current));
    },
    // A dish with option groups comes from its dish sheet with the customer's choice.
    add: (item: MenuItem, optionIds: string[] = [], quantity = 1) =>
      edit((c) => addItem(c, item, live.current.menu.optionGroups, optionIds, quantity)),
    line: (index: number, patch: Partial<Pick<CartLine, "quantity" | "remark">>) =>
      edit((c) => editLine(c, index, patch)),
    checkout,
    applyCoupon,
    removeCoupon: () => {
      if (!current.current.pending) setForm((value) => ({ ...value, coupon: null }));
    },
    confirm: (token: string | null) => send(false, token),
    retry: (token: string | null) => send(true, token),
    recover,
    back,
  };
}
