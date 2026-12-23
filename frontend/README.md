# Qiao TavoloFlow frontend

React 19 and TypeScript SPA with Vite, TanStack Router/Query and shadcn/ui on Base UI (`base-nova`).
The product name is Qiao TavoloFlow; repository paths and internal identifiers retain TavoloFlow.
For the ready-to-run Docker demo, start with the [root README](../README.md#quick-demo).

## Commands

Run from this directory with Node 24:

| Command                                             | Purpose                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| `npm ci`                                            | Install the locked dependency set                                         |
| `npm run dev`                                       | Serve `http://localhost:5173`, proxying `/api` to `http://localhost:5093` |
| `npm run build`                                     | Run Vite, generate route tree and production output, then `tsc -b`        |
| `npm run lint`                                      | Oxlint checks                                                             |
| `npm run format` / `npm run format:check`           | Write/check Prettier formatting                                           |
| `node --test --test-isolation=none tests/*.test.ts` | Run pure TypeScript logic tests with Node's runner                        |
| `npm run preview`                                   | Preview production output at `http://localhost:4173`                      |

The API must run separately for native development. Vite uses strict port 5173 rather than silently
switching ports. `vite build` generates `src/routeTree.gen.ts` before TypeScript checks route types;
commit generated route changes and never edit that file manually. Router plugin precedes React and
uses automatic route code splitting.

## Structure and state

- `src/routes/`: URL/search configuration; route files stay thin.
- `src/features/`: feature APIs/query keys/types, pure `state.ts`, lifecycle hooks and page/view components.
- `src/components/`: shared page composites; `ui/` holds generated/adapted shadcn controls.
- `src/lib/`: scoped HTTP/CSRF, formatting, languages, query lifecycle and device preferences.
- `public/`: favicon, app icons, the staff and platform manifests and their service workers (staff:
  navigation fallback and online order notifications; platform: renewal reminders).

Store, Guest, Platform and anonymous requests use separate helpers in `lib/api.ts`. Anonymous menu
reads omit credentials. Protected query keys isolate identities and restaurant/account/visit data;
writes have no automatic retry or offline queue. The domain documents describe their recovery rules.

Every hook that writes follows the same shape:

- `useOperations()` (`lib/operations.ts`) tracks the requests in flight, one per key. A result may
  apply only while `op.isCurrent()`. A lifecycle change calls `cancelAll()`, and unmounting cancels
  everything. `op.finish()` says whether the hook may still clear the busy state it set.
- Before a POST whose result may be lost, the hook saves a minimal marker in `sessionStorage` and
  later checks it by GET. Kitchen and billing do this with `usePendingMarkers()`; the floor, cart
  and platform management keep a single marker of their own.
- After a service write, `invalidateStoreViews()` (`lib/store-views.ts`) refreshes the other store
  pages it affects, such as the floor, bill or kitchen.

Inside hooks, code follows one order: identity and copy, server data, local state, in-flight work,
helpers, effects, actions, then the returned object. Short names recur in every feature: `m` is
the feature's messages in the current language, `c` the shared staff messages, `ops` the operation
tracker and `op` one tracked request.

Node-tested pure modules use relative `.ts` imports rather than browser/React runtime dependencies or
`@/` aliases. Other source imports use `@/`. Shared UI, touch controls, state colors, responsive detail
views and confirmation conventions are in [AGENTS.md](../AGENTS.md#ui-conventions).

## Interface languages and themes

Regular store and platform pages support zh/it/en, sharing `tavoloflow:staff-language` in localStorage.
A valid saved value wins; otherwise select the first supported primary language from
`navigator.languages`, then English. Logout preserves the device choice. Guest menu language is saved
separately per restaurant and initially uses the owner's menu preference.

`lib/language.ts` defines the common Language type. Feature dictionaries contain all three translations;
shared staff components read the device preference, while guest callers pass guest labels explicitly.
Server error codes map to localized client text. Dish names follow the selected interface language
before the shared name-fallback chain; descriptions follow the resolved language.

Restaurant themes apply through `<html data-theme>` to signed-in staff, loaded guest menus and the
loaded online customer pages, including portals. Sign-in, first password change and platform pages use
the default theme. A theme sets only the brand colors and the customer banner: neutral surfaces, text
and state colors are shared by every theme, and `tests/theme.test.ts` fails if a theme redefines them.
[Holiday decorations](../docs/reference/menu-tables.md#holiday-decorations) on the two customer menus
live in `features/holidays/`, with their own colors for light and dark banners.
The staff PWA's offline HTML follows the same saved-choice, browser-language and English fallback rule
without loading app assets; see
[PWA behavior](../docs/reference/pwa.md#service-worker-behavior).

## Deployment and QR origin

A deployment uses one public origin, for example `https://app.example.com`. Guest `/q/*`, online
customer `/r/*` and `/o/*`, store `/staff/*`, platform `/platform/*` and `/api` all use it, and `/` redirects to `/staff`. Other sites on
the parent domain stay separate: no shared parent-domain cookies or CORS bridge is needed.

For a standalone frontend production build:

```bash
cp .env.production.example .env.production
npm run build
```

`VITE_PUBLIC_BASE_URL` controls public links and QR codes only. It must be an HTTP(S) origin without
credentials, path, query or fragment. Unset uses the browser origin. It is embedded at build time;
changing the server environment does not rewrite built QR URLs. Local `.env.production` is ignored by
Git; Vite development does not read it. For phone access, use `.env.local` with the reachable LAN origin
and `npm run dev -- --host 0.0.0.0`. See [QR behavior](../docs/reference/menu-tables.md#qr-images-and-printable-cards)
and the [phone testing guide](../docs/en/local-development.md#part-4-testing-from-a-phone).

Production releases build inside Docker from the repository root, without host environment files:

```bash
PUBLIC_ORIGIN=https://app.example.com bash deploy/build-release.sh
```

PUBLIC_ORIGIN is required and has no default. It must be lowercase HTTPS without port/path/trailing
slash; it is embedded as VITE_PUBLIC_BASE_URL and recorded in `public-origin.txt`. Server DOMAIN must
match or installation stops. Pass the same origin on subsequent builds.
Existing paper QR codes retain their old URLs and need reprinting or redirection after a host change.
The [self-hosting guide](../docs/en/self-hosting.md) owns the complete release procedure.

## Staff and administrator PWAs

Install from `/staff` or `/platform`. Each layout links its own manifest and registers a worker in
production builds in a secure context. Staff devices can opt in to new-order notifications and
administrator devices to renewal reminders. Guest and customer routes do not link a manifest.
Use `npm run build` followed by `npm run preview` to test installation and the staff offline page
locally. Both workers leave pages, assets and API data uncached. See the
[PWA contract](../docs/reference/pwa.md) and [documentation index](../docs/README.md).
