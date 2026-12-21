// Which category the menu is showing, from where its headings are on the screen.

// A heading's distance from the top of the screen, in menu order.
type Heading = { id: string; top: number };

// The last category whose heading has reached the line under the sticky category bar. At the end of
// the page it is the last one: a short category there can never bring its heading up to the line.
export function categoryAt(headings: readonly Heading[], line: number, atEnd: boolean) {
  if (atEnd) return headings.at(-1)?.id;
  return (headings.findLast((heading) => heading.top <= line) ?? headings[0])?.id;
}

// A tapped category stays selected until the page moves from where the tap left it, because the page
// may end before the category's heading can reach the line. Browsers round the position they land on.
export const isHeld = (heldAt: number | null, scrollY: number) =>
  heldAt !== null && Math.abs(scrollY - heldAt) < 3;

// The end counts only on a page that has been scrolled: a menu that fits the screen starts at its
// first category.
export const isPageEnd = (scrollY: number, viewHeight: number, pageHeight: number) =>
  scrollY > 0 && scrollY + viewHeight >= pageHeight - 2;
