**English** · [Italiano](../it/local-development.md) · [中文](../zh-CN/local-development.md)

# Running TavoloFlow locally

This guide is for anyone who wants to run TavoloFlow on their own computer: to see it in action in a few minutes, to change its code, or to try it from a real phone. How to put it online on a server is in the [self-hosting](self-hosting.md) guide; how it works inside is in the [development notes](development-notes.md).

There are three ways, from the simplest to the most complete:

- the **demo** (Part 1): a single Docker command and a ready-made sample restaurant, without installing .NET or Node;
- the **development environment** (Part 2): the database in Docker, the API and the frontend started by hand, with the frontend updating as you edit it; Part 3 explains how to run the tests;
- the **phone** (Part 4): the development environment reachable from a phone on the same Wi-Fi network, to scan a real QR code.

I developed everything on Windows 11 with WSL2 (Ubuntu) and Docker Desktop. The commands in Part 2 are for Bash, so for Linux, macOS or WSL; the demo also starts from PowerShell on Windows.

## Overview

|           | Demo                      | Development                                       | From a phone                                   |
| --------- | ------------------------- | ------------------------------------------------- | ---------------------------------------------- |
| You need  | Git, Docker               | Git, Docker, .NET SDK 10, Node 24                 | the development environment and the same Wi-Fi |
| Address   | `http://127.0.0.1:8080`   | `http://localhost:5173`                           | `http://COMPUTER-IP:5173`                      |
| Data      | the Demo Ramen restaurant | whatever you create, or the same data as the demo | the development environment's data             |
| Use it to | see the app, show it      | change the code, run the tests                    | really try the QR code and the guest page      |

```mermaid
flowchart LR
  subgraph Demo["Demo · demo/compose.yaml"]
    B1["Browser<br>127.0.0.1:8080"] --> W["web<br>Caddy and SPA files"]
    W -->|"/api/*"| A1["api<br>ASP.NET Core"]
    A1 --> D1[("db<br>PostgreSQL 18")]
    I["init<br>migrations and data"] -.-> D1
  end
  subgraph Dev["Development"]
    B2["Browser<br>localhost:5173"] --> V["Vite<br>npm run dev"]
    V -->|"proxy /api/*"| A2["API<br>dotnet run · localhost:5093"]
    A2 --> D2[("db in Docker<br>127.0.0.1:5432")]
  end
```

In both cases the browser sees a single address, as in production: in the demo the entry point is Caddy, in development the Vite proxy (see the [architecture overview](development-notes.md#overview)). Frontend and API share the same origin, so there is no CORS to configure.

**Demo on `127.0.0.1`, development on `localhost`.** If you run them together, don't open both from `localhost`. The browser binds cookies to the host name, not to the port: to it, `localhost:8080` and `localhost:5173` are the same site, and the login cookies of the two apps, which have the same names (`TavoloFlow.Store`, `TavoloFlow.Csrf`…), would overwrite each other. The result is constant logouts and CSRF errors. `127.0.0.1` and `localhost`, instead, are two different hosts, each with its own cookies. Two browser profiles work too.

## Part 1: the demo

### Starting it

All you need is Git and Docker with Compose v2. On Windows, Docker Desktop with Linux containers is enough, and the commands run directly from PowerShell: no .NET, Node, Bash or `.env` file needed.

```bash
git clone https://github.com/lorenzoyang/TavoloFlow.git
cd TavoloFlow
docker compose -f demo/compose.yaml up -d --build
```

The first time, Docker downloads the base images and builds the API and the frontend: it takes a few minutes. When the command finishes, open <http://127.0.0.1:8080>.

| Role                   | Username           | Password | Where to sign in                       |
| ---------------------- | ------------------ | -------- | -------------------------------------- |
| Owner                  | `demo.ramen.owner` | `123456` | <http://127.0.0.1:8080/staff/login>    |
| Staff                  | `demo.ramen.staff` | `123456` | <http://127.0.0.1:8080/staff/login>    |
| Platform administrator | `demo.admin`       | `123456` | <http://127.0.0.1:8080/platform/login> |

Unlike a real restaurant, the demo accounts don't have to change their password at first sign-in. These passwords are public: they are only fine on your own computer.

The interface follows your browser's language. To change it, pick a language under the logo on the sign-in page (中文 · Italiano · English), or later on Home, in the account card.

### What it contains

The **Demo Ramen** restaurant: LACQUER theme, euro and the Rome time zone, English as the default menu language, with names and descriptions in three languages. Service and ordering are on, and guests have to enter the table code. The restaurant uses QR dine-in only: online ordering is off, but turning it on takes a few steps (see "Trying online ordering").

- 8 tables, T01 to T08, all free; the QR tokens are generated at random during initialization;
- 4 categories and 12 dishes, with prices, descriptions, sample allergens and one photo each; the Pan-fried gyoza are on sale (€5.00 instead of €6.00);
- 2 option groups: **Spice level** (required, on every ramen) and **Extras** (up to three, with extra prices, on every ramen except the vegan one);
- Billing starts unconfigured. Register the first period in the administrator area and check the notice on the owner’s Home.
- no visits, no orders, no bills: you start by opening a table.

The restaurant and the dishes are made up, allergens included, and the photos are AI-generated (details in [`demo/images/README.md`](../../demo/images/README.md)).

### A five-minute tour

1. Sign in as the **owner**. From Home open **Tables & QR**, tap **"QR"** on table T01 and then **"Copy link"**: it is the address a guest would open by scanning the QR code.
2. Go to **Floor**, choose T01 and confirm with **"Open table"**. The table code appears: four characters.
3. Paste the link into another tab: you are now the guest. Enter the code and tap **"Verify code"**, add a few dishes with **"Add to cart"** (a ramen first opens a panel: choose the required **Spice level** and, if you like, up to three **Extras**, then tap **"Add to cart · € …"**), then **"Review order"** and **"Confirm and place order"**.
4. Go back to the staff area and open **Kitchen**: the order has arrived, with the chosen options under each dish. Mark the dishes **"Ready"**. For the sound, the browser first wants a tap on the page.
5. From Home open **Pass** and mark the dishes **"Served"**.
6. Open **Bill**, choose T01 and tap **"Take payment, free table"**; tick the confirmation and close with **"Paid, free table"**. You will find the closed bill in **Bill history**, from Home.
7. As the owner, open **Menu** and its **Options** tab: the demo's two groups are there, collapsed; tap one to see its options. Try **"New group"** from a template, for example Size for the drinks, or by copying an existing group to change its rule; in the form, **"Add from dishes…"** turns the dishes you tick into options, as a set menu needs. Or open **Extras** and mark an extra as sold out with its switch: the guest can no longer choose it. To put a dish on sale, edit it and enter a **"Sale price (optional)"** below the price: the guest menu shows the regular price struck through; clear the field to end the sale.
8. If you like, also sign in as the administrator at `/platform/login`, in the same browser: the guest, staff and administrator identities have separate cookies and don't get in each other's way (see ["Three identities"](development-notes.md#three-identities-staff-guest-platform)).

All normal tabs of a browser share the same staff-area login: to use owner and staff at the same time you need another profile, another browser or a private window.

### Trying online ordering

In the demo online ordering is off. Turning it on takes a couple of minutes, with the demo accounts:

1. Sign in as **administrator** at `/platform/login` and open **Demo Ramen**. In the **Features** section, next to "Online link", tap **"Set"**, type for example `demo-ramen`, tap **"Check and continue"** and confirm. Then turn on the **"Online ordering"** switch and confirm. The link comes first: without it, the switch stays disabled. To try delivery too, in the same section, next to **"Restaurant location (delivery)"**, tap **"Set"**, paste coordinates, for example `43.88015, 11.09612`, and tap **"Save location"**.
2. Sign in as **owner**. From Home open **Online ordering settings**: enter the phone and tap **"Save phone"**; then, under **Hours**, add a slot for today that includes the current time (the end is the last moment to order) and tap **"Save hours"**. The status at the top must become **"Open"**; otherwise the reason is shown just below. To try delivery too, in the **Delivery** section turn on **"Offer delivery"** at the top, tap **"Add band"**, enter for example `3` km and `2` € and tap **"Save delivery"**: without the location set by the administrator and at least one band, delivery won't turn on. The badge beside the title changes to **"On"** only once saved. To try a coupon, under **Coupons** enter for example `ESTATE10` and `10` and tap **"Add coupon"**.
3. In a private window or another profile, so there is no staff login, open the link shown under **Online link**, for example <http://127.0.0.1:8080/r/demo-ramen>. Add a few dishes, open the cart and tap **"Checkout"**. If you created a coupon, enter it in **"Coupon code (optional)"** and tap **"Apply"**: the total shows the discount. Enter a name and phone and send with **"Place order"**. The order's status page opens.
4. Go back to the staff area: at the top of every page the banner shows the order to accept (here too, the browser wants a tap on the page before it plays sound). Tap **"View"**, or the **Online** tab, and accept by tapping one of the times (10, 20, 30 or 45 min). The customer's status page shows the order accepted, with the expected time.
5. The order is now in the **Kitchen** as "Pickup #1": mark the dishes **"Ready"** and, from the **Pass**, hand the whole order over with **"Handed to customer"**. Finally, as owner, open **Bill**, choose "Pickup #1" and tap **"Collected, check payment"**; tick the confirmation and close with **"Collected and paid"**.

If more than 10 minutes pass before acceptance, the order expires: the status page says so and shows the restaurant's phone. Hours follow the restaurant's time zone (Rome), not the computer's.

To try abuse protection, reopen the menu in the same browser while an order awaits acceptance: you can edit the cart, but must wait or open the existing order before checking out. Acceptance, rejection or expiry releases the slot. The site requires its own browser cookie, valid for 30 days. Each IP allows 3 submission attempts per minute and 10 per ten minutes, with at most 5 waiting orders at the same restaurant; reads have separate budgets. Use separate browser profiles to simulate different customers; they still share an IP on the same Wi-Fi. Notifications are unchanged. Settings and verification are in the [technical contract](../reference/online-ordering.md#submission-and-query-abuse-protection). [Example of the notice on a phone](../images/online-waiting-en.webp).

#### Trying scheduled pickup and free delivery

- **Scheduled pickup.** As owner, keep today's slot open, add a slot for tomorrow and enable **Scheduled pickup** with 30 minutes' notice. With the default setting, open a fresh customer page and verify that bookings end tomorrow. Set the range to **7 days ahead** and verify that customers can book the seventh day when times are available. Open a fresh customer page, check that dates with no times are omitted, then choose a date and time and submit. As staff, accept and choose how far ahead to start preparing. Check that the status page shows the confirmed time and **Online orders** shows when the order enters the kitchen. To see the order reach **Kitchen** without waiting until tomorrow, repeat with a time today and check the queue before and after the preparation time. Cancel the first order from **Online orders** before preparation begins. The bill is voided at zero and the order stays out of Kitchen.
- **Free delivery.** With the sample band (within 3 km, €2), set a €25 threshold under **Free delivery** and save the delivery settings. In the demo without a Geoapify key, submit a delivery of five portions of Pan-fried gyoza at the €5 sale price. The band in the acceptance card shows €0 on the €25 subtotal. Accept the first order to free the waiting slot. Create the 10% `ESTATE10` coupon if needed, then repeat with it. The discounted food subtotal is €22.50 and the same band costs €2 again. For both trials, leave the band without a minimum order or give it one of €22.50 at most.
- **Minimum order per band.** Add a second band (within 6 km, €4). Under **Minimum order** set €20 for the first and €30 for the second, then try a €20 free-delivery threshold on the first: **Done** refuses it because it is not above the minimum. Save. Without a Geoapify key, checkout shows the band table and the delivery choice reads "min. from €20". Submit a €25 delivery. As staff, pick the band up to 6 km: a warning under the total says €5 is missing, but the times stay enabled. Reject with "Below the minimum order" and check the reason on the status page and among the requests not accepted.

### How it is built

The demo is a separate Compose project, [`demo/compose.yaml`](../../demo/compose.yaml), with four containers:

| Service | What it does                                                                                             |
| ------- | -------------------------------------------------------------------------------------------------------- |
| `db`    | PostgreSQL 18, with the data in the `postgres_data` volume                                               |
| `init`  | applies the migrations with `efbundle`, then imports the data with `--seed-demo`; when done, it exits    |
| `api`   | the ASP.NET Core API, with the Data Protection keys in the `protection_keys` volume                      |
| `web`   | Caddy, without HTTPS, with the prebuilt SPA files; it is the only container with a port on your computer |

- **Compose decides the start order.** `init` starts when `db` is ready (`condition: service_healthy`), `api` only when `init` has finished without errors (`service_completed_successfully`), `web` when the API answers on `/health/ready`. That is why `docker compose ps -a` shows `init` as `Exited (0)`: it's normal, its job is done.
- **The rules are the production ones.** Migrations are applied by an explicit step, not by the API at startup. The `database` network is `internal`, and the `web` port is published only on `127.0.0.1`: the demo can't be reached from the local network. The main difference is that the API runs in the Development environment, the only one where `--seed-demo` works.
- **The data is imported only once.** If the database already has a restaurant or an administrator, `--seed-demo` does nothing and says so in the log: it never overwrites your changes. It imports everything in a single transaction, and the photos go through the same processing as real uploads (`MenuImages`).
- **The QR codes use the address you opened.** The demo frontend is built with an empty `VITE_PUBLIC_BASE_URL`, so the QR links take the browser's current origin, port included.
- **Online payment is off, but you can try it.** No demo restaurant has Stripe connected. The demo passes `Stripe__PublicOrigin=http://127.0.0.1:8080` to the API, the address Stripe sends customers back to after paying, so it only works with the default port 8080. Over HTTP no webhook is created: the hold is recorded when the customer returns to the order page (see "Trying online payment (Stripe sandbox)").

### Managing it

From the repository folder:

```bash
# Container status: -a also shows init, which has already finished
docker compose -f demo/compose.yaml ps -a
# The latest logs
docker compose -f demo/compose.yaml logs --tail 100 init api web
# Stop it: data, changed passwords and keys stay in the volumes
docker compose -f demo/compose.yaml down
# Start it again
docker compose -f demo/compose.yaml up -d
```

**Resetting it.** With `-v`, `down` also deletes the volumes of this Compose project (`tavoloflow-demo`): database and keys. On the next start `init` finds an empty database and imports the initial data again, with the original passwords. Other projects, including the development database of Part 2, are not touched.

```bash
docker compose -f demo/compose.yaml down -v
docker compose -f demo/compose.yaml up -d --build
```

After a reset, old logins and old table links no longer work: the QR tokens are new.

**Another port.** If 8080 is already taken:

```bash
DEMO_PORT=8081 docker compose -f demo/compose.yaml up -d --build
```

In PowerShell, set the variable first with `$env:DEMO_PORT = "8081"`, then run the same command.

### Changing the demo data

The data lives in [`demo/data/`](../../demo/data/): `restaurant.json`, `accounts.json`, `tables.json` and `menu.json`. The photos are in [`demo/images/`](../../demo/images/), as 640×640 WebP, and the prompts I generated them with are in `demo/image-prompts.json`. In `menu.json`, a dish’s `key` only links photos and option groups and is never shown; `itemCode` is the short code that menus, the kitchen and bills show before the name (R1, A3…). `optionGroups` lists the option groups; each one names in `items` the keys of the dishes that use it.

These files are copied into the `init` image at build time, so after a change you need `--build`. And they only apply to an empty database: to see them on a demo that already ran, you have to reset it. The seeder is strict: a JSON field it doesn't know makes the import fail, and the reason is in the `init` logs.

## Part 2: the development environment

### Requirements

| Tool         | Version                               | Used for                                                                   |
| ------------ | ------------------------------------- | -------------------------------------------------------------------------- |
| .NET SDK     | 10, at least 10.0.112 (`global.json`) | backend and tests                                                          |
| Node.js      | 24                                    | frontend; the tests run with Node's test runner, which executes TypeScript |
| Docker       | with Compose v2                       | the development database and the integration tests                         |
| Git and Bash |                                       | on Linux, macOS or WSL                                                     |

In my case: WSL2 with Ubuntu and Docker Desktop, with WSL integration enabled.

### 1. The database

```bash
# From the repository folder
cp .env.example .env
# Replace POSTGRES_PASSWORD with a password of your own
nano .env
docker compose up -d db
```

[`compose.yaml`](../../compose.yaml) starts only PostgreSQL 18, on port 5432 but only on `127.0.0.1`: it can't be seen from the local network. The data lives in the `postgres_data` volume of the `tavoloflow` Compose project.

The `.env` file is read only by Docker Compose, to create the database: the API doesn't read it. And, as in production, the password only counts when the volume is first created: if you change it later, PostgreSQL doesn't know.

### 2. Connecting the API to the database

```bash
# Install the repository's .NET tools, at the pinned versions: dotnet-ef and CSharpier
dotnet tool restore
# The connection string: database name, user and password the same as in .env
dotnet user-secrets set 'ConnectionStrings:Default' \
  'Host=localhost;Port=5432;Database=tavoloflow_dev;Username=tavoloflow;Password=YOUR_PASSWORD' \
  --project backend/TavoloFlow.Api
```

**User secrets** are .NET's way of keeping development secrets out of the repository. They end up in a JSON file in your user folder (`~/.microsoft/usersecrets/<UserSecretsId>/secrets.json`, where the ID is the one written in `TavoloFlow.Api.csproj`), and ASP.NET Core reads them only in the Development environment. `dotnet user-secrets list --project backend/TavoloFlow.Api` shows what you have set.

The repository contains no connection string: if it's missing, the API stops at startup with a message saying so. Instead of user secrets you can use an environment variable, `ConnectionStrings__Default`: in environment variable names, the double underscore replaces the colon.

### 3. Migrations

```bash
dotnet ef database update --project backend/TavoloFlow.Api
```

This creates the tables by applying the migrations in `backend/TavoloFlow.Api/Data/Migrations`. The API never applies them on its own at startup, not even in development: it is the same rule as in production (see ["Migrations"](self-hosting.md#migrations) in the self-hosting guide). When a `git pull` brings new migrations, run the command again.

### 4. Initial data

A freshly migrated database is empty: no restaurant, no account. To fill it you use the API program itself, which also works as a command-line tool ([`Operations/MaintenanceCommands.cs`](../../backend/TavoloFlow.Api/Operations/MaintenanceCommands.cs)): with an option like `--seed-demo` it runs that command and exits, without starting the server.

**The fastest way: the demo data.** The same command the `init` container uses also works on the development database:

```bash
# From the repository folder, on an empty database
Demo__DataPath="$PWD/demo" dotnet run --project backend/TavoloFlow.Api --launch-profile http -- --seed-demo
```

You get the same Demo Ramen as in Part 1, with the same accounts and passwords, the restaurant already active and ordering on: you can do the five-minute tour right away. `Demo__DataPath` tells the command where to find `data/` and `images/`, and the `http` profile sets the Development environment, the only one where the command works. If the database already has a restaurant or an administrator, it imports nothing and says so in the log.

**From scratch, as in production.** If you want to follow the real path of a new restaurant, create only the first platform administrator:

```bash
dotnet user-secrets set 'PlatformBootstrap:Username' 'admin' --project backend/TavoloFlow.Api
# 6 to 128 characters
dotnet user-secrets set 'PlatformBootstrap:Password' 'A_PASSWORD' --project backend/TavoloFlow.Api
dotnet run --project backend/TavoloFlow.Api --launch-profile http -- --seed-platform-admin
```

Then, with the app running (step 5):

1. sign in at `/platform/login`, tap **"New restaurant"** (just **"+"** on a phone) and create the restaurant with **"Create restaurant and two accounts"**; write down the two temporary passwords, which are shown only once;
2. the restaurant starts suspended: open it with **"Open the restaurant"** and activate it with **"Activate service"**, in the notice at the top of the page;
3. the owner signs in at `/staff/login`, changes the password and prepares the menu and the tables;
4. on **Floor**, the owner turns on **"QR ordering"**: reactivating the service doesn't turn ordering back on.

There is also `--seed-dev-accounts`, which creates a restaurant with an owner and a staff account from the `DevelopmentSeed:*` settings. But the restaurant starts suspended, and a platform administrator has to activate it, so you would still need `--seed-platform-admin` ([`accounts-platform.md`](../reference/accounts-platform.md)): the two ways above are more convenient.

### 5. Starting the API and the frontend

You need two terminals, both open in the repository folder.

```bash
# Terminal 1: the API on http://localhost:5093
dotnet run --project backend/TavoloFlow.Api --launch-profile http
```

```bash
# Terminal 2: the frontend on http://localhost:5173
cd frontend
# Only the first time, or when package-lock.json changes
npm ci
npm run dev
```

Then open <http://localhost:5173/staff/login>, or `/platform/login`.

- **The browser only talks to Vite.** Vite serves the frontend and, thanks to the proxy configured in [`vite.config.ts`](../../frontend/vite.config.ts), forwards everything starting with `/api` to the API on port 5093.
- **The frontend updates by itself, the backend doesn't.** Changes to the React code show up in the browser immediately (hot module replacement). After a backend change, instead, stop the API with Ctrl+C and start it again.
- **The ports are fixed.** `vite.config.ts` uses `strictPort`: if 5173 is taken, Vite stops with an error instead of silently picking another port. That way the address always stays the same, which matters for Part 4.

### Useful things

- **The API description.** In Development the API publishes the OpenAPI document of all the endpoints at <http://localhost:5093/openapi/v1.json>. To try requests by hand there is [`TavoloFlow.Api.http`](../../backend/TavoloFlow.Api/TavoloFlow.Api.http), which runs from Visual Studio, Rider or VS Code with the REST Client extension. Remember that every write needs a CSRF token (see ["Cookies, CSRF and same-origin"](development-notes.md#cookies-csrf-and-same-origin)).
- **The Data Protection keys.** In development `DataProtection:KeyRingPath` is not set, so ASP.NET Core keeps the keys in the user folder (on Linux and WSL in `~/.aspnet/DataProtection-Keys`). If you delete them, all logins and the codes of open tables stop working: it's the same reason they live on a volume in production.
- **A new migration.** After changing an entity or its configuration:

  ```bash
  dotnet ef migrations add NameOfTheChange --project backend/TavoloFlow.Api --output-dir Data/Migrations
  # Check that model and migrations match: no pending changes must remain
  dotnet ef migrations has-pending-model-changes --project backend/TavoloFlow.Api
  dotnet ef database update --project backend/TavoloFlow.Api
  ```

- **Starting over.** `docker compose down -v` deletes the development database volume, and only that one: the demo has its own Compose project. Then start again from `docker compose up -d db` and step 3.
- **The PWA.** With `npm run dev` the service worker is not registered, so it doesn't interfere with hot reloading. To try the installation and the offline page you need a build: `npm run build && npm run preview`, on <http://localhost:4173>, with the API running (details in [`pwa.md`](../reference/pwa.md)).
- **Push notifications.** They are off in development, and in the demo too: without a key the API doesn't offer them and Home doesn't show the "Lock-screen notifications" section. To try them, add the key and a contact to the local secrets and restart the API:

  ```bash
  dotnet user-secrets set 'WebPush:PrivateKey' "$(openssl rand -hex 32)" --project backend/TavoloFlow.Api
  dotnet user-secrets set 'WebPush:Subject' 'mailto:you@example.com' --project backend/TavoloFlow.Api
  ```

  Both are needed: with only one the API doesn't start. Notifications go through the service worker, so here too you need the build (`npm run build && npm run preview`). In Chrome on the computer open <http://localhost:4173/staff>, turn notifications on from Home, put the browser in the background and place an online order from another window (first turn online ordering on as in "Trying online ordering"): "New online order #N" must arrive. The push services are real (Google for Chrome), so the computer must be online.

- **Push recovery checks.** With push configured and enabled in a production/preview build, simulate a failed subscription PUT: Home must show failure, not “on”. Restore the network and return to the app: registration must recover without another permission prompt. A failed device deletion during logout must leave you signed in with retry available. After successful logout, a new order must notify only the remaining devices; signing in again restores this device. Already-sent notifications may still arrive.

### Trying Turnstile in development

Development and Demo disable Turnstile by default and need no Cloudflare account. To test verification, stop the running API with `Ctrl+C` in its terminal, then run the following **from the repository root on your computer**:

```bash
Turnstile__Enabled=true \
Turnstile__SiteKey=1x00000000000000000000AA \
Turnstile__SecretKey=1x0000000000000000000000000000000AA \
dotnet run --project backend/TavoloFlow.Api --launch-profile http
```

This is Bash / WSL syntax: the `\` at the end of each line continues the command, with no spaces after it. These variables apply only to this API process and are not written to a file; the `http` launch profile uses Development. Keep Vite running normally in another terminal. No keys belong in `frontend/.env.local`; reload the online ordering page to read the public settings.

This pair of [official test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) always passes. It requires internet but works on localhost and local-network phones without `Turnstile__Hostname`. **Test keys are forbidden in production**, and they do not demonstrate bot protection. The server’s `TURNSTILE_*` names are for production Compose; running the API directly uses the double-underscore `Turnstile__*` names shown above.

The widget appears only at confirmation or recovery of an uncertain submission. Use the corresponding keys from the official test table to simulate failure, interaction or a spent token; restart the API after changes, then reload the customer page. Only recognised test-key pairs in Development accept the official `example.com` response without action/cdata; real keys always check hostname, action and request binding. Real keys in development also require `Turnstile__Hostname` and the actual hostname authorised in the dashboard. Keep real Secret keys in local secrets or protected environment configuration, never Git.

Check the following in a test restaurant:

1. Browsing `/r/{slug}`, the privacy page or `/o/{token}` does not load the widget. It appears only after adding dishes and entering confirmation; submission stays disabled until verification completes.
2. Wait for the proof to expire or simulate verification failure: the old proof must no longer authorise submission. If the widget refreshes automatically, wait for the new verification to complete. A server-side rejection preserves cart and form fields and creates no new order or notification. The proof stays in memory and never enters the intent in `sessionStorage`.
3. Use browser developer tools to block `https://challenges.cloudflare.com/*`, then re-enter confirmation: verification must show as unavailable, offering retry or a call to the restaurant while keeping the cart. Unblock the requests and select “Retry verification” to recover, without automatically placing an order.
4. Simulate a lost submission response: the page must retain the unknown intent and use only GET for automatic recovery. Manual “Send again” also starts with GET; a found order needs no new verification, and only a not-found-yet result allows the same ID and content to be resent with a fresh proof. Verification failure or unavailability must not clear an already unknown intent; do not create another order instead of checking.
5. At 360px, switch between Chinese, Italian and English and check that buttons, notices and phone actions do not overflow. After changing language or entering confirmation for another request, callbacks from the old widget must not enable submission.

Integration tests use a mock service for success, failure, timeout, binding mismatch, repeated submission and concurrent recovery. They need no real Cloudflare keys or calls to the verifier; database tests still require Docker. To run them separately from the repository root:

```bash
dotnet test TavoloFlow.slnx --filter 'FullyQualifiedName~OnlineVerificationTests'
```

After testing, press `Ctrl+C` to stop the API. To continue development without verification, explicitly disable it when starting normally:

```bash
Turnstile__Enabled=false dotnet run --project backend/TavoloFlow.Api --launch-profile http
```

Reload the customer page; the widget should no longer load. Real production keys and the existing VPS upgrade procedure are covered in the [self-hosting guide](self-hosting.md#first-upgrade-to-a-version-with-turnstile). Local tests do not replace acceptance testing on the real domain after deployment.

[360px example: the app notice when the provider is unavailable](../images/online-verification-en.webp) (mocked SDK; this does not depict the Cloudflare widget).

### Trying automatic delivery quotes

Without a Geoapify key, automatic quotes are off, as in the demo: at checkout delivery shows the price list of bands and whoever accepts picks the band. To try them you need a free [Geoapify](https://www.geoapify.com/) key (**My projects → API keys**). Put it in the local secrets and restart the API:

```bash
dotnet user-secrets set 'Geoapify:ApiKey' 'YOUR_KEY' --project backend/TavoloFlow.Api
```

Then set up delivery as in "Trying online ordering", but with the coordinates of a real point, which the administrator pastes on the restaurant's page: on a computer, right-click the point in Google Maps and click the coordinates at the top of the menu to copy them (the phone app doesn't make them easy to copy). As owner, add a few bands, for example 3, 6 and 10 km. At checkout choose **"Delivery"** and type a real address with the house number, then tap **"Calculate delivery fee"**: "Delivery to … · fee …" appears, and the total includes delivery. An address beyond the last band is outside the area; one without a house number or misspelled shows the price list, and the order can still be sent. In the staff area, an order with a quote shows fee and distance, with no band to pick.

Each quote uses two credits of the free plan, which has 3,000 a day. The integration tests use none: a mocked service answers instead of Geoapify, and the test host ignores the key in the local secrets. To run them on their own, from the repository root:

```bash
dotnet test TavoloFlow.slnx --filter 'FullyQualifiedName~OnlineDeliveryQuoteTests'
```

To turn quotes off again, remove the key and restart the API:

```bash
dotnet user-secrets remove 'Geoapify:ApiKey' --project backend/TavoloFlow.Api
```

### Trying online payment (Stripe sandbox)

Online payment uses each restaurant's own Stripe account. Locally a free Stripe account is enough: its **sandbox** moves no real money. In the sandbox Dashboard open **API keys → Create secret key**, choose building your own integration and then custom permissions, set Checkout Sessions, Payment Intents, Charges and Refunds and Webhook Endpoints to Write and leave the rest at None. The key starts with `rk_test_`.

As the administrator, on the development restaurant's page open **"Online payment" → "Connect"** and paste the key. The section shows "Connected · test mode" and, for the webhook, "Not created": that is expected, because Stripe cannot reach `localhost`. The restaurant needs online ordering on, as in "Trying online ordering". Then, in the same section, next to **"Customer payment"** tap **"Edit"**, choose **"Both"**, tap **"Save"** and confirm.

On the customer page, at checkout choose **"Pay online"** and tap **"Pay …"**. On Stripe's page use the test card `4242 4242 4242 4242`, or `4000 0025 0000 3155` to try 3D Secure, with any future expiry and any CVC; Stripe also asks for an email and a name. Back on the order page, the browser asks the server to check the payment, and the server records the hold: that is why the round works without a webhook too. Staff see the order with the "Paid" badge and charge it by accepting. A rejected order is released within about a minute; one closed after cancelling a dish refunds that dish.

To try the webhook as well you need the [Stripe CLI](https://docs.stripe.com/stripe-cli). After `stripe login`, once:

```bash
dotnet user-secrets set 'Stripe:DevelopmentWebhookSecret' "$(stripe listen --print-secret)" --project backend/TavoloFlow.Api
```

Then, next to the API started with the `http` profile, forward the events to the restaurant; its ID is in the address of its page in the administrator area:

```bash
stripe listen --events checkout.session.completed --forward-to http://localhost:5093/api/webhooks/stripe/RESTAURANT_ID
```

Now, if you pay and close the tab without returning to the order page, the order still appears to staff after a few seconds. The CLI's secret stays the same from one run to the next; the API uses it only in Development and only for restaurants without a stored webhook.

The integration tests never call Stripe: a fake service takes its place. To run only the payment ones:

```bash
dotnet test TavoloFlow.slnx --filter 'FullyQualifiedName~Stripe|FullyQualifiedName~Payment'
```

To finish, end or let the test orders expire and tap **"Disconnect"**: while a payment is left to settle, disconnecting is refused, and an abandoned payment page counts until 35 minutes after submission. Holds left in a sandbox expire on their own after seven days.

## Part 3: tests and checks

### Backend

```bash
# All the tests: Docker must be running
dotnet test TavoloFlow.slnx
# A single test class (add .MethodName for a single test)
dotnet test TavoloFlow.slnx --filter "FullyQualifiedName~KitchenTests"
# C# code formatting
dotnet csharpier check .
```

The suite includes pure tests without a database, such as `PasswordPolicyTests` and `SubscriptionSummaryTests`, and integration tests. Each class with `PostgreSqlFixture` starts its own throwaway PostgreSQL with Testcontainers (`postgres:18-alpine`) and applies the real migrations to it. HTTP tests use `WebApplicationFactory` to call the API; data-layer tests use the `DbContext` directly. Tests touch neither the development database nor the demo one. The full command requires Docker; the first integration test run downloads the PostgreSQL image.

`dotnet csharpier format .` fixes the formatting with CSharpier, the C# equivalent of Prettier, with the same line width (100 characters, in `.csharpierrc.json`). The EF Core migrations are excluded in `.csharpierignore`, because they are generated code. In VS Code, with the CSharpier extension, C# files are formatted on every save (`.vscode/settings.json`).

### Frontend

```bash
cd frontend
# Tests of the pure logic
node --test --test-isolation=none tests/*.test.ts
# Production build and type checking
npm run build
# Lint and formatting
npm run lint
npm run format:check
```

The frontend has no test framework for React components. The logic worth testing (cart rules, order recovery, languages, themes…) lives in pure modules, such as the features' `state.ts` files and some files in `lib/`, and Node 24's built-in test runner runs it directly, stripping the TypeScript types on the fly. That's why those modules import each other with relative paths and the `.ts` extension, instead of the `@/` alias.

`npm run build` runs `vite build && tsc -b`: first Vite regenerates `src/routeTree.gen.ts`, TanStack Router's route tree, and builds; then TypeScript checks the types, routes included. If you add a route, `routeTree.gen.ts` goes into the commit too. `npm run format` fixes the formatting with Prettier.

### The release package

The production installation can also be tried locally, with the smoke test described in the self-hosting guide (["Building the release package"](self-hosting.md#3-building-the-release-package)).

## Part 4: testing from a phone

The moment a guest scans the QR code can only really be tested with a phone. But none of the setups seen so far can be reached from a phone:

- on the phone, `localhost` is the phone itself, not your computer;
- Vite listens only on `localhost` (`host: "localhost"` in `vite.config.ts`), and the demo publishes its port only on `127.0.0.1`;
- if you use WSL2 in NAT mode, the default, Linux also has its own internal address (`172.x.x.x`) that can't be seen from the Wi-Fi: only the Windows one can.

So from a phone you use the development environment. On Linux and macOS two changes are enough: Vite has to listen on all network interfaces, and the QR codes have to contain the computer's address. WSL needs a third: Windows has to forward the port to Linux (step 3, which you skip on Linux and macOS).

With WSL, this is the path of a request from the phone; on Linux and macOS there is no Windows hop:

```mermaid
flowchart LR
  T["Phone<br>same Wi-Fi network"] -->|"http://WINDOWS-IP:5173"| W["Windows<br>port forwarding and firewall"]
  W -->|"WSL-IP:5173"| V["Vite in WSL<br>--host 0.0.0.0"]
  V -->|"proxy /api/*"| A["API<br>localhost:5093"]
```

The API stays on `localhost`: the phone only talks to Vite, which forwards `/api` to it as usual.

### 1. The computer's address

Phone and computer have to be on the same Wi-Fi network. You need the computer's address on that network, the one the phone will use:

- **on Linux:** `hostname -I`;
- **on macOS:** `ipconfig getifaddr en0`, if you are on Wi-Fi;
- **on WSL:** the **Windows** address, not the Linux one: in PowerShell `ipconfig`, under "IPv4 Address" of the Wi-Fi adapter.

In the commands below it is `192.168.1.36`.

### 2. Vite and the QR address

In `frontend/.env.local`, a file ignored by Git (the template is `frontend/.env.example`):

```dotenv
VITE_PUBLIC_BASE_URL=http://192.168.1.36:5173
```

Then start Vite on all interfaces:

```bash
cd frontend
npm run dev -- --host 0.0.0.0
```

Without `VITE_PUBLIC_BASE_URL`, the QR codes use the address of the page you generate them from, that is `localhost`, and the phone wouldn't know where to go: the interface warns about it with "This link uses a local address that phones can't reach". The same goes for the online ordering link and QR code, in Online ordering settings. Vite reads the variable at startup and writes it into the frontend code. When you save `.env.local` it restarts by itself, but the open page has to be reloaded.

### 3. WSL only: port forwarding and firewall

On Linux and macOS skip this step: Vite runs directly on the computer, which already has the Wi-Fi address. If the phone can't connect, at most you need to open port 5173 in the system firewall: for example `sudo ufw allow 5173/tcp` on Ubuntu, if you use ufw; on macOS just allow incoming connections to `node` when the system asks.

On WSL you need three things.

**The network profile.** In the Windows settings for your Wi-Fi network, choose the **Private** profile: the firewall rule below applies only to private networks.

**The WSL IP.** In the WSL terminal `hostname -I`, or the `Network` line Vite prints at startup with `--host`. In the commands it is `172.28.94.85`. It usually changes every time Windows or WSL restarts.

**Port forwarding.** In PowerShell **as administrator**, with your addresses:

```powershell
$tavoloWindowsIp = "192.168.1.36"
$tavoloWslIp = "172.28.94.85"
# Only if a forwarding for this address already exists, for example to the old WSL IP
netsh interface portproxy delete v4tov4 listenaddress=$tavoloWindowsIp listenport=5173
# Connections to Windows on port 5173 go to WSL on port 5173
netsh interface portproxy add v4tov4 listenaddress=$tavoloWindowsIp listenport=5173 connectaddress=$tavoloWslIp connectport=5173
```

Since the WSL IP changes, after a restart the forwarding has to be redone, with `delete` and then `add` with the new address. `netsh interface portproxy show v4tov4` shows the active forwardings.

**The firewall rule.** Again as administrator, once:

```powershell
New-NetFirewallRule -DisplayName "TavoloFlow Dev 5173" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5173 -Profile Private -RemoteAddress LocalSubnet
```

The rule opens port 5173 only on private networks and only to devices on the same subnet: to the phone yes, to the rest of the internet no.

### 4. The test

1. On the computer open `http://localhost:5173/staff/login`, sign in as the owner (with the demo data everything is ready) and open a table on **Floor**.
2. In **Tables & QR** tap **"QR"** on the same table: the link under the QR code must start with `http://192.168.1.36:5173`.
3. Scan the QR code with the phone, enter the table code and send an order. If you want to start over without old cookies, open the link in a private window.
4. If you turned online ordering on, scan the QR code in Online ordering settings with the phone too, and try a pickup order.

### What you cannot test this way

An address like `http://192.168.1.36:5173` is not HTTPS, so to the phone's browser it is not a secure context. Some browser features require one:

- **installing the PWA** and the service worker, and so **push notifications** too;
- **keep-screen-on** in Kitchen and Pass (Screen Wake Lock);
- **automatic copying** of links and codes: the app notices and asks you to copy them by hand.

Everything else works. For example, order IDs are generated with `crypto.getRandomValues` precisely because, unlike `crypto.randomUUID`, it also works without HTTPS ([`lib/ids.ts`](../../frontend/src/lib/ids.ts)).

Online payment does work, with one catch: after paying, Stripe sends the customer back to `Stripe:PublicOrigin`, which in development is `http://localhost:5173` and does not exist on the phone. To pay from the phone, start the API with your IP, for example `Stripe__PublicOrigin=http://192.168.1.36:5173 dotnet run --project backend/TavoloFlow.Api --launch-profile http`: Stripe also accepts a plain HTTP address on the local network.

To try the PWA on an Android phone there is a trick: with USB debugging and the port forwarding of `chrome://inspect`, the phone opens `localhost:4173` of the preview build, and `localhost` counts as a secure context (see [`pwa.md`](../reference/pwa.md)). That way you can also try push notifications with the phone locked, with the key configured as in "Useful things". For iPhone, which offers notifications only to the app added to the Home Screen, and for the final test, you need the real HTTPS of [self-hosting](self-hosting.md).

### Cleanup

When you no longer need it, remove `VITE_PUBLIC_BASE_URL` from `frontend/.env.local`, so QR codes generated in development go back to using the page's address.

On WSL, also remove the forwarding and the firewall rule, from PowerShell as administrator:

```powershell
# In a new session the variable no longer exists: set it again
$tavoloWindowsIp = "192.168.1.36"
netsh interface portproxy delete v4tov4 listenaddress=$tavoloWindowsIp listenport=5173
Remove-NetFirewallRule -DisplayName "TavoloFlow Dev 5173"
```

## Common problems

| What happens                                                            | What to check                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| In WSL, `docker` says "permission denied" or can't find the server      | Docker Desktop is running, and its settings have integration with your WSL distribution enabled                                                                                                                                            |
| The demo doesn't answer, `init` is not `Exited (0)`                     | `docker compose -f demo/compose.yaml logs init`                                                                                                                                                                                            |
| Port 8080 is taken                                                      | `DEMO_PORT`, see "Managing it"                                                                                                                                                                                                             |
| Vite stops: port 5173 is taken                                          | another `npm run dev` still open; with `strictPort` Vite doesn't pick another port                                                                                                                                                         |
| The API doesn't start and asks for `ConnectionStrings:Default`          | the connection string in the user secrets (step 2) or in the `ConnectionStrings__Default` variable                                                                                                                                         |
| The API can't connect to PostgreSQL because of the password             | the password in the user secrets must be the one of the `.env` the volume was created with; if you changed `.env` later, put the old one back or recreate the volume with `docker compose down -v` (deletes the data)                      |
| Errors about tables or columns that don't exist                         | `dotnet ef database update` after the latest `git pull`                                                                                                                                                                                    |
| `--seed-demo` says the database already contains data                   | it only imports into an empty database: use the data you have or recreate the volume                                                                                                                                                       |
| Constant logouts, CSRF errors                                           | demo and development both open from `localhost`: open the demo from `127.0.0.1`                                                                                                                                                            |
| Floor shows "The restaurant's service isn't active yet or is suspended" | the restaurant is suspended: the administrator activates it with "Activate service"                                                                                                                                                        |
| No "Online" tab, and Home has no "Online ordering settings"             | the restaurant doesn't have online ordering: the administrator sets the link and then turns on "Online ordering" in Features (see "Trying online ordering")                                                                                |
| At checkout delivery always shows the price list instead of the fee | Check the `Geoapify:ApiKey` key in the local secrets (then restart the API), the restaurant's location and bands, and that the address has a house number. If Geoapify answers with an error, the API logs show the HTTP status. |
| Paid with the test card, but staff do not see the order | Go back to the order page: it checks the payment by itself. To avoid going back, run `stripe listen` as in "Trying online payment (Stripe sandbox)". If the online choices of "Customer payment" on the restaurant's page are disabled, Stripe is not connected yet. |
| The online ordering page only lets customers browse the menu            | the status in Online ordering settings says why: phone or hours missing, paused, outside hours or too many waiting orders; hours follow the restaurant's time zone                                                                         |
| Verification enabled, but no widget at confirmation | Check that settings reach the API process as `Turnstile__*`, rather than only being written to the root `.env` or frontend settings. Restart the API and reload the customer page. Development and Demo disable verification by default. |
| API reports invalid Turnstile configuration, or test verification keeps failing | Check that test keys match the intended types in the official table and that the environment is Development. Real keys also require `Turnstile__Hostname` matching the browser’s hostname and dashboard settings. |
| Widget cannot load, or submission reports verification unavailable | Both browser and API need access to Cloudflare; check the network and blocking extensions. Query an unknown order with GET first, retaining the original intent. See the self-hosting guide for production troubleshooting. |
| The guest sees the menu but can't order                                 | ordering is paused: on Floor, "QR ordering"                                                                                                                                                                                                |
| The QR codes contain `localhost`                                        | `VITE_PUBLIC_BASE_URL` in `frontend/.env.local`, then reload the page (Vite restarts by itself)                                                                                                                                            |
| The phone doesn't open the page                                         | same Wi-Fi network and Vite started with `--host 0.0.0.0`; on Linux and macOS the system firewall; on WSL private network profile, firewall rule and WSL IP still equal to the port forwarding's (`netsh interface portproxy show v4tov4`) |
