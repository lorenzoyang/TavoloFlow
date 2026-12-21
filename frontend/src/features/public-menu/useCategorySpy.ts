import { useEffect, useRef, useState, type RefObject } from "react";
import { categoryAt, isHeld, isPageEnd } from "./category-spy";

export const categoryHeadingId = (id: string) => `category-${id}`;

// Space between the category bar and the heading a tap brings under it.
const HEADING_GAP = 8;

// The category the customer is looking at, which follows the page as it scrolls, and the jump to
// another one. categories keeps the menu's order and must be the same array until the menu changes.
export function useCategorySpy(
  categories: readonly { id: string }[],
  bar: RefObject<HTMLElement | null>,
) {
  const [active, setActive] = useState<string>();
  const heldAt = useRef<number | null>(null);

  useEffect(() => {
    const update = () => {
      // The checkout and the table's orders hide the menu but keep it mounted.
      if (!bar.current?.offsetHeight || isHeld(heldAt.current, window.scrollY)) return;
      heldAt.current = null;
      const headings = categories.flatMap(({ id }) => {
        const heading = document.getElementById(categoryHeadingId(id));
        return heading ? [{ id, top: heading.getBoundingClientRect().top }] : [];
      });
      const line = bar.current.offsetHeight + HEADING_GAP * 3;
      const atEnd = isPageEnd(
        window.scrollY,
        window.innerHeight,
        document.documentElement.scrollHeight,
      );
      setActive(categoryAt(headings, line, atEnd));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [categories, bar]);

  function jump(id: string, focusHeading = false) {
    const heading = document.getElementById(categoryHeadingId(id));
    if (!heading || !bar.current) return;
    if (focusHeading) heading.focus({ preventScroll: true });
    const top = heading.getBoundingClientRect().top - bar.current.offsetHeight - HEADING_GAP;
    window.scrollTo({ top: window.scrollY + top, behavior: "instant" });
    heldAt.current = window.scrollY;
    setActive(id);
  }

  // A category removed meanwhile falls back to the first one until the next scroll.
  const shown = categories.find(({ id }) => id === active) ?? categories[0];
  return { active: shown?.id, jump };
}
