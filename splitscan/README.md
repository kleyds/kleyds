# SplitScan

Split a bill by **assigning individual line items** to whoever actually ordered them — then see exactly **who owes whom**, across multiple receipts and multiple events.

- 📷 Snap a receipt (printed **or** handwritten karinderia slip) — **GPT-4o mini** pre-fills the items. The scan is always a starting point; everything is editable, and manual entry works with zero scan.
- 🧮 Per-item assignment with free-editable per-person percentages.
- 💸 One payer per receipt; the app nets everyone down to the minimal set of "A pays B ₱X" transfers (Splitwise-style settle-up), per event **and** globally.
- ₱ PHP only, tax-inclusive prices, **all money stored as integer centavos** — every total reconciles to the centavo.

```
splitscan/
  app/      Expo (React Native) mobile app — iOS + Android from one codebase
  server/   Node.js + Express + PostgreSQL (Prisma) + OpenAI scanning
```

The OpenAI API key lives **only on the server**. The phone uploads a photo to your backend; the backend calls OpenAI and returns structured JSON.

---

## Never touched React Native? Read this first

You write the app in TypeScript/React (you already know this from Vue/JS — components, props, state). Instead of `<div>` you use `<View>`, instead of `<p>`/`<span>` you use `<Text>`. **Expo** is the toolchain that builds and runs it. During development you do **not** compile anything native:

1. You run a dev server on your computer (`npx expo start`).
2. You install the **Expo Go** app on your phone (App Store / Play Store).
3. You scan the QR code in the terminal — your app loads inside Expo Go, hot-reloads on save.

Only when you want a real installable binary (APK / App Store build) do you use **EAS Build**, which compiles in Expo's cloud — no Mac, Xcode or Android Studio needed.

---

## 1. Prerequisites

- **Node.js 20+** on the server machine and your dev machine.
- **PostgreSQL 13+** (you already run one — we'll add a dedicated database, no shared tables).
- An **OpenAI API key** (platform.openai.com → API keys).
- A phone with **Expo Go** installed, on the **same Wi-Fi network** as your dev machine.

## 2. Set up the database

Create a dedicated database and user on your existing Postgres instance:

```sql
-- as the postgres superuser (e.g. sudo -u postgres psql)
CREATE USER splitscan WITH PASSWORD 'pick-a-strong-password';
CREATE DATABASE splitscan OWNER splitscan;
```

## 3. Set up the server

```bash
cd splitscan/server
npm install

cp .env.example .env
# Edit .env:
#   DATABASE_URL    -> the user/password/db from step 2
#   OPENAI_API_KEY  -> your key
#   JWT_*_SECRET    -> two different outputs of: openssl rand -hex 32
#   PUBLIC_BASE_URL -> http://<your-LAN-IP>:4000 for dev (see step 4 note)

# Create the tables (Prisma reads prisma/schema.prisma and generates SQL migrations):
npx prisma migrate dev --name init

# Run the unit tests for the money engine:
npm test

# Start the dev server (auto-restarts on save):
npm run dev
```

Check it's alive: `curl http://localhost:4000/health` → `{"ok":true}`.

**Production on your Ubuntu server:** `npm run build && npm run prisma:deploy && npm start` (put it behind your existing reverse proxy / pm2 / systemd as you prefer). `PUBLIC_BASE_URL` must be the URL the phone can reach, since receipt image links are built from it.

## 4. Set up the app

```bash
cd splitscan/app
npm install
```

Tell the app where your server is. Create `splitscan/app/.env`:

```bash
# Your computer's LAN IP — NOT localhost. On the phone, "localhost" is the phone.
# Find it with: ip addr (Linux) / ipconfig (Windows) / ifconfig (macOS)
EXPO_PUBLIC_API_URL=http://192.168.1.10:4000
```

Then start it:

```bash
npx expo start
```

Scan the QR code with your phone (Android: Expo Go app scans it; iOS: the Camera app). The app opens → register your owner account → add People → create an Event → Add Receipt → scan or enter manually → assign items → Settle Up.

> If versions ever drift after an Expo upgrade, `npx expo install --fix` aligns every Expo package to compatible versions, and `npx expo-doctor` diagnoses setup issues.

## 5. Store builds with EAS (when you're ready)

```bash
npm install -g eas-cli
eas login                 # free Expo account
cd splitscan/app
eas build:configure       # one-time, creates eas.json
eas build -p android --profile preview   # installable APK to share/sideload
eas build -p ios          # needs an Apple Developer account ($99/yr)
```

Builds run in Expo's cloud; you get a download link. For store submission later: `eas submit`.

---

## How the money math works (server/src/lib/money.ts)

Everything is **integer centavos**. For each line item, each included person's share is `amount × percent`, floored, and the leftover centavos go one at a time to the largest fractional remainders (ties broken by person id) — so the per-person amounts **always sum exactly** to the item price. Receipt-level adjustments (service charge, delivery fee, discounts as negatives) are distributed proportionally to each person's item subtotal with the same exact-reconciliation rule. Each non-payer then owes the payer their receipt total; debts are netted per person (per event and globally) and reduced to a minimal transfer list with the greedy largest-creditor/largest-debtor algorithm.

Notes:

- Equal splits are stored with 3 decimals (3 people → 33.333% each = 99.999%). The validator allows ±0.05% so legitimate equal splits pass while real mistakes (50% + 40%) are flagged red.
- The scanned-vs-printed total check allows ±₱0.02 of rounding noise and **never auto-corrects** — mismatches show a red banner for you to resolve.
- The app shows a live per-person preview while editing that mirrors the server algorithm exactly (property-tested against it).

## API quick reference

All under `/api`, JSON in/out, `Authorization: Bearer <accessToken>` everywhere except `/api/auth/*`. Money fields come as both `amountCents` (integer) and `amountDisplay` (`"₱123.45"`).

```
POST   /api/auth/register | login | refresh | logout
GET    /api/people                 POST /api/people        PATCH /api/people/:id
GET    /api/events                 POST /api/events
GET    /api/events/:id             (includes computed balances + settle-up)
PATCH  /api/events/:id             DELETE /api/events/:id
GET    /api/events/:id/balances
POST   /api/receipts/scan          multipart: image + eventId -> editable draft (NOT persisted)
POST   /api/receipts               GET/PATCH/DELETE /api/receipts/:id
GET    /api/balances               global settle-up across all events
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| App says "Network request failed" | `EXPO_PUBLIC_API_URL` must be your computer's LAN IP, phone on the same Wi-Fi, server running, port 4000 open in the firewall (`sudo ufw allow 4000`). |
| `prisma migrate dev` can't connect | Check `DATABASE_URL`, and that Postgres allows password auth for the `splitscan` user (`pg_hba.conf`). |
| Scan returns no items | Blurry/dark photo, or OpenAI hiccup — the app drops you into the same editor to enter items manually. Check the server logs for the underlying error. |
| Receipt images 404 | `PUBLIC_BASE_URL` must be reachable *from the phone*; images are served from the server's `uploads/` directory at `/uploads/...`. |
| Session expired loops | Server `JWT_*_SECRET` changed — log in again. |

## Out of scope (for now)

Payments/GCash, multi-currency, participant logins, analytics/exports — by design. The output is "who owes whom"; settling is up to you.
