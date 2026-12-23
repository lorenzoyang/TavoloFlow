import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  crackers,
  FALL_SECONDS,
  fallOpacity,
  place,
  scatter,
} from "../src/features/holidays/fall.ts";
import { formatDayRange } from "../src/lib/format.ts";
import { HOLIDAYS, isHoliday } from "../src/lib/holidays.ts";

// The same numbers every run.
function seeded() {
  let state = 1;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}
const width = 390;
const height = 700;
const banner = 170;
const pieces = (holiday: (typeof HOLIDAYS)[number], w = width, h = height) =>
  scatter(holiday, w, h, banner, seeded());

test("only the known holidays decorate a menu", () => {
  for (const holiday of HOLIDAYS) assert.ok(isHoliday(holiday));
  for (const value of ["MID_AUTUMN", "christmas", "", null, undefined, 1])
    assert.equal(isHoliday(value), false);
});

test("every holiday has its scene for light and dark banners, on the page's background colour", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  const background = /--background: (oklch\([^)]*\))/.exec(css)![1];
  const scenes = new URL("../src/features/holidays/scenes/", import.meta.url);
  for (const holiday of HOLIDAYS)
    for (const tone of ["light", "dark"]) {
      const file = new URL(`${holiday.toLowerCase().replaceAll("_", "-")}-${tone}.svg`, scenes);
      assert.ok(existsSync(file), file.pathname);
      const svg = readFileSync(file, "utf8");
      assert.match(svg, /viewBox="0 0 840 52"/);
      assert.ok(svg.includes(background), `${holiday} ${tone} ground`);
    }
});

test("the fall fades in, is gone after five seconds and never repeats", () => {
  assert.equal(FALL_SECONDS, 5);
  assert.equal(fallOpacity(0), 0);
  assert.equal(fallOpacity(2), 1);
  assert.equal(fallOpacity(FALL_SECONDS), 0);
  assert.equal(fallOpacity(FALL_SECONDS + 1), 0);
});

test("falling pieces cover the screen from the first second, and only move down", () => {
  for (const holiday of ["CHRISTMAS", "EASTER", "HALLOWEEN"] as const) {
    const falling = pieces(holiday);
    for (const seconds of [0.4, 1.5, 3]) {
      const ys = falling.map((piece) => place(piece, seconds, 0)!.y);
      for (const [from, to] of [
        [0, height / 2],
        [height / 2, height],
      ])
        assert.ok(
          ys.some((y) => y > from && y < to),
          `${holiday} at ${seconds}s between ${from} and ${to}`,
        );
    }
    for (const piece of falling)
      assert.ok(place(piece, 2, 0)!.y > place(piece, 1, 0)!.y, `${holiday} falls`);
  }
});

test("firecracker paper bursts from the strings in the banner, then falls onto the menu", () => {
  const paper = pieces("LUNAR_NEW_YEAR");
  const strings = crackers(width);
  assert.deepEqual(strings, [157.5, 367.5]);
  assert.deepEqual(crackers(320), [157.5]);
  for (const piece of paper) {
    const { delay } = piece.burst!;
    assert.equal(place(piece, delay - 0.01, 0), null);
    const start = place(piece, delay, 0)!;
    assert.ok(strings.some((x) => Math.abs(x - start.x) <= 20));
    assert.ok(start.y > banner - 52 && start.y < banner);
    // Scrolling the page takes the string, and what it throws, along.
    assert.equal(place(piece, delay, -100)!.y, start.y - 100);
  }
  assert.ok(paper.some((piece) => place(piece, piece.burst!.delay + 0.2, 0)!.y < banner - 60));
  assert.ok(paper.every((piece) => place(piece, FALL_SECONDS, 0)!.y > banner));
});

test("larger screens get more pieces, but not in proportion", () => {
  const phone = pieces("CHRISTMAS").length;
  const desktop = pieces("CHRISTMAS", 1440, 900).length;
  assert.equal(phone, 125);
  assert.ok(desktop > 2 * phone && desktop < 4 * phone, String(desktop));
});

test("a season reads as its first and last day in every language", () => {
  assert.equal(formatDayRange("2026-12-08", "2027-01-06", "zh"), "12月8日 – 1月6日");
  assert.equal(formatDayRange("2026-12-08", "2027-01-06", "it"), "8 dicembre – 6 gennaio");
  assert.equal(formatDayRange("2026-12-08", "2027-01-06", "en"), "8 December – 6 January");
});
