import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { Check, List, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { orderMessages } from "@/features/orders/messages";
import type { Language } from "@/lib/language";
import { useHistorySheet } from "@/lib/useHistorySheet";
import { cn } from "@/lib/utils";
import { centeredScroll } from "./category-spy";
import { messages } from "./messages";

export type MenuCategory = { id: string; label: string; lang: Language };

function selectedChip(viewport: HTMLElement | null) {
  return viewport?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
}

// The selected category sits in the middle, so the ones before and after it show too. A change of
// category glides there over a short way (never with reduced motion), so the row moves along instead of
// jumping at every heading; the first paint, a resize and a far pick put it there at once.
function centerSelected(rail: HTMLElement, mayGlide: boolean) {
  const chip = selectedChip(rail)?.getBoundingClientRect();
  if (!chip) return;
  const bounds = rail.getBoundingClientRect();
  const current = Math.max(0, rail.scrollLeft);
  const { left, glide } = centeredScroll(
    current,
    chip.left + chip.width / 2 - (bounds.left + bounds.width / 2),
    rail.clientWidth,
    rail.scrollWidth - rail.clientWidth,
  );
  if (Math.abs(left - current) < 1) return;
  const smooth =
    mayGlide && glide && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  rail.scrollTo({ left, behavior: smooth ? "smooth" : "instant" });
}

// Runs `run` once the page can scroll again. A modal sheet locks the page by hiding its overflow (Base
// UI recognises a lock the same way) and lifts it a moment after it starts closing, and WebKit undoes
// a page scroll made meanwhile. Gives up after about half a second.
function whenPageScrolls(run: () => void) {
  const locked = () =>
    [document.documentElement, document.body].some((element) =>
      /hidden|clip/.test(getComputedStyle(element).overflowY),
    );
  let frames = 30;
  const check = () => {
    if (!locked()) run();
    else if (--frames > 0) requestAnimationFrame(check);
  };
  check();
}

// The categories as one row that stays on top of the menu: each jumps to its heading, and the one being
// read is marked. A long row swipes sideways and also offers all of them in a sheet.
export function MenuCategoryNav({
  barRef,
  language,
  items,
  value,
  select,
}: {
  barRef: Ref<HTMLDivElement>;
  language: Language;
  items: MenuCategory[];
  value: string | undefined;
  select: (id: string, focusHeading?: boolean) => void;
}) {
  const m = messages[language];
  const toolbar = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pendingSelection = useRef<string | null>(null);
  const [overflows, setOverflows] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const hasItems = items.length > 0;
  const sheet = useHistorySheet("categories", hasItems);

  useLayoutEffect(() => {
    const bar = toolbar.current;
    const rail = viewport.current;
    const row = content.current;
    if (!bar || !rail || !row) return;

    const measureScrollEdge = () => {
      setCanScrollRight(rail.scrollWidth - rail.clientWidth - Math.max(0, rail.scrollLeft) > 1);
    };
    const measure = () => {
      const available = bar.getBoundingClientRect().width;
      if (!available) return;
      // Compare with the whole toolbar, so showing the trigger cannot keep itself visible.
      setOverflows(row.getBoundingClientRect().width > available);
      centerSelected(rail, false);
      measureScrollEdge();
    };

    measure();
    rail.addEventListener("scroll", measureScrollEdge, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(rail);
    observer.observe(row);
    return () => {
      rail.removeEventListener("scroll", measureScrollEdge);
      observer.disconnect();
    };
  }, [items]);

  // Runs after the measurement above, which has already centred the first category on the first
  // paint. Kept apart from it, so the observer's first report after a change cannot cut a glide short.
  useLayoutEffect(() => {
    if (viewport.current) centerSelected(viewport.current, true);
  }, [value]);

  const { open, show, hide, hideThen } = sheet;
  useLayoutEffect(() => {
    if (hasItems) return;
    pendingSelection.current = null;
    if (open) hide();
  }, [hasItems, open, hide]);

  if (!hasItems) return null;
  return (
    <div
      ref={barRef}
      className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 backdrop-blur-md"
    >
      <Drawer
        open={open}
        onOpenChange={(nextOpen) => (nextOpen ? show() : hide())}
        showSwipeHandle
        onOpenChangeComplete={(nextOpen) => {
          if (nextOpen || pendingSelection.current === null) return;
          // The menu already shows the category (unless the history step or the page's scroll never
          // came back); picking it again once the portal has released focus moves focus to its
          // heading.
          requestAnimationFrame(() => {
            const id = pendingSelection.current;
            pendingSelection.current = null;
            if (id !== null) select(id, true);
          });
        }}
      >
        <div ref={toolbar} className="flex min-w-0 items-center gap-2">
          {/* Scrolls only sideways: a row that could also move up and down follows the slant of a
              swipe on iOS, dragging the categories inside the bar. */}
          <nav
            ref={viewport}
            aria-label={m.categories}
            className={cn(
              "min-w-0 flex-1 overflow-x-auto overflow-y-hidden scrollbar-none [&::-webkit-scrollbar]:hidden",
              canScrollRight &&
                "mask-[linear-gradient(to_right,black_calc(100%-20px),transparent)] has-focus-visible:mask-none",
            )}
          >
            <div ref={content} className="flex w-max gap-0.5">
              {items.map((item) => {
                const selected = item.id === value;
                return (
                  <Button
                    key={item.id}
                    variant={selected ? "default" : "ghost"}
                    aria-current={selected ? "true" : undefined}
                    lang={item.lang}
                    // Only the colour marks the selected category: a bolder label would widen it
                    // and push the others along. Unlike other buttons, a pressed category does not
                    // sink, which would make the row taller than the bar and let it move up and down.
                    className={cn(
                      "rounded-full px-3.5 text-base transition-colors duration-200 focus-visible:ring-inset active:not-aria-[haspopup]:translate-y-0",
                      !selected && "text-muted-foreground",
                    )}
                    onClick={() => select(item.id)}
                  >
                    <span className="max-w-[min(14rem,60vw)] truncate">{item.label}</span>
                  </Button>
                );
              })}
            </div>
          </nav>
          {(overflows || open) && (
            <DrawerTrigger
              aria-label={m.categories}
              render={<Button variant="ghost" size="icon" />}
            >
              <List aria-hidden="true" className="size-5" />
            </DrawerTrigger>
          )}
        </div>
        <DrawerContent
          lang={language}
          finalFocus={() => {
            if (pendingSelection.current !== null) return false;
            return overflows ? true : (selectedChip(viewport.current) ?? true);
          }}
          className="pb-safe mx-auto max-h-[80dvh] w-full max-w-lg motion-reduce:transition-none"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 pr-2 pb-1 pl-4">
            <DrawerTitle>{m.categories}</DrawerTitle>
            <DrawerClose
              render={
                <Button variant="ghost" size="icon" aria-label={orderMessages[language].close} />
              }
            >
              <X />
            </DrawerClose>
          </div>
          <ul className="min-h-0 space-y-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-2">
            {items.map((item) => {
              const selected = item.id === value;
              return (
                <li key={item.id}>
                  <Button
                    variant={selected ? "default" : "ghost"}
                    aria-current={selected ? "true" : undefined}
                    lang={item.lang}
                    className="w-full justify-between text-left text-base"
                    onClick={() => {
                      if (pendingSelection.current !== null) return;
                      const { id } = item;
                      pendingSelection.current = id;
                      // Shown once the history step has landed and the page can scroll, so the
                      // menu and the chip row change under the closing sheet rather than after it
                      // has gone.
                      const closing = hideThen(() =>
                        whenPageScrolls(() => {
                          if (pendingSelection.current === id) select(id);
                        }),
                      );
                      if (!closing) pendingSelection.current = null;
                    }}
                  >
                    <span className="min-w-0 wrap-break-word">{item.label}</span>
                    {selected && <Check aria-hidden="true" />}
                  </Button>
                </li>
              );
            })}
          </ul>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
