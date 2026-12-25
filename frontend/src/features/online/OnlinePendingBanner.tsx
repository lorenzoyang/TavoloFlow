import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useMatchRoute } from "@tanstack/react-router";
import { BellRing } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import type { CurrentAccount } from "@/features/accounts/api";
import { onlineRing, onlineRingTwice } from "@/lib/alert-sound";
import { syncIsFresh } from "@/lib/live-view";
import { useAlertSound } from "@/lib/useAlertSound";
import { useLiveView } from "@/lib/useLiveView";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { onlinePendingQuery } from "./api";
import { onlineOrdersMessages } from "./messages";
import { pendingBanner } from "./state";

// Repeats the ring at this interval while someone is waiting.
const RING_EVERY = 3_000;

// The wide detail column sticks below this banner, including any wrapped text or sound prompt.
function measureBanner(banner: HTMLDivElement | null) {
  const main = banner?.closest("main");
  if (!banner || !main) return;
  const update = () => main.style.setProperty("--staff-banner-height", `${banner.offsetHeight}px`);
  update();
  const observer = new ResizeObserver(update);
  observer.observe(banner, { box: "border-box" });
  return () => {
    observer.disconnect();
    main.style.removeProperty("--staff-banner-height");
  };
}

// One line above every staff page while online requests wait, ringing until someone accepts or rejects
// them, twice over while one of them is paid. It has no mute and no device switch, and the kitchen's
// sound switch does not touch it; only a visible, online page polls and rings. It stays mounted at
// zero, so the first tap anywhere already unlocks the browser's audio before an order arrives.
export function OnlinePendingBanner({ account }: { account: CurrentAccount }) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  const view = useLiveView();
  const pending = useQuery({
    ...onlinePendingQuery(account),
    enabled: view.active,
    refetchInterval: view.active ? 10_000 : false,
    refetchIntervalInBackground: false,
  });
  const banner = pendingBanner(pending.data?.items ?? []);
  const count = banner?.count ?? 0;
  const fresh = syncIsFresh(
    pending.data?.receivedAt ?? 0,
    view.now,
    view.resumeAfter,
    view.active,
    pending.isError,
  );
  const ringing = fresh && count > 0;
  const { play, soundBlocked, soundUnsupported } = useAlertSound(
    null,
    banner?.paid ? onlineRingTwice : onlineRing,
  );
  useEffect(() => {
    if (!ringing) return;
    play();
    const timer = window.setInterval(play, RING_EVERY);
    return () => window.clearInterval(timer);
  }, [ringing, play]);

  // On the online orders page itself the list is right below, so the banner only rings and asks for
  // the tap that unlocks sound.
  const onOrdersPage = !!useMatchRoute()({ to: "/staff/online" });
  if (!banner) return null;
  return (
    <div
      ref={measureBanner}
      role="status"
      className="sticky top-0 z-30 -mx-4 -mt-[max(1.25rem,env(safe-area-inset-top))] mb-4 bg-warning px-4 pt-safe text-warning-foreground shadow-xs sm:-mx-6 sm:px-6 md:-mt-8 lg:-mx-8 lg:px-8"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-3 py-1.5">
        <BellRing className="size-5 shrink-0" aria-hidden />
        {/* Wraps rather than truncating, so the count and what it means always show. */}
        <p className="min-w-0 flex-1 font-semibold">
          {banner.full ? m.bannerFull(count) : m.banner(count)}
        </p>
        {/* A pill of its own: green text on the saffron bar would lack contrast. */}
        {banner.paid > 0 && (
          <span className="shrink-0 rounded-full bg-success px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap text-success-foreground">
            {m.bannerPaid(banner.paid)}
          </span>
        )}
        {!onOrdersPage && (
          <Link to="/staff/online" className={buttonVariants({ variant: "outline" })}>
            {m.view}
          </Link>
        )}
      </div>
      {/* Hidden while the page itself asks for the same tap (kitchen and pass, QueueDeviceNotices):
          one tap unlocks both. With that page's own sound off it asks nothing, so this line stays. */}
      {(soundBlocked || soundUnsupported) && (
        <p className="mx-auto max-w-6xl pb-2 text-sm [:root:has([data-sound-prompt])_&]:hidden">
          {soundUnsupported ? m.soundUnsupported : m.tapForSound}
        </p>
      )}
    </div>
  );
}
