import assert from "node:assert/strict";
import { test } from "node:test";
import {
  guestLanguageKey,
  languageStorageKey,
  readGuestLanguage,
  readLanguage,
  saveGuestLanguage,
  saveLanguage,
  selectedLanguage,
} from "../src/features/public-menu/language.ts";
import {
  categoryAt,
  centeredScroll,
  isHeld,
  isPageEnd,
} from "../src/features/public-menu/category-spy.ts";
import { publicMenuUrl, isLocalOnlyUrl } from "../src/features/tables/qr-url.ts";

test("guest language uses the owner's preference unless a valid explicit choice exists", () => {
  assert.equal(selectedLanguage(null, "it"), "it");
  assert.equal(selectedLanguage("fr", "zh"), "zh");
  assert.equal(selectedLanguage("en", "it"), "en");
  assert.equal(selectedLanguage(null, "en"), "en");
});

test("guest language is stored per restaurant and storage failures do not block browsing", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  saveLanguage("first", "zh", storage);
  saveLanguage("other", "en", storage);
  assert.equal(readLanguage("first", storage), "zh");
  assert.equal(readLanguage("other", storage), "en");
  assert.equal(readLanguage("new", storage), null);
  values.set(languageStorageKey("first"), "malformed");
  assert.equal(readLanguage("first", storage), null);
  const unavailable = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(readLanguage("first", unavailable), null);
  assert.doesNotThrow(() => saveLanguage("first", "it", unavailable));
});

test("without a restaurant, the device's last choice wins over the browser's language", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  assert.equal(readGuestLanguage(storage, ["zh-CN", "en"]), "zh");
  assert.equal(readGuestLanguage(storage, ["fr-FR"]), "en");
  assert.equal(readGuestLanguage(null, ["it-IT"]), "it");

  // A choice on an invalid link belongs to no restaurant.
  saveGuestLanguage("en", storage);
  assert.equal(readGuestLanguage(storage, ["it-IT"]), "en");
  assert.deepEqual([...values.keys()], [guestLanguageKey]);

  // A choice at a restaurant is also the device's last one, and touches no other restaurant.
  saveLanguage("first", "zh", storage);
  saveLanguage("other", "it", storage);
  assert.equal(readGuestLanguage(storage, ["en"]), "it");
  assert.equal(readLanguage("first", storage), "zh");
  assert.equal(readLanguage("new", storage), null);

  values.set(guestLanguageKey, "malformed");
  assert.equal(readGuestLanguage(storage, ["zh-TW"]), "zh");
});

test("blocked storage falls back to the browser's language, and one failed write spares the other", () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(readGuestLanguage(blocked, ["it-IT"]), "it");
  assert.doesNotThrow(() => saveGuestLanguage("it", blocked));
  const values = new Map<string, string>();
  saveLanguage("first", "zh", {
    setItem: (key: string, value: string) => {
      if (key === languageStorageKey("first")) throw new Error("full");
      values.set(key, value);
    },
  });
  assert.equal(values.get(guestLanguageKey), "zh");
});

test("QR URL uses the configured origin or current origin and retains the fixed token", () => {
  assert.equal(
    publicMenuUrl("/q/fixed_-123", "http://localhost:5173"),
    "http://localhost:5173/q/fixed_-123",
  );
  assert.equal(
    publicMenuUrl("/q/fixed", "http://localhost:5173", " https://menu.example.com/ "),
    "https://menu.example.com/q/fixed",
  );
  assert.equal(
    publicMenuUrl("/q/fixed_-123", "http://localhost:5173", "https://app.example.com"),
    "https://app.example.com/q/fixed_-123",
  );
  assert.equal(
    publicMenuUrl("/q/fixed", "http://192.168.1.5:5173", " "),
    "http://192.168.1.5:5173/q/fixed",
  );
});

test("invalid QR origins and paths are rejected instead of silently generating a different destination", () => {
  for (const origin of [
    "javascript:alert(1)",
    "ftp://example.com",
    "https://user:pass@example.com",
    "https://example.com/path",
    "https://example.com/?x=1",
    "https://example.com/#x",
    "not-a-url",
  ]) {
    assert.throws(() => publicMenuUrl("/q/token", "http://localhost:5173", origin));
  }
  for (const path of [
    "//evil.example/q/token",
    "/staff",
    "/q/../other",
    "/q/token?x=1",
    "/q/",
    `/q/${"x".repeat(129)}`,
    "/r/",
    "/r/ab",
    "/r/Ramen",
    "/r/-ramen",
    "/r/ramen-",
    "/r/ramen/extra",
    `/r/${"a".repeat(41)}`,
  ]) {
    assert.throws(() => publicMenuUrl(path, "https://menu.example.com"));
  }
});

test("the online ordering link /r/{slug} uses the same origin rules as table QR codes", () => {
  assert.equal(
    publicMenuUrl("/r/ramen-da-mario", "http://localhost:5173", "https://app.example.com"),
    "https://app.example.com/r/ramen-da-mario",
  );
  assert.equal(
    publicMenuUrl(`/r/${"a".repeat(40)}`, "https://menu.example.com"),
    `https://menu.example.com/r/${"a".repeat(40)}`,
  );
});

test("local-only QR links can be distinguished from phone-reachable addresses", () => {
  for (const host of ["localhost", "foo.localhost", "127.0.0.1", "[::1]", "0.0.0.0"])
    assert.equal(isLocalOnlyUrl(`http://${host}:5173/q/token`), true);
  assert.equal(isLocalOnlyUrl("http://192.168.1.5:5173/q/token"), false);
  assert.equal(isLocalOnlyUrl("https://menu.example.com/q/token"), false);
  assert.equal(isLocalOnlyUrl("https://app.example.com/q/token"), false);
});

test("the category bar follows the headings: the last one past the line, the last category at the end", () => {
  const headings = [
    { id: "ramen", top: -900 },
    { id: "snacks", top: 70 },
    { id: "drinks", top: 420 },
  ];
  assert.equal(categoryAt(headings, 80, false), "snacks");
  assert.equal(categoryAt(headings, 60, false), "ramen");
  // Above the first heading, where the page's notices are, the first category is the next one.
  assert.equal(categoryAt([{ id: "ramen", top: 300 }], 80, false), "ramen");
  // A short last category never brings its heading up to the line.
  assert.equal(categoryAt(headings, 80, true), "drinks");
  assert.equal(categoryAt([], 80, false), undefined);
  assert.equal(categoryAt([], 80, true), undefined);
});

test("a tapped category stays selected until the page scrolls from there", () => {
  assert.equal(isHeld(null, 0), false);
  assert.equal(isHeld(640, 640), true);
  assert.equal(isHeld(640, 641.5), true);
  assert.equal(isHeld(640, 652), false);
});

test("only a scrolled page has an end, so a short menu starts at its first category", () => {
  assert.equal(isPageEnd(0, 800, 700), false);
  assert.equal(isPageEnd(1200, 800, 2000), true);
  assert.equal(isPageEnd(1000, 800, 2000), false);
});

test("the category row glides to the marked category only over a short way", () => {
  // The next category, about one chip along: it glides.
  assert.deepEqual(centeredScroll(200, 90, 320, 1000), { left: 290, glide: true });
  // Exactly the row's width still glides; farther jumps.
  assert.deepEqual(centeredScroll(0, 320, 320, 1000), { left: 320, glide: true });
  assert.deepEqual(centeredScroll(0, 700, 320, 1000), { left: 700, glide: false });
  assert.deepEqual(centeredScroll(900, -800, 320, 1000), { left: 100, glide: false });
  // The row cannot scroll past its ends, and the clamped distance decides the glide.
  assert.deepEqual(centeredScroll(50, -120, 320, 1000), { left: 0, glide: true });
  assert.deepEqual(centeredScroll(950, 2000, 320, 1000), { left: 1000, glide: true });
  assert.deepEqual(centeredScroll(400, 900, 320, 600), { left: 600, glide: true });
  // A row that fits the screen never moves.
  assert.deepEqual(centeredScroll(0, 80, 320, 0), { left: 0, glide: true });
  assert.deepEqual(centeredScroll(0, 80, 320, -4), { left: 0, glide: true });
});
