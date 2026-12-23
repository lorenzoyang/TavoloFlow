import type { Holiday } from "../../lib/holidays.ts";

// What falls over the customer menu when it opens: snow, firecracker paper, petals or autumn leaves.
// The same pieces are drawn on two canvases, one behind the page's text and photos and one behind the
// banner's text, so a snowflake crosses from the banner into the menu without a jump. Every position
// comes from the time alone, never from the previous frame.

// WCAG 2.2.2 asks for a pause button on motion that starts by itself and lasts longer than this.
export const FALL_SECONDS = 5;

type Shape = "dot" | "star" | "scrap" | "petal" | "leaf";
type Look = { shape: Shape; size: number; colour: number; spin: number; pace: number };
type Fall = {
  // Pieces on a phone screen; larger screens get more.
  count: number;
  // The slowest and the fastest piece, and the narrowest and the widest swing, in pixels (per second).
  speed: [number, number];
  sway: [number, number];
  // How thin a tumbling piece gets; 1 never tumbles.
  thin: number;
  look: (random: () => number) => Look;
  // Colours, picked by a piece's colour number: on the menu's near-white page, behind small grey text,
  // and on light and dark banners.
  page: string[];
  light: string[];
  dark: string[];
};

export const FALLS: Record<Holiday, Fall> = {
  CHRISTMAS: {
    count: 125,
    speed: [95, 215],
    sway: [8, 22],
    thin: 1,
    // Near flakes are large, detailed and faster; far ones are dots.
    look: (random) =>
      random() < 0.36
        ? {
            shape: "star",
            size: 0.95 + random() * 0.6,
            colour: 0,
            spin: 0.5,
            pace: 0.55 + random() * 0.45,
          }
        : { shape: "dot", size: 1.4 + random() * 1.7, colour: 0, spin: 0, pace: random() * 0.5 },
    page: ["oklch(0.77 0.075 238)"],
    light: ["oklch(0.74 0.065 238)"],
    dark: ["oklch(0.993 0.002 80)"],
  },
  LUNAR_NEW_YEAR: {
    count: 170,
    speed: [190, 330],
    sway: [10, 26],
    thin: 0.3,
    look: (random) => ({
      shape: "scrap",
      size: 0.8 + random() * 0.6,
      colour: random() < 0.3 ? 1 : 0,
      spin: 2.4,
      pace: random(),
    }),
    page: ["oklch(0.6 0.2 27)", "oklch(0.78 0.145 80)"],
    light: ["oklch(0.56 0.2 27)", "oklch(0.74 0.145 76)"],
    dark: ["oklch(0.64 0.21 28)", "oklch(0.85 0.14 86)"],
  },
  EASTER: {
    count: 44,
    speed: [85, 170],
    sway: [22, 48],
    thin: 0.3,
    look: (random) => ({
      shape: "petal",
      size: 0.8 + random() * 0.55,
      colour: random() < 0.34 ? 1 : 0,
      spin: 0.9,
      pace: random(),
    }),
    page: ["oklch(0.8 0.115 5)", "oklch(0.87 0.13 92)"],
    light: ["oklch(0.76 0.13 5)", "oklch(0.84 0.14 90)"],
    dark: ["oklch(0.8 0.115 5)", "oklch(0.87 0.13 92)"],
  },
  HALLOWEEN: {
    count: 32,
    speed: [90, 175],
    sway: [26, 56],
    thin: 0.62,
    look: (random) => ({
      shape: "leaf",
      size: 0.8 + random() * 0.5,
      colour: random() < 0.4 ? 1 : 0,
      spin: 1.1,
      pace: random(),
    }),
    page: ["oklch(0.81 0.13 66)", "oklch(0.765 0.135 48)"],
    light: ["oklch(0.69 0.18 50)", "oklch(0.58 0.15 40)"],
    dark: ["oklch(0.76 0.16 58)", "oklch(0.7 0.16 45)"],
  },
};

// Where the firecracker strings of lunar-new-year-*.svg hang across a banner, and how far above its
// bottom they burst.
export const crackers = (width: number) =>
  Array.from(
    { length: Math.max(1, Math.floor((width + 52.5) / 210)) },
    (_, index) => 157.5 + 210 * index,
  );
export const CRACKER_HEIGHT = 40;

export type Piece = Omit<Look, "pace"> & {
  x: number;
  y: number;
  speed: number;
  sway: number;
  swayRate: number;
  phase: number;
  turn: number;
  tumble: number;
  // Paper thrown out of a firecracker: when, and how fast sideways and upwards. Its y counts from the
  // banner's top, which scrolls with the page; other pieces fall over the screen.
  burst?: { delay: number; vx: number; vy: number };
};

// The pieces for a screen of this size. bannerHeight places the firecrackers.
export function scatter(
  holiday: Holiday,
  width: number,
  height: number,
  bannerHeight: number,
  random: () => number = Math.random,
): Piece[] {
  const fall = FALLS[holiday];
  const between = ([from, to]: [number, number], share: number) => from + (to - from) * share;
  const count = Math.round(fall.count * ((width * height) / (390 * 700)) ** 0.8);
  const strings = crackers(width);
  return Array.from({ length: count }, (_, index) => {
    const { pace, spin, ...look } = fall.look(random);
    const piece = {
      ...look,
      spin: random() < 0.5 ? -spin : spin,
      speed: between(fall.speed, pace),
      sway: between(fall.sway, random()),
      swayRate: 0.5 + random() * 0.7,
      phase: random() * 2 * Math.PI,
      turn: random() * 2 * Math.PI,
      tumble: 2 + random() * 3,
    };
    if (holiday === "LUNAR_NEW_YEAR")
      return {
        ...piece,
        x: strings[index % strings.length] + (random() - 0.5) * 40,
        y: bannerHeight - CRACKER_HEIGHT,
        burst: {
          delay: 0.25 + random() * 2.4,
          vx: (random() - 0.5) * 760,
          vy: -120 - random() * 330,
        },
      };
    // Some start on the screen and the rest above it, so the fall neither starts nor ends at once.
    return { ...piece, x: random() * (width + 40) - 20, y: height * (random() * 1.75 - 1) };
  });
}

// Where a piece is on the screen after some seconds, or null before its firecracker goes off.
export function place(piece: Piece, seconds: number, bannerTop: number) {
  const { burst, sway, swayRate, speed } = piece;
  if (!burst)
    return {
      x: piece.x + Math.sin(piece.phase + seconds * swayRate) * sway,
      y: piece.y + speed * seconds,
    };
  const flown = seconds - burst.delay;
  if (flown < 0) return null;
  // The throw dies down within a second, leaving the ordinary fall.
  const thrown = (1 - Math.exp(-3 * flown)) / 3;
  return {
    x: piece.x + burst.vx * thrown + Math.sin(flown * swayRate * 3) * sway,
    y: piece.y + bannerTop + speed * flown + (burst.vy - speed) * thrown,
  };
}

// Fades in quickly and out over the last second.
export const fallOpacity = (seconds: number) =>
  Math.max(0, Math.min(1, seconds / 0.4, (FALL_SECONDS - seconds) / 0.9));

const SHAPES: Record<Shape, string> = {
  dot: "M-1 0A1 1 0 1 0 1 0A1 1 0 1 0-1 0Z",
  star: "M0-5V5M-4.3-2.5 4.3 2.5M-4.3 2.5 4.3-2.5M-1.5-4 0-2.6 1.5-4M-1.5 4 0 2.6 1.5 4M2.7-3.3 2.3-1.3 4.2-.7M-2.7 3.3-2.3 1.3-4.2.7M2.7 3.3 2.3 1.3 4.2.7M-2.7-3.3-2.3-1.3-4.2-.7",
  scrap: "M-3.6-2H3.6V2H-3.6Z",
  petal: "M0 7C-5 3.4-6-2.6-2.6-6.6L0-4.6 2.6-6.6C6-2.6 5 3.4 0 7Z",
  leaf: "M0-10 2-6 4.8-7.4 4.4-3.2 8.6-4.4 7.6-1.4 10 .6 5.2 3.6 5.6 6 .7 5.2V10.6H-.7V5.2L-5.6 6-5.2 3.6-10 .6-7.6-1.4-8.6-4.4-4.4-3.2-4.8-7.4-2-6Z",
};

// Plays the fall once and returns how to stop it. started runs with the first frame, which a hidden tab
// draws only once it is looked at.
export function playFall({
  holiday,
  tone,
  page,
  banner,
  started,
  done,
}: {
  holiday: Holiday;
  tone: "light" | "dark";
  // Covers the screen behind the page, and the banner behind its text.
  page: HTMLCanvasElement;
  banner: HTMLCanvasElement;
  started: () => void;
  done: () => void;
}) {
  const fall = FALLS[holiday];
  const pieces = scatter(holiday, page.clientWidth, page.clientHeight, banner.clientHeight);
  const paths = Object.fromEntries(
    Object.entries(SHAPES).map(([shape, path]) => [shape, new Path2D(path)]),
  ) as Record<Shape, Path2D>;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  let start: number | null = null;

  // Draws the pieces between two heights of the screen; top is where the canvas starts on it.
  const paint = (
    canvas: HTMLCanvasElement,
    colours: string[],
    seconds: number,
    [top, from, to]: [number, number, number],
  ) => {
    const context = canvas.getContext("2d");
    if (!context) return;
    const width = Math.round(canvas.clientWidth * scale);
    const height = Math.round(canvas.clientHeight * scale);
    // Setting a canvas's size clears it, even to the same value.
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.globalAlpha = fallOpacity(seconds);
    context.lineCap = "round";
    const bannerTop = banner.getBoundingClientRect().top;
    for (const piece of pieces) {
      const at = place(piece, seconds, bannerTop);
      if (!at || at.y < from || at.y > to) continue;
      const flip = Math.abs(Math.cos(piece.phase + seconds * piece.tumble));
      context.setTransform(scale, 0, 0, scale, at.x * scale, (at.y - top) * scale);
      context.rotate(piece.turn + piece.spin * seconds);
      context.scale(piece.size, piece.size * (fall.thin + (1 - fall.thin) * flip));
      if (piece.shape === "star") {
        context.strokeStyle = colours[piece.colour];
        context.stroke(paths.star);
      } else {
        context.fillStyle = colours[piece.colour];
        context.fill(paths[piece.shape]);
      }
    }
  };

  const draw = (now: number) => {
    if (start === null) {
      start = now;
      started();
    }
    const seconds = (now - start) / 1000;
    if (seconds >= FALL_SECONDS) return done();
    frame = requestAnimationFrame(draw);
    const { top, bottom } = banner.getBoundingClientRect();
    // The page's canvas is behind the banner, so it skips the pieces the banner hides.
    paint(page, fall.page, seconds, [0, bottom - 24, page.clientHeight + 20]);
    if (bottom > 0) paint(banner, fall[tone], seconds, [top, top - 20, bottom + 20]);
  };
  let frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}
