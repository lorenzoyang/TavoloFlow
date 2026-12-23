import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { Holiday } from "@/lib/holidays";
import { isDarkBanner, type RestaurantTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { CRACKER_HEIGHT, crackers, FALLS, playFall } from "./fall";
import "./holidays.css";

// christmas-light.svg, christmas-dark.svg and so on, 840×52 and repeated sideways. Their ground has the
// page's background colour, so the menu seems to rise into the banner. Downloaded only when shown.
const drawings = import.meta.glob<string>("./scenes/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

// Each bat's distance from the banner's top, delay in seconds and size.
const BATS = [
  [64, 0, 1.1],
  [104, 0.35, 0.8],
  [72, 0.8, 1.3],
  [112, 1.1, 0.7],
  [62, 1.5, 0.9],
  [96, 1.9, 1.15],
];
const LAYER = "pointer-events-none absolute inset-x-0 bottom-0 -z-1 forced-colors:hidden";

// Set once the first frame is drawn. The fall greets a guest who opens the menu: coming back from
// checkout or an order, or a new read of the menu, never plays it again.
let played = false;

// A holiday's still scene along the banner's bottom edge and, once per page load, its fall. It must be
// inside .restaurant-banner, whose own stacking context keeps the layers behind the banner's text.
// Decoration only: it takes no taps and screen readers skip it.
export function HolidayDecoration({
  holiday,
  theme,
}: {
  holiday: Holiday;
  theme: RestaurantTheme;
}) {
  const tone = isDarkBanner(theme) ? "dark" : "light";
  const [playing, setPlaying] = useState(
    () => !played && !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const page = useRef<HTMLCanvasElement>(null);
  const banner = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!playing || !page.current || !banner.current) return;
    return playFall({
      holiday,
      tone,
      page: page.current,
      banner: banner.current,
      started: () => {
        played = true;
      },
      done: () => setPlaying(false),
    });
  }, [playing, holiday, tone]);

  const drawing = (name: string) => drawings[`./scenes/${name}-${tone}.svg`];
  const scene = drawing(holiday.toLowerCase().replaceAll("_", "-"));
  return (
    <>
      {playing && (
        <>
          {/* Outside the page's elements, so it stays behind all of them; as tall as the screen without
              the browser's bars, which may slide away during the fall. */}
          {createPortal(
            <canvas
              ref={page}
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 top-0 -z-1 h-lvh w-full forced-colors:hidden"
            />,
            document.body,
          )}
          <canvas ref={banner} aria-hidden="true" className={cn(LAYER, "size-full")} />
        </>
      )}
      {/* Half a pixel lower, so no line of the banner shows under the ground on dense screens. */}
      <div
        aria-hidden="true"
        className={cn(LAYER, "-bottom-[0.5px] h-13 bg-bottom-left bg-repeat-x")}
        style={{ backgroundImage: `url("${scene}")`, backgroundSize: "840px 52px" }}
      />
      <div aria-hidden="true" className={cn(LAYER, "@container top-0 overflow-hidden")}>
        {holiday === "EASTER" && (
          <span className="holiday-hare" data-playing={playing || undefined}>
            <img src={drawing("hare")} alt="" width={40} height={40} />
          </span>
        )}
        {playing && holiday === "LUNAR_NEW_YEAR" && (
          <Sparks colour={FALLS.LUNAR_NEW_YEAR[tone][1]} />
        )}
        {playing &&
          holiday === "HALLOWEEN" &&
          BATS.map(([top, delay, size]) => (
            <span
              key={top}
              className="holiday-bat"
              style={{ top, animationDelay: `${delay}s`, "--size": size } as CSSProperties}
            >
              <img src={drawing("bat")} alt="" width={28} height={12} />
            </span>
          ))}
      </div>
    </>
  );
}

// Nine sparks up and down each string of firecrackers, one after the other.
function Sparks({ colour }: { colour: string }) {
  const [sparks] = useState(() =>
    crackers(window.innerWidth).flatMap((x) =>
      Array.from({ length: 9 }, (_, index) => ({
        left: x + (Math.random() - 0.5) * 34,
        bottom: CRACKER_HEIGHT - 34 + Math.random() * 36,
        animationDelay: `${0.2 + index * 0.3 + Math.random() * 0.24}s`,
        "--size": 0.7 + Math.random() * 0.8,
      })),
    ),
  );
  return sparks.map((style, index) => (
    <span key={index} className="holiday-spark" style={{ ...style, color: colour }} />
  ));
}
