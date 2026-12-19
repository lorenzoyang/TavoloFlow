import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatchRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { RefreshCw, X } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerClose, DrawerContent } from "@/components/ui/drawer";
import { formatNearTime, formatWeekdayTime } from "@/lib/format";
import type { Language } from "@/lib/language";
import { useDocumentTheme } from "@/lib/useDocumentTheme";
import { useHistorySheet } from "@/lib/useHistorySheet";
import { useMediaQuery, WIDE_SCREEN } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import { orderMessages } from "@/features/orders/messages";
import { GuestFallback } from "@/features/public-menu/GuestFallback";
import { messages as menuMessages } from "@/features/public-menu/messages";
import { CartBar, MenuList, MenuSkeleton } from "@/features/public-menu/PublicMenuViews";
import { useRestaurantLanguage } from "@/features/public-menu/useGuestLanguage";
import { onlineMenuQuery, type OnlineMenu } from "./api";
import { OnlineCheckoutContext } from "./checkout-context";
import { onlineOrderMessages } from "./messages";
import {
  ActiveOrder,
  OnlineCartPanel,
  OnlineHeader,
  OrderingContextNotice,
  RecentReservations,
  UnpaidNotice,
} from "./OnlineViews";
import { useOnlineCart } from "./useOnlineCart";

// Why customers cannot order right now, or null while they can.
function closedNotice(data: OnlineMenu, language: Language): string | null {
  const m = onlineOrderMessages[language];
  switch (data.status) {
    case "OPEN":
    case "SCHEDULED_ONLY":
      return null;
    case "BUSY":
      return m.busy;
    case "PAUSED":
      return m.paused;
    case "CLOSED_HOURS":
      return data.nextOpensAt
        ? m.closedHours(formatWeekdayTime(data.nextOpensAt, language))
        : m.closedNoHours;
    case "NOT_OFFERED":
      return m.notOffered;
    case "SUSPENDED":
      return m.suspended;
  }
}

function MenuContent({
  slug,
  data,
  error,
  refreshing,
  refresh,
}: {
  slug: string;
  data: OnlineMenu;
  error: boolean;
  refreshing: boolean;
  refresh: () => void;
}) {
  const [language, selectLanguage] = useRestaurantLanguage(
    data.restaurant.id,
    data.restaurant.defaultLanguage,
  );
  useDocumentTheme(data.restaurant.theme);
  const cart = useOnlineCart(slug, data, language);
  const wide = useMediaQuery(WIDE_SCREEN);
  const router = useRouter();
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();
  const [categoryId, setCategoryId] = useState("");
  // The phone cart is a history step, so the back gesture closes it instead of leaving the menu.
  const cartSheet = useHistorySheet("cart");
  const m = onlineOrderMessages[language];
  const mm = menuMessages[language];
  const closed = closedNotice(data, language);
  const phone = data.restaurant.publicPhone;

  // The checkout is a child page (/r/{slug}/checkout): the menu stays mounted but hidden, so its
  // images, scroll position and this cart model survive, and the system back gesture returns here.
  // Opened from the phone cart, the entry before it is the open cart, so going back shows it again.
  const inCheckout = !!matchRoute({ to: "/r/$slug/checkout", params: { slug } });
  const checkoutPath = router.buildLocation({ to: "/r/$slug/checkout", params: { slug } }).pathname;
  const menuScroll = useRef(0);
  const wasCheckout = useRef(false);
  const reviewed = useRef(false);
  const leaving = useRef(false);
  const fromCart = useRef(false);
  function startCheckout() {
    menuScroll.current = window.scrollY;
    fromCart.current = cartSheet.open;
    void cart.checkout();
  }
  // Checkout is only ever entered from the menu, so going back returns there: to the open cart when it
  // came from it, or one step further for the menu alone.
  function backToMenu(steps = 1) {
    if (leaving.current) return;
    leaving.current = true;
    router.history.go(-steps);
  }
  function leave(openCart: boolean) {
    backToMenu(!openCart && fromCart.current ? 2 : 1);
  }
  useLayoutEffect(() => {
    if (inCheckout && cart.review) reviewed.current = true;
    if (inCheckout === wasCheckout.current) return;
    wasCheckout.current = inCheckout;
    if (inCheckout) return;
    // Back on the menu by any way out: the form stays, the review of the lines does not.
    reviewed.current = false;
    leaving.current = false;
    cart.back();
  });
  // The router scrolls every navigation to the top; coming back from the checkout returns to where
  // the customer left the menu instead.
  useEffect(
    () =>
      router.subscribe("onRendered", ({ fromLocation, toLocation }) => {
        if (fromLocation?.pathname === checkoutPath && toLocation.pathname !== checkoutPath)
          window.scrollTo(0, menuScroll.current);
      }),
    [router, checkoutPath],
  );
  // The checkout exists only for a reviewed cart. A reload or a saved link goes to the menu instead;
  // a refusal that frees the cart (the review is dropped) returns to it, where its notice shows. A
  // placed order empties the cart while its status page opens, so nothing happens then.
  useEffect(() => {
    if (!inCheckout || cart.review || cart.busy) return;
    if (!reviewed.current) void navigate({ to: "/r/$slug", params: { slug }, replace: true });
    else if (cart.cart.lines.length) backToMenu();
  });
  const cartPanel = (
    <OnlineCartPanel
      cart={cart}
      data={data}
      language={language}
      checkout={startCheckout}
      closedNotice={closed}
      headerAction={
        wide ? undefined : (
          <DrawerClose
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={orderMessages[language].close}
                className="-mt-2 -mr-2"
              />
            }
          >
            <X />
          </DrawerClose>
        )
      }
    />
  );
  return (
    <OnlineCheckoutContext.Provider value={{ cart, data, slug, language, selectLanguage, leave }}>
      {inCheckout && <Outlet />}
      <div lang={language} hidden={inCheckout} className="min-h-dvh">
        <OnlineHeader
          name={data.restaurant.name}
          phone={phone}
          delivery={data.restaurant.deliveryEnabled}
          language={language}
          selectLanguage={selectLanguage}
          action={
            <Button
              variant="outline"
              size="icon"
              aria-label={m.retry}
              disabled={refreshing}
              onClick={refresh}
            >
              <RefreshCw className={cn(refreshing && "animate-spin")} />
            </Button>
          }
        />
        <div className="mx-auto max-w-6xl px-4 pb-36 lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-8 lg:pb-12">
          <main className="min-w-0 space-y-5 pt-5">
            <OrderingContextNotice model={cart} language={language} />
            {/* Back from Stripe without paying: the next step, also while the phone cart is closed.
                Wide screens show it in the cart column beside. */}
            {!wide && cart.unpaid && <UnpaidNotice model={cart} language={language} />}
            {!cart.waitingOrder && (
              <ActiveOrder restaurantId={data.restaurant.id} language={language} />
            )}
            <RecentReservations
              key={data.restaurant.id}
              restaurantId={data.restaurant.id}
              language={language}
              waitingToken={cart.waitingOrder?.statusToken}
            />
            {closed ? (
              // Text only: the header keeps the restaurant's phone right above it.
              <Notice tone="warning">{closed}</Notice>
            ) : data.status === "SCHEDULED_ONLY" && data.nextOpensAt && data.confirmBy ? (
              <Notice>
                {m.scheduledOnly(
                  formatNearTime(data.nextOpensAt, language),
                  formatNearTime(data.confirmBy, language),
                )}
              </Notice>
            ) : (
              <p className="text-sm leading-6 text-muted-foreground">{m.open}</p>
            )}
            {error && (
              <Notice
                tone="error"
                action={
                  <Button variant="outline" disabled={refreshing} onClick={refresh}>
                    <RefreshCw />
                    {m.retry}
                  </Button>
                }
              >
                {m.stale}
              </Notice>
            )}
            <MenuList
              data={data}
              language={language}
              cart={cart}
              categoryId={categoryId}
              selectCategory={setCategoryId}
            />
            <footer className="space-y-1 border-t pt-5 text-xs leading-6 text-muted-foreground">
              <p>{mm.allergyHint}</p>
              <p>
                <Link to="/r/$slug/privacy" params={{ slug }} className="underline">
                  {m.privacy}
                </Link>
              </p>
            </footer>
          </main>
          {wide && !inCheckout && (
            // The panel scrolls its own body between a fixed head and footer, and pads itself.
            <aside className="sticky top-6 mt-5 flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
              {cartPanel}
            </aside>
          )}
        </div>
        {!wide && (
          <>
            {cart.cart.lines.length > 0 && (
              <CartBar
                cart={cart}
                amountCents={cart.amounts.payableCents}
                language={language}
                open={cartSheet.show}
                note={closed ? m.cartBarClosed : undefined}
                // Back from Stripe without paying: the order waits for its payment, not a lookup.
                label={cart.unpaid ? m.cartBarUnpaid : undefined}
              />
            )}
            <Drawer
              open={cartSheet.open}
              onOpenChange={(open) => {
                if (open) return;
                cart.back();
                cartSheet.hide();
              }}
              showSwipeHandle
            >
              <DrawerContent aria-labelledby="cart-title" className="max-h-[90dvh]">
                {cartPanel}
              </DrawerContent>
            </Drawer>
          </>
        )}
      </div>
    </OnlineCheckoutContext.Provider>
  );
}

// The restaurant's own online link. Anonymous: no store or guest identity is involved.
export function OnlineMenuPage({ slug }: { slug: string }) {
  const query = useQuery(onlineMenuQuery(slug));
  if (query.data)
    return (
      <MenuContent
        key={query.data.restaurant.id}
        slug={slug}
        data={query.data}
        error={query.isError || query.fetchStatus === "paused"}
        refreshing={query.isFetching}
        refresh={() => void query.refetch()}
      />
    );
  const failed = query.isError || query.fetchStatus === "paused";
  if (query.data === undefined && !failed) return <MenuSkeleton />;
  return (
    <GuestFallback title={(language) => onlineOrderMessages[language].title}>
      {(language) => {
        const m = onlineOrderMessages[language];
        return (
          <>
            <Notice tone="error">{query.data === null ? m.invalidLink : m.error}</Notice>
            <Button
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw />
              {m.retry}
            </Button>
          </>
        );
      }}
    </GuestFallback>
  );
}
