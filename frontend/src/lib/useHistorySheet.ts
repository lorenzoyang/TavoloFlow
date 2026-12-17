import { useEffect, useRef, useState } from "react";
import { useLocation, useRouter } from "@tanstack/react-router";

export type HistorySheet = "cart" | "dish" | "categories" | "staff-order-options";

declare module "@tanstack/react-router" {
  interface HistoryState {
    // An open bottom sheet (useHistorySheet).
    sheet?: HistorySheet;
  }
}

// Treat a bottom sheet (the cart, a dish) as a step in the browser history. Opening
// it adds an entry that only marks the sheet in its state, with the same URL, so the back gesture
// (Android's back button, an iPhone's edge swipe, an in-app browser's back arrow) closes the sheet
// instead of leaving the page, where a closed tab would lose the cart. Closing it from the page goes
// back over that entry. The router scrolls every history step to the top, so closing restores the
// scroll position the page had when the sheet opened.
//
// Closing from the page reports the sheet closed at once, before the browser's asynchronous popstate
// lands: a drawer still open one frame after a swipe takes the close as refused and springs back.
// hideThen(after) also runs `after` once that step has landed and the scroll is restored, while the
// sheet is still closing, so the page can change under it instead of after it has gone.
export function useHistorySheet(
  name: HistorySheet,
  restoreOnMount = true,
  scrollElement?: () => HTMLElement | null,
) {
  const router = useRouter();
  const state = useLocation({ select: (location) => location.state });
  const marked = state.sheet === name;
  const key = state.__TSR_key ?? state.key;
  const [discardedKey] = useState(() => (marked && !restoreOnMount ? key : null));
  const discarded = marked && key === discardedKey;
  // The entry being left by hide(). Another entry forgets it, so stepping forward onto this one again
  // shows the sheet.
  const [closing, setClosing] = useState<{ key: typeof key } | null>(null);
  if (closing !== null && closing.key !== key) setClosing(null);
  const open = marked && !discarded && closing === null;
  const scroll = useRef<{ element: HTMLElement | null; top: number }>(undefined);
  const afterHide = useRef<() => void>(undefined);
  // One history step at a time: a second tap before the first lands would add or remove another entry.
  const moving = useRef(false);
  useEffect(() => {
    moving.current = false;
  }, [marked]);
  useEffect(() => {
    if (!discarded) return;
    // A reload can keep the history entry after its content has been cleared. Skip that step.
    const timer = window.setTimeout(() => {
      const current = router.history.location.state;
      if ((current.__TSR_key ?? current.key) !== key || current.sheet !== name) return;
      if (router.history.canGoBack()) {
        router.history.back();
      } else {
        void router.navigate({
          to: ".",
          search: true,
          params: true,
          state: (state) => ({ ...state, sheet: undefined }),
          replace: true,
          resetScroll: false,
        });
      }
    });
    return () => window.clearTimeout(timer);
  }, [discarded, key, name, router]);
  useEffect(
    () =>
      router.subscribe("onRendered", ({ fromLocation, toLocation }) => {
        if (
          fromLocation?.state.sheet !== name ||
          toLocation.state.sheet === name ||
          fromLocation.pathname !== toLocation.pathname
        )
          return;
        if (scroll.current !== undefined) {
          const { element, top } = scroll.current;
          if (element) element.scrollTop = top;
          else window.scrollTo(0, top);
        }
        const after = afterHide.current;
        afterHide.current = undefined;
        after?.();
      }),
    [router, name],
  );
  function show() {
    if (marked || moving.current) return;
    moving.current = true;
    afterHide.current = undefined;
    const element = scrollElement?.() ?? null;
    scroll.current = { element, top: element?.scrollTop ?? window.scrollY };
    void router.navigate({
      to: ".",
      search: true,
      params: true,
      state: (state) => ({ ...state, sheet: name }),
      resetScroll: false,
    });
  }
  function hideThen(after?: () => void) {
    if (!open || moving.current) return false;
    moving.current = true;
    afterHide.current = after;
    setClosing({ key });
    router.history.back();
    return true;
  }
  // Takes no argument, so it can be passed straight to onClick.
  const hide = () => void hideThen();
  return { open, show, hide, hideThen };
}
