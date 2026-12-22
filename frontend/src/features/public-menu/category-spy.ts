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

// Where the category row scrolls to bring the marked category to its middle (offset: how far that
// category's centre is from the row's), and whether it glides there. Only a move of at most the row's
// own width glides, so a pick far along the row never sweeps every category past the customer.
export function centeredScroll(
  scrollLeft: number,
  offset: number,
  width: number,
  maxScroll: number,
) {
  const left = Math.min(Math.max(scrollLeft + offset, 0), Math.max(maxScroll, 0));
  return { left, glide: Math.abs(left - scrollLeft) <= width };
}
