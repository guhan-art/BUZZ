# 🚍 BUZZ — Smart Campus Bus Tracker

A real-time bus tracking app built for Universities. Students can view bus routes, track buses live on a map, and receive admin announcements. Drivers share their live GPS location. Admins manage buses, drivers, stops, and broadcast announcements — all from a password-protected panel.

---

## ✨ Features

- **View Buses** — Browse all campus buses with routes, stops, departure times, and live tracking status
- **Live Map** — See your location and buses on a Google Maps-powered map
- **Bus Details** — Tap any bus to see full route details and stop coordinates
- **Driver Login** — Drivers log in with their phone number and share live GPS every 5 seconds
- **Admin Panel** — Secure, JWT-protected panel to:
  - Add, edit, delete buses and stops
  - Add, edit, delete drivers and toggle active status
  - Set announcements for all buses or individual buses
- **Announcements** — Admin comments appear under each bus card in the bus list
- **Search & Favorites** — Search buses by name, route or stop; star favorites to pin them to the top (saved on the device)
- **Live map on web** — Interactive OpenStreetMap-based map (no API key) with stops, route line and the live bus marker; native apps keep Google Maps
- **Help & Feedback** — Anyone can report an issue or suggest an improvement; admins review, resolve and delete it from the Command Center
- **Departure times** — Set per bus from the admin panel

---

## Web App For Android (Installable)

This project now supports installable PWA behavior on Android:

- Users can open the web app in Chrome and tap **Install** (or **Add to Home screen**)
- A service worker caches the app shell for faster repeat loads
- A web install banner appears when install is available

### 1) Run Locally (Web)

```bash
npm install
npm run web
```

### 2) Build Web Bundle

```bash
npm run web:build
```

This exports static files into the `dist` folder.

### 3) Set Production Backend URL

Set this env var before building/deploying web:

```bash
EXPO_PUBLIC_API_BASE_URL=https://your-backend-domain.com
```

If this variable is not set:

- Local web uses `http://localhost:5000`
- Deployed web uses the same origin as the website domain

### 4) Deploy The Web App

Deploy the `dist` folder to any static host (Netlify, Vercel static hosting, Firebase Hosting, Cloudflare Pages, etc.) over HTTPS.

### 5) Android Installation Flow

1. Open the deployed URL in Android Chrome
2. Tap the install prompt shown by the app (or browser menu)
3. BUZZ is added to the home screen and launches fullscreen

---

## Android APK Build (Optional)

If you also want a directly downloadable Android APK file:

```bash
npm run android:apk
```

This uses EAS Build profile `apk` from `eas.json`.

---

## 🔒 Security Architecture

- **JWT Authentication:** Admin and Driver endpoints are secured using JSON Web Tokens.
- **Role-based Access:** Drivers can only update locations for their assigned buses.
- **Environment Variables:** All secrets (Database URL, JWT Secret, Admin Passwords) are stored securely in `.env` files (not committed to version control).
- **Password Hashing:** Passwords are fully hashed using `bcrypt` before storage.

---

## 🧑‍💻 Local Development

Requirements: Node 20+, a MySQL database.

```bash
# 1. Backend
cd backend
cp .env.example .env        # fill in DATABASE_URL and ADMIN_PASSWORD
npm install
npx prisma generate
npx prisma db push          # creates/updates tables
npm run seed                # OPTIONAL: demo data (wipes existing data!)
npm run dev                 # http://localhost:5000

# 2. Web app (new terminal, project root)
npm install
npm run web
```

## 🚀 Deployment (single service)

The backend serves the exported web app, so one service hosts everything:

```bash
npm run web:build           # exports the web app to ./dist
cd backend && npm start     # serves API + WebSocket + web app on one port
```

`render.yaml` does exactly this on Render. Set these environment variables:

| Variable | Required in production | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | MySQL connection string |
| `ADMIN_PASSWORD` | yes | Initial admin password (min 8 chars; change it later in the admin panel) |
| `JWT_SECRET` | yes | Signs login tokens (Render generates one automatically) |
| `CORS_ORIGIN` | no | Comma-separated allowed origins; leave blank for same-origin hosting |

In production the server refuses to start if a required variable is missing — there are no built-in default passwords or secrets.

See [DEPLOYMENT.md](https://github.com/guhan-art/BUZZ/blob/main/DEPLOYMENT.md) for the keep-alive setup and Android APK build.

---

## 📄 License

This project is proprietary. See the [LICENSE](license.md) file for details.
