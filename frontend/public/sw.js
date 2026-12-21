// Service worker of the installed staff app. StaffLayout registers it with scope /staff only, so
// it never controls the guest pages on /q/*. It caches nothing: every page load goes to the
// network, and only a load that fails gets the offline page below instead of the browser's error
// page. All other requests, /api included, are left to the browser. The fetch handler provides
// the offline screen; it is not an install-promotion prerequisite. It also shows the lock-screen
// notifications of new online orders and opens the online orders page when one is tapped.

// Colours mirror the tokens in src/index.css; the app's own styles are not available offline.
const offlinePage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#F5F3F1" />
    <title>Qiao TavoloFlow</title>
    <style>
      body {
        box-sizing: border-box;
        display: grid;
        place-items: center;
        min-height: 100dvh;
        margin: 0;
        padding: max(1.5rem, env(safe-area-inset-top)) 1rem
          max(1.5rem, env(safe-area-inset-bottom));
        background: #f5f3f1;
        color: #1f1b18;
        font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC",
          "Noto Sans CJK SC", system-ui, sans-serif;
        text-align: center;
      }
      main {
        max-width: 22rem;
      }
      h1 {
        margin: 1.25rem 0 0.5rem;
        font-size: 1.25rem;
      }
      p {
        margin: 0 0 1.5rem;
        color: #615b56;
        line-height: 1.6;
      }
      button {
        min-height: 44px;
        padding: 0 1.25rem;
        border: 0;
        border-radius: 0.75rem;
        background: #b9532c;
        color: #fffcf8;
        font: inherit;
        font-weight: 600;
      }
      button:focus-visible {
        outline: 3px solid rgb(185 83 44 / 0.5);
        outline-offset: 2px;
      }
    </style>
  </head>
  <body>
    <main>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 32 32"
        width="56"
        height="56"
        aria-hidden="true"
      >
        <rect width="32" height="32" rx="8" fill="#B9532C" />
        <g
          transform="translate(5 5) scale(0.9167)"
          fill="none"
          stroke="#FFFCF8"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8" />
          <path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7" />
          <path d="m2.1 21.8 6.4-6.3" />
          <path d="m19 5-7 7" />
        </g>
      </svg>
      <h1>No connection</h1>
      <p>Check your connection. The page will reload when it is restored.</p>
      <button type="button" onclick="location.reload()">Reload</button>
    </main>
    <script>
      // Standalone HTML cannot import the app: keep selection aligned with src/lib/staff-language.ts.
      const messages = {
        zh: {
          heading: "无法连接网络",
          description: "请检查网络。连接恢复后，页面会自动重新加载。",
          reload: "重新加载",
        },
        it: {
          heading: "Nessuna connessione",
          description: "Controlla la rete. Quando torna la connessione, la pagina si ricarica da sola.",
          reload: "Ricarica",
        },
        en: {
          heading: "No connection",
          description: "Check your connection. The page will reload when it is restored.",
          reload: "Reload",
        },
      };
      const supported = (value) => value === "zh" || value === "it" || value === "en";
      let language;
      try {
        language = localStorage.getItem("tavoloflow:staff-language");
      } catch {}
      if (!supported(language)) {
        language = (navigator.languages ?? [])
          .map((tag) => tag.split("-")[0].toLowerCase())
          .find(supported) ?? "en";
      }
      const copy = messages[language];
      document.documentElement.lang = language === "zh" ? "zh-CN" : language;
      document.querySelector("h1").textContent = copy.heading;
      document.querySelector("p").textContent = copy.description;
      document.querySelector("button").textContent = copy.reload;
      // Reconnecting reloads at once. While the device reports a connection but the server still
      // cannot be reached (Wi-Fi still joining, a restart), it retries every 10 seconds.
      addEventListener("online", () => location.reload());
      setInterval(() => {
        if (navigator.onLine && document.visibilityState === "visible") location.reload();
      }, 10000);
    </script>
  </body>
</html>
`;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Page requests start while the worker boots, so the worker never delays a launch.
      await self.registration.navigationPreload?.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    (async () => {
      try {
        return (await event.preloadResponse) ?? (await fetch(event.request));
      } catch {
        return new Response(offlinePage, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
    })(),
  );
});

// Lock-screen push. The server sends only the order number, the device's interface language, for an
// order paid online paid: true, and for a scheduled pickup its time ({ number, language, paid?,
// pickupAt? }); like the offline page, the text lives here because a worker cannot load the app's
// messages. A booking names its pickup day and time, since it may arrive hours or days before.
const pushMessages = {
  zh: {
    title: "新线上订单",
    booking: "新预约",
    pickup: (when) => ` · ${when} 自取`,
    paid: "（已付款）",
    body: "点按查看并接单",
  },
  it: {
    title: "Nuovo ordine online",
    booking: "Nuova prenotazione",
    pickup: (when) => ` · ritiro ${when}`,
    paid: " (pagato)",
    body: "Tocca per vederlo e accettarlo",
  },
  en: {
    title: "New online order",
    booking: "New booking",
    pickup: (when) => ` · pickup ${when}`,
    paid: " (paid)",
    body: "Tap to review and accept",
  },
};
const pushLocales = { zh: "zh-CN", it: "it-IT", en: "en-GB" };
const onlineOrdersPage = "/staff/online";

// "Sat 12:30" in the restaurant's time zone, as the app's formatWeekdayTime writes it; null for a
// missing or broken time, which then reads as an ordinary order.
function pickupTime(value, language) {
  if (typeof value !== "string") return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const options = { timeZone: "Europe/Rome" };
  const day = at.toLocaleDateString(pushLocales[language], { ...options, weekday: "short" });
  const time = at.toLocaleTimeString(pushLocales[language], {
    ...options,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${day} ${time}`;
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {}
  const language = Object.hasOwn(pushMessages, payload.language) ? payload.language : "en";
  const copy = pushMessages[language];
  const number = Number.isInteger(payload.number) && payload.number > 0 ? payload.number : null;
  const pickup = pickupTime(payload.pickupAt, language);
  const name = pickup ? copy.booking : copy.title;
  const title =
    (number ? `${name} #${number}` : name) +
    (pickup ? copy.pickup(pickup) : "") +
    (payload.paid === true ? copy.paid : "");
  // Browsers require a visible notification for every push, so a broken payload still shows one.
  // Each order has its own tag and sound; opening the online orders page clears them.
  event.waitUntil(
    self.registration.showNotification(title, {
      body: copy.body,
      tag: number ? `online-order-${number}` : "online-order",
      renotify: true,
      lang: language === "zh" ? "zh-CN" : language,
      icon: "/icons/icon-192.png",
      data: { url: onlineOrdersPage },
    }),
  );
});

// Opens the online orders page: in a staff window that is already open, otherwise in a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const target = new URL(onlineOrdersPage, self.location.origin).href;
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const staff = windows.find((client) => new URL(client.url).pathname.startsWith("/staff"));
      if (!staff) {
        await self.clients.openWindow(target);
        return;
      }
      await staff.focus();
      if (staff.url !== target) await staff.navigate(target).catch(() => undefined);
    })(),
  );
});
