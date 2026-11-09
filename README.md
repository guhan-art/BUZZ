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

---

## Run BUZZ as a web app

From the project root, install dependencies once and start BUZZ:

```powershell
npm.cmd run setup
npm.cmd run web
```

Open **http://localhost:5000**. On macOS/Linux, use `npm` in place of
`npm.cmd`. On Windows, `.\start-app.ps1` installs missing dependencies and
starts the web app.

The web app, API, and live tracking WebSocket share one address. BUZZ stores
buses, stops, accounts, and locations in `backend/prisma/buzz.sqlite`, which is
created automatically. Set `ADMIN_PASSWORD` in `backend/.env` before the first
start to choose the initial password. For a fresh local database without that
setting, the first startup prints a generated password.

After a build, `npm start` serves it immediately. Run `npm run web` again after
changing frontend code to rebuild and start. Use `npm run web:dev` for Expo hot
reload with the server running separately. The browser can install BUZZ from
its install prompt on a supported browser over HTTPS or localhost.

See [DEPLOYMENT.md](DEPLOYMENT.md) for one-service hosting and how to import
existing MySQL data.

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

## 🚀 Deployment

The deployment guide covers single-service hosting, persistent storage, and
moving records from MySQL.

👉 **See [DEPLOYMENT.md](DEPLOYMENT.md) for full instructions.**

---

## 📄 License

This project is proprietary. See the [LICENSE](license.md) file for details.
