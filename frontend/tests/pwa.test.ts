import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { installDevice } from "../src/features/accounts/state.ts";
import { readStaffLanguage } from "../src/lib/staff-language.ts";

type Icon = { src: string; sizes: string; purpose?: string };

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const manifest = JSON.parse(read("public/staff.webmanifest").toString());
// A PNG's IHDR chunk stores the width and height right after the 8-byte signature and chunk header.
const pngSize = (path: string) => {
  const png = read(path);
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
};

test("the staff app's identity, start page and scope are /staff without a trailing slash", () => {
  // The router drops trailing slashes, so the home page is /staff; a /staff/ scope would leave it
  // outside the installed app.
  for (const key of ["id", "start_url", "scope"]) assert.equal(manifest[key], "/staff");
  assert.equal(manifest.display, "standalone");
});

test("every manifest icon exists at its declared size, and iOS has a 180px touch icon", () => {
  const icons: Icon[] = manifest.icons;
  for (const icon of icons) assert.equal(pngSize(`public${icon.src}`), icon.sizes);
  // Chromium requires 192px and 512px icons to install; Android launchers mask the maskable one.
  assert.deepEqual(
    icons.filter((icon) => (icon.purpose ?? "any") === "any").map((icon) => icon.sizes),
    ["192x192", "512x512"],
  );
  assert.ok(icons.some((icon) => icon.purpose === "maskable"));
  assert.equal(pngSize("public/apple-touch-icon.png"), "180x180");
});

test("index.html links no manifest, so guests on /q/* are never offered an installation", () => {
  const html = read("index.html").toString();
  assert.doesNotMatch(html, /rel="manifest"/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon.png" \/>/);
});

type NavigationEvent = {
  request: { mode: string };
  respondWith: (response: Promise<Response>) => void;
};

async function offlineHtml() {
  const listeners = new Map<string, (event: NavigationEvent) => void>();
  runInNewContext(read("public/sw.js").toString(), {
    self: {
      addEventListener: (name: string, handler: (event: NavigationEvent) => void) =>
        listeners.set(name, handler),
    },
    Response,
    fetch: async () => {
      throw new Error("offline");
    },
  });
  let pending: Promise<Response> | undefined;
  listeners.get("fetch")!({
    request: { mode: "navigate" },
    respondWith: (response) => {
      pending = response;
    },
  });
  assert.ok(pending);
  const response = await pending;
  assert.match(response.headers.get("Content-Type")!, /text\/html/);
  return response.text();
}

function offlineView(
  html: string,
  stored: string | null,
  languages: string[],
  blocked?: "access" | "read",
) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  const elements = Object.fromEntries(
    ["h1", "p", "button"].map((tag) => [
      tag,
      {
        textContent: html.match(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`))?.[1],
      },
    ]),
  );
  const document = {
    documentElement: { lang: html.match(/<html lang="([^"]+)"/)?.[1] },
    querySelector: (selector: string) => elements[selector],
    visibilityState: "visible",
  };
  const events = new Map<string, () => void>();
  const navigator = { languages, onLine: true };
  let tick: (() => void) | undefined;
  let reloads = 0;
  runInNewContext(script, {
    document,
    navigator,
    get localStorage() {
      if (blocked === "access") throw new Error("storage access blocked");
      return {
        getItem: () => {
          if (blocked === "read") throw new Error("storage read blocked");
          return stored;
        },
      };
    },
    addEventListener: (name: string, handler: () => void) => events.set(name, handler),
    setInterval: (handler: () => void, interval: number) => {
      assert.equal(interval, 10_000);
      tick = handler;
    },
    location: {
      reload: () => {
        reloads++;
      },
    },
  });
  return { document, elements, events, navigator, tick, reloads: () => reloads };
}

const offlineLabels = {
  zh: {
    lang: "zh-CN",
    h1: "无法连接网络",
    p: "请检查网络。连接恢复后，页面会自动重新加载。",
    button: "重新加载",
  },
  it: {
    lang: "it",
    h1: "Nessuna connessione",
    p: "Controlla la rete. Quando torna la connessione, la pagina si ricarica da sola.",
    button: "Ricarica",
  },
  en: {
    lang: "en",
    h1: "No connection",
    p: "Check your connection. The page will reload when it is restored.",
    button: "Reload",
  },
};

test("the actual offline page follows every saved language before browser preferences", async () => {
  const html = await offlineHtml();
  for (const language of ["zh", "it", "en"] as const) {
    const view = offlineView(html, language, [language === "it" ? "en-GB" : "it-IT"]);
    const expected = offlineLabels[language];
    assert.equal(view.document.documentElement.lang, expected.lang);
    assert.equal(view.elements.h1.textContent, expected.h1);
    assert.equal(view.elements.button.textContent, expected.button);
    assert.equal(view.elements.p.textContent, expected.p);
  }
});

test("the offline page matches supported browser languages and falls back to English", async () => {
  const html = await offlineHtml();
  for (const stored of [null, "", "fr", "EN", "constructor"]) {
    for (const languages of [
      ["de-DE", "IT-it", "en"],
      ["zh-TW", "en-US"],
      ["en-GB"],
      ["fr", "de"],
      [],
    ]) {
      const expected = offlineLabels[readStaffLanguage({ getItem: () => stored }, languages)];
      const view = offlineView(html, stored, languages);
      assert.equal(view.document.documentElement.lang, expected.lang);
      assert.equal(view.elements.h1.textContent, expected.h1);
      assert.equal(view.elements.p.textContent, expected.p);
      assert.equal(view.elements.button.textContent, expected.button);
    }
  }
});

test("blocked storage preserves language fallback and offline reconnection behavior", async () => {
  const html = await offlineHtml();
  for (const blocked of ["access", "read"] as const) {
    for (const languages of [["it-IT"], ["zh-CN"], ["fr"]]) {
      const expected = offlineLabels[readStaffLanguage(null, languages)];
      const view = offlineView(html, "en", languages, blocked);
      assert.equal(view.document.documentElement.lang, expected.lang);
      assert.equal(view.elements.h1.textContent, expected.h1);
      assert.equal(view.elements.p.textContent, expected.p);
      assert.equal(view.elements.button.textContent, expected.button);
      assert.ok(view.tick);
      view.events.get("online")!();
      assert.equal(view.reloads(), 1);
      view.navigator.onLine = false;
      view.tick();
      assert.equal(view.reloads(), 1);
      view.navigator.onLine = true;
      view.document.visibilityState = "hidden";
      view.tick();
      assert.equal(view.reloads(), 1);
      view.document.visibilityState = "visible";
      view.tick();
      assert.equal(view.reloads(), 2);
    }
  }
});

type Shown = { title: string; options: NotificationOptions & { data: { url: string } } };
type WindowClient = {
  url: string;
  focused: number;
  navigated: string[];
  focus: () => Promise<void>;
  navigate: (url: string) => Promise<WindowClient>;
};

// Runs the real sw.js with only its push and click handlers' browser APIs stubbed.
function pushWorker(windows: { url: string }[] = [], script = "public/sw.js") {
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: Shown[] = [];
  const opened: string[] = [];
  const clients: WindowClient[] = windows.map(({ url }) => ({
    url,
    focused: 0,
    navigated: [],
    async focus() {
      this.focused++;
    },
    async navigate(target: string) {
      this.navigated.push(target);
      return this;
    },
  }));
  runInNewContext(read(script).toString(), {
    self: {
      addEventListener: (name: string, handler: (event: unknown) => void) =>
        listeners.set(name, handler),
      location: { origin: "https://app.example.com" },
      registration: {
        showNotification: async (title: string, options: Shown["options"]) => {
          shown.push({ title, options });
        },
      },
      clients: {
        matchAll: async () => clients,
        openWindow: async (url: string) => {
          opened.push(url);
        },
      },
    },
    Response,
    URL,
  });
  async function dispatch(name: string, event: Record<string, unknown>) {
    let pending: Promise<unknown> | undefined;
    listeners.get(name)!({ ...event, waitUntil: (work: Promise<unknown>) => (pending = work) });
    assert.ok(pending);
    await pending;
  }
  return {
    shown,
    opened,
    clients,
    push: (data: unknown) => dispatch("push", { data }),
    click: (notification: { close: () => void; data?: unknown }) =>
      dispatch("notificationclick", { notification }),
  };
}

const payload = (body: unknown) => ({ json: () => body });

test("a push shows the order number in the device's language, one notification per order", async () => {
  const expected = {
    zh: ["新线上订单 #12", "点按查看并接单", "zh-CN"],
    it: ["Nuovo ordine online #12", "Tocca per vederlo e accettarlo", "it"],
    en: ["New online order #12", "Tap to review and accept", "en"],
  };
  for (const [language, [title, body, lang]] of Object.entries(expected)) {
    const worker = pushWorker();
    await worker.push(payload({ number: 12, language }));
    const [notification] = worker.shown;
    assert.equal(notification.title, title);
    assert.equal(notification.options.body, body);
    assert.equal(notification.options.lang, lang);
    assert.equal(notification.options.tag, "online-order-12");
    assert.equal(notification.options.renotify, true);
    assert.equal(notification.options.data.url, "/staff/online");
  }
});

test("an order paid online says so in its title, with the same tag as any other order", async () => {
  const expected = {
    zh: "新线上订单 #7（已付款）",
    it: "Nuovo ordine online #7 (pagato)",
    en: "New online order #7 (paid)",
  };
  for (const [language, title] of Object.entries(expected)) {
    const worker = pushWorker();
    await worker.push(payload({ number: 7, language, paid: true }));
    assert.equal(worker.shown[0].title, title);
    assert.equal(worker.shown[0].options.tag, "online-order-7");
  }
  // Only a real true marks it paid.
  for (const paid of [false, "true", 1, null]) {
    const worker = pushWorker();
    await worker.push(payload({ number: 7, language: "en", paid }));
    assert.equal(worker.shown[0].title, "New online order #7");
  }
});

test("a booking names its pickup day and time in the restaurant's time zone", async () => {
  // Saturday 12:30 in Rome.
  const pickupAt = "2026-11-21T11:30:00Z";
  const expected = {
    zh: ["新预约 #12 · 周六 12:30 自取", "新预约 #12 · 周六 12:30 自取（已付款）"],
    it: [
      "Nuova prenotazione #12 · ritiro sab 12:30",
      "Nuova prenotazione #12 · ritiro sab 12:30 (pagato)",
    ],
    en: ["New booking #12 · pickup Sat 12:30", "New booking #12 · pickup Sat 12:30 (paid)"],
  };
  for (const [language, [offline, paid]] of Object.entries(expected)) {
    for (const [title, isPaid] of [
      [offline, false],
      [paid, true],
    ] as const) {
      const worker = pushWorker();
      await worker.push(payload({ number: 12, language, paid: isPaid, pickupAt }));
      assert.equal(worker.shown[0].title, title);
      assert.equal(worker.shown[0].options.tag, "online-order-12");
    }
  }
  // A missing or broken time reads as an ordinary order.
  for (const broken of [null, 12, "tomorrow", ""]) {
    const worker = pushWorker();
    await worker.push(payload({ number: 12, language: "en", pickupAt: broken }));
    assert.equal(worker.shown[0].title, "New online order #12");
  }
});

test("a broken push payload still shows a notification, in English without a number", async () => {
  for (const data of [
    payload({ number: 0, language: "constructor" }),
    payload({ number: "12", language: "fr" }),
    payload(null),
    {
      json: () => {
        throw new SyntaxError("not JSON");
      },
    },
    null,
  ]) {
    const worker = pushWorker();
    await worker.push(data);
    assert.equal(worker.shown.length, 1);
    assert.equal(worker.shown[0].title, "New online order");
    assert.equal(worker.shown[0].options.tag, "online-order");
  }
});

test("tapping a notification opens the online orders page in a staff window or a new one", async () => {
  let closed = 0;
  const notification = { close: () => closed++ };
  const fresh = pushWorker([{ url: "https://app.example.com/q/token" }]);
  await fresh.click(notification);
  assert.deepEqual(fresh.opened, ["https://app.example.com/staff/online"]);
  assert.equal(fresh.clients[0].focused, 0);

  const running = pushWorker([
    { url: "https://app.example.com/q/token" },
    { url: "https://app.example.com/staff/kitchen" },
  ]);
  await running.click(notification);
  assert.deepEqual(running.opened, []);
  assert.equal(running.clients[1].focused, 1);
  assert.deepEqual(running.clients[1].navigated, ["https://app.example.com/staff/online"]);
  assert.equal(running.clients[0].focused, 0);

  const already = pushWorker([{ url: "https://app.example.com/staff/online" }]);
  await already.click(notification);
  assert.equal(already.clients[0].focused, 1);
  assert.deepEqual(already.clients[0].navigated, []);
  assert.equal(closed, 3);
});

test("the platform install and consolidated push both land on the platform restaurant list", async () => {
  const admin = JSON.parse(read("public/platform.webmanifest").toString());
  for (const key of ["id", "start_url", "scope"]) assert.equal(admin[key], "/platform");

  const worker = pushWorker(
    [
      { url: "https://app.example.com/staff" },
      { url: "https://app.example.com/platform/restaurants/123" },
    ],
    "public/platform-sw.js",
  );
  await worker.push(payload({ count: 3, language: "zh" }));
  assert.equal(worker.shown.length, 1);
  assert.equal(worker.shown[0].options.body, "3 家餐厅有收费提醒");
  assert.equal(worker.shown[0].options.tag, "subscription-reminders");
  await worker.click({ close() {} });
  assert.equal(worker.clients[0].focused, 0);
  assert.equal(worker.clients[1].focused, 1);
  assert.deepEqual(worker.clients[1].navigated, ["https://app.example.com/platform/restaurants"]);

  const cold = pushWorker([], "public/platform-sw.js");
  await cold.push(payload(null));
  assert.equal(cold.shown[0].title, "Subscription reminders");
  await cold.click({ close() {} });
  assert.deepEqual(cold.opened, ["https://app.example.com/platform/restaurants"]);
});

test("home shows the installation steps for this device", () => {
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  // iPadOS asks for desktop sites by default, so the iPad reads as a Mac with a touch screen.
  const ipad =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
  const android =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const windows =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  assert.equal(installDevice(iphone, 5), "apple");
  assert.equal(installDevice(ipad, 5), "apple");
  assert.equal(installDevice(ipad, 0), "desktop");
  assert.equal(installDevice(android, 5), "android");
  assert.equal(installDevice(windows, 10), "desktop");
});
