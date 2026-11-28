const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

if (!process.env.DATABASE_URL) {
  const user = process.env.DB_USER || "root";
  const password = process.env.DB_PASSWORD || "";
  const host = process.env.DB_HOST || "127.0.0.1";
  const port = process.env.DB_PORT || "3306";
  const dbName = process.env.DB_NAME || "bus_tracking";
  process.env.DATABASE_URL = `mysql://${user}:${password}@${host}:${port}/${dbName}`;
  console.warn(
    "⚠ DATABASE_URL not set. Using DB_* fallback connection values.",
  );
}

const express = require("express");
const cors = require("cors");
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const os = require("os");
const http = require("http");
const { WebSocketServer } = require("ws");
const jwt = require("jsonwebtoken");
const { requireAdmin, requireDriver, JWT_SECRET } = require('./middleware/auth.middleware.js');

const app = express();
const prisma = new PrismaClient();
const PORT = Number(process.env.PORT) || 5000;
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const MIN_ADMIN_PASSWORD_LENGTH = 8;
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
const busSubscribers = new Map();

// Fail fast in production if secrets are missing — never run with defaults.
if (IS_PRODUCTION) {
  const missing = ["JWT_SECRET", "ADMIN_PASSWORD", "DATABASE_URL"].filter(
    (key) => !(process.env[key] || "").trim(),
  );
  if (missing.length > 0) {
    console.error(
      `❌ Missing required environment variables in production: ${missing.join(", ")}`,
    );
    process.exit(1);
  }
}

// Render/Heroku-style reverse proxies: needed so rate limiting sees real IPs.
app.set("trust proxy", 1);
app.disable("x-powered-by");

// CORS: set CORS_ORIGIN to a comma-separated allow-list in production.
// When unset, all origins are allowed (fine for local dev and same-origin hosting).
const allowedOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
app.use(
  cors(
    allowedOrigins.length > 0
      ? {
          origin(origin, callback) {
            // Same-origin / non-browser requests have no Origin header.
            if (!origin || allowedOrigins.includes(origin)) {
              return callback(null, true);
            }
            return callback(null, false);
          },
        }
      : undefined,
  ),
);

// Basic security headers (no extra dependency needed).
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "geolocation=(self), camera=(), microphone=()",
  );
  if (IS_PRODUCTION) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=15552000; includeSubDomains",
    );
  }
  next();
});

app.use(express.json({ limit: "50kb" }));

// Rate limiting for login endpoints
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per window
  message: { error: "Too many login attempts, try again later" },
});

// Rate limiting for public write endpoints (feedback)
const publicWriteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  message: { error: "Too many submissions, please try again later" },
});

function addBusSubscriber(busId, socket) {
  if (!busSubscribers.has(busId)) {
    busSubscribers.set(busId, new Set());
  }
  busSubscribers.get(busId).add(socket);
}

function removeBusSubscriber(busId, socket) {
  const subscribers = busSubscribers.get(busId);
  if (!subscribers) return;
  subscribers.delete(socket);
  if (subscribers.size === 0) {
    busSubscribers.delete(busId);
  }
}

function broadcastBusLocation(busId, payload) {
  const subscribers = busSubscribers.get(String(busId));
  if (!subscribers || subscribers.size === 0) return;

  const message = JSON.stringify({
    type: "bus-location",
    data: payload,
  });

  for (const socket of subscribers) {
    if (socket.readyState === socket.OPEN) {
      socket.send(message);
    }
  }
}

wss.on("connection", (socket, req) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const busId = requestUrl.searchParams.get("busId");

  if (!busId) {
    socket.close(1008, "busId is required");
    return;
  }

  socket.isAlive = true;
  socket.on("pong", () => {
    socket.isAlive = true;
  });

  addBusSubscriber(busId, socket);

  socket.on("close", () => {
    removeBusSubscriber(busId, socket);
  });
});

// WebSocket heartbeat: ping every 30s, terminate dead connections
const WS_HEARTBEAT_INTERVAL = 30000;
setInterval(() => {
  wss.clients.forEach((socket) => {
    if (socket.isAlive === false) {
      return socket.terminate();
    }
    socket.isAlive = false;
    socket.ping();
  });
}, WS_HEARTBEAT_INTERVAL);

function getLanIPv4() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] || []) {
      if (net && net.family === "IPv4" && !net.internal) {
        return net.address;
      }
    }
  }
  return "localhost";
}

// Helper: parse location string "lat,lng" to {latitude, longitude}
function parseLocation(location) {
  if (!location) return { latitude: null, longitude: null };
  const [lat, lng] = location.split(",").map((v) => Number(v));
  return {
    latitude: Number.isFinite(lat) ? lat : null,
    longitude: Number.isFinite(lng) ? lng : null,
  };
}

// Helper: format {latitude, longitude} to "lat,lng" string
function formatLocation(latitude, longitude) {
  return `${latitude},${longitude}`;
}

function normalizePhone(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function isPhoneMatch(inputDigits, storedPhone) {
  const storedDigits = normalizePhone(storedPhone);
  if (!inputDigits || !storedDigits) return false;
  if (inputDigits === storedDigits) return true;
  // Accept country-code-prefixed variants (e.g., +91xxxxxxxxxx vs xxxxxxxxxx)
  if (storedDigits.endsWith(inputDigits)) return true;
  if (inputDigits.endsWith(storedDigits)) return true;
  return false;
}

let generatedDevAdminPassword = null;

function getConfiguredAdminPassword() {
  const envPassword = (process.env.ADMIN_PASSWORD || "").trim();
  if (envPassword) return envPassword;

  // Production is blocked at startup, so this only happens in local dev.
  // Generate a random one-time password instead of using a known default.
  if (!generatedDevAdminPassword) {
    generatedDevAdminPassword = require("crypto").randomBytes(9).toString("base64url");
    console.warn(
      `⚠ ADMIN_PASSWORD not set. Generated a temporary dev admin password: ${generatedDevAdminPassword}`,
    );
  }
  return generatedDevAdminPassword;
}

async function getOrCreateAdminCredential() {
  const existingCredential = await prisma.adminCredential.findUnique({
    where: { id: 1 },
  });

  if (existingCredential) {
    return existingCredential;
  }

  const fallbackPassword = getConfiguredAdminPassword();
  const passwordHash = await bcrypt.hash(fallbackPassword, 10);
  return prisma.adminCredential.create({
    data: {
      id: 1,
      passwordHash,
    },
  });
}

async function isAdminPasswordValid(password) {
  const credential = await getOrCreateAdminCredential();
  return bcrypt.compare(String(password), credential.passwordHash);
}

// API info page; skipped when the web build is present so "/" serves the app.
const WEB_BUILD_PRESENT = require("fs").existsSync(
  path.join(__dirname, "..", "..", "dist", "index.html"),
);
app.get("/", (req, res, next) => {
  if (WEB_BUILD_PRESENT) return next();
  res.json({
    message: "🚍 BUZZ Backend API",
    endpoints: {
      list: "/buses",
      details: "/buses/:id",
      health: "/health",
      driverLogin: "POST /driver/login",
      driverLocation: "POST /driver/location",
      adminBuses: "GET|POST /admin/buses, PUT|DELETE /admin/buses/:id",
      adminDrivers: "GET|POST /admin/drivers, PUT|DELETE /admin/drivers/:id",
      feedback: "POST /feedback, GET|PUT|DELETE /admin/feedback",
    },
  });
});

app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: "up", uptime: Math.round(process.uptime()) });
  } catch (e) {
    console.error("❌ Health check DB error:", e.message);
    res.status(503).json({ ok: false, db: "down" });
  }
});

// POST /admin/login - Validates admin password against DB credential
app.post("/admin/login", loginLimiter, async (req, res) => {
  try {
    const { password } = req.body;
    if (!password) {
      return res.status(400).json({ error: "password is required" });
    }

    const isValid = await isAdminPasswordValid(password);
    if (!isValid) {
      return res.status(401).json({ error: "Incorrect password" });
    }

    const token = jwt.sign({ role: 'admin' }, JWT_SECRET, { expiresIn: '24h' });
    return res.json({ ok: true, token });
  } catch (err) {
    console.error("❌ Admin login error:", err);
    return res.status(500).json({ error: "server error" });
  }
});

// POST /admin/change-password - Changes DB-backed admin password
app.post("/admin/change-password", loginLimiter, requireAdmin, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res
        .status(400)
        .json({ error: "currentPassword and newPassword are required" });
    }

    const normalizedNewPassword = String(newPassword).trim();
    if (normalizedNewPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        error: `newPassword must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`,
      });
    }

    const isValidCurrentPassword = await isAdminPasswordValid(currentPassword);
    if (!isValidCurrentPassword) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    const passwordHash = await bcrypt.hash(normalizedNewPassword, 10);
    await prisma.adminCredential.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        passwordHash,
      },
      update: {
        passwordHash,
      },
    });

    return res.json({ ok: true, message: "Admin password updated" });
  } catch (err) {
    console.error("❌ Admin password change error:", err);
    return res.status(500).json({ error: "server error" });
  }
});

// GET /buses - Returns list of all buses with basic info
app.get("/buses", async (_req, res) => {
  try {
    const buses = await prisma.bus.findMany({
      select: {
        id: true,
        number: true,
        route: true,
        location: true,
        comment: true,
        departureTime: true,
        stops: {
          select: { name: true },
        },
      },
    });

    // Transform for bus list view (separate lat/lng for map markers)
    const transformed = buses.map((bus) => {
      const { latitude, longitude } = parseLocation(bus.location);
      return {
        id: String(bus.id),
        name: bus.number,
        route: bus.route,
        latitude,
        longitude,
        stops: bus.stops.map((s) => s.name), // Just stop names for list
        departureTime: bus.departureTime || "7:00 AM",
        comment: bus.comment || "",
      };
    });

    console.log(`✅ Fetched ${buses.length} buses`);
    res.json(transformed);
  } catch (e) {
    console.error("❌ Error fetching buses:", e);
    res.status(500).json({ error: "Failed to fetch buses" });
  }
});

// GET /buses/:id - Returns detailed bus info with location string and full stop objects
app.get("/buses/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const bus = await prisma.bus.findUnique({
      where: { id },
      select: {
        id: true,
        number: true,
        route: true,
        location: true,
        comment: true,
        departureTime: true,
        stops: {
          select: {
            id: true,
            name: true,
            lat: true,
            lng: true,
            busId: true,
          },
        },
      },
    });

    if (!bus) return res.status(404).json({ error: "Bus not found" });

    // Return full details with location string and complete stop objects
    const transformed = {
      id: String(bus.id),
      name: bus.number,
      route: bus.route,
      location: bus.location || "0,0", // ✅ Return location as "lat,lng" string
      comment: bus.comment || "",
      departureTime: bus.departureTime || "7:00 AM",
      stops: bus.stops.map((stop) => ({
        // ✅ Return full stop objects with all fields
        id: stop.id,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng,
        busId: stop.busId,
      })),
    };

    console.log(`✅ Fetched bus ${id} with ${transformed.stops.length} stops`);
    res.json(transformed);
  } catch (e) {
    console.error("❌ Error fetching bus:", e);
    res.status(500).json({ error: "Failed to fetch bus" });
  }
});

// POST /driver/login - Validates phone against MySQL drivers table
app.post("/driver/login", loginLimiter, async (req, res) => {
  try {
    const { phone } = req.body;
    const submittedPhone = normalizePhone(phone);
    if (!submittedPhone) {
      return res.status(400).json({ error: "phone required" });
    }

    const activeDrivers = await prisma.driver.findMany({
      where: { isActive: true },
      select: { phone: true, busId: true },
    });

    const driver = activeDrivers.find((d) =>
      isPhoneMatch(submittedPhone, d.phone),
    );

    if (!driver) {
      console.log(`❌ Driver login failed for phone: ${submittedPhone}`);
      return res
        .status(401)
        .json({ error: "Phone number not found or driver is inactive" });
    }

    const busId = String(driver.busId);
    console.log(`✅ Driver logged in: phone=${submittedPhone}, busId=${busId}`);
    const token = jwt.sign({ role: 'driver', busId: driver.busId, phone: submittedPhone }, JWT_SECRET, { expiresIn: '12h' });
    res.json({ ok: true, busId, token });
  } catch (err) {
    console.error("❌ Driver login error:", err);
    res.status(500).json({ error: "server error" });
  }
});

// POST /driver/location - Updates bus location in Prisma as "lat,lng" string
app.post("/driver/location", requireDriver, async (req, res) => {
  try {
    const { busId, latitude, longitude } = req.body;

    if (!busId || latitude == null || longitude == null) {
      return res
        .status(400)
        .json({ error: "busId, latitude and longitude required" });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      return res.status(400).json({ error: "Invalid coordinates" });
    }

    const id = Number(busId);
    const locationString = formatLocation(lat, lng);

    // Update the bus location in Prisma database
    await prisma.bus.update({
      where: { id },
      data: {
        location: locationString,
      },
    });

    broadcastBusLocation(id, {
      busId: String(id),
      location: locationString,
      latitude: Number(latitude),
      longitude: Number(longitude),
      updatedAt: new Date().toISOString(),
    });

    console.log(`✅ Updated bus ${id} location: ${locationString}`);
    res.json({ ok: true });
  } catch (e) {
    console.error("❌ Error updating bus location:", e);

    // Bus not found
    if (e.code === "P2025") {
      return res.status(404).json({ error: "Bus not found" });
    }

    res.status(500).json({ error: "Failed to update location" });
  }
});

// ===================== FEEDBACK =====================

const FEEDBACK_TYPES = new Set(["feedback", "issue", "suggestion"]);

// POST /feedback - Public: submit feedback, bug report or suggestion
app.post("/feedback", publicWriteLimiter, async (req, res) => {
  try {
    const type = String(req.body.type || "feedback").toLowerCase();
    const message = String(req.body.message || "").trim();
    const contact = String(req.body.contact || "").trim().slice(0, 150);
    const busId = req.body.busId ? Number(req.body.busId) : null;

    if (!FEEDBACK_TYPES.has(type)) {
      return res.status(400).json({ error: "Invalid feedback type" });
    }
    if (message.length < 5 || message.length > 1000) {
      return res
        .status(400)
        .json({ error: "Message must be between 5 and 1000 characters" });
    }

    await prisma.feedback.create({
      data: {
        type,
        message,
        contact,
        busId: Number.isInteger(busId) ? busId : null,
      },
    });
    res.status(201).json({ ok: true });
  } catch (e) {
    console.error("❌ Feedback create error:", e);
    res.status(500).json({ error: "Failed to submit feedback" });
  }
});

// GET /admin/feedback - List feedback, newest first
app.get("/admin/feedback", requireAdmin, async (_req, res) => {
  try {
    const items = await prisma.feedback.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json(items);
  } catch (e) {
    console.error("❌ Admin list feedback error:", e);
    res.status(500).json({ error: "Failed to fetch feedback" });
  }
});

// PUT /admin/feedback/:id - Mark resolved / unresolved
app.put("/admin/feedback/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const item = await prisma.feedback.update({
      where: { id },
      data: { resolved: Boolean(req.body.resolved) },
    });
    res.json(item);
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Feedback not found" });
    console.error("❌ Admin update feedback error:", e);
    res.status(500).json({ error: "Failed to update feedback" });
  }
});

// DELETE /admin/feedback/:id
app.delete("/admin/feedback/:id", requireAdmin, async (req, res) => {
  try {
    await prisma.feedback.delete({ where: { id: Number(req.params.id) } });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Feedback not found" });
    console.error("❌ Admin delete feedback error:", e);
    res.status(500).json({ error: "Failed to delete feedback" });
  }
});

// ===================== TRAVELLER LOGIN =====================

// POST /traveller/login - Validates email & password against travellers table
app.post("/traveller/login", loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "email and password are required" });
    }

    const traveller = await prisma.traveller.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { bus: { include: { stops: true } } },
    });

    if (!traveller) {
      console.log(`❌ Traveller login failed: email not found - ${email}`);
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const isHashed = traveller.password.startsWith("$2");
    const isValid = isHashed
      ? await bcrypt.compare(String(password), traveller.password)
      : traveller.password === String(password);
    if (!isValid) {
      console.log(`❌ Traveller login failed: wrong password for ${email}`);
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Transparently upgrade legacy plaintext passwords to bcrypt hashes.
    if (!isHashed) {
      const upgradedHash = await bcrypt.hash(String(password), 10);
      await prisma.traveller.update({
        where: { id: traveller.id },
        data: { password: upgradedHash },
      });
    }

    const bus = traveller.bus;
    const { latitude, longitude } = parseLocation(bus.location);

    console.log(`✅ Traveller logged in: ${email}, bus=${bus.number}`);
    res.json({
      ok: true,
      traveller: {
        id: traveller.id,
        name: traveller.name,
        email: traveller.email,
      },
      bus: {
        id: String(bus.id),
        name: bus.number,
        route: bus.route,
        location: bus.location || "0,0",
        latitude,
        longitude,
        stops: bus.stops.map((s) => ({
          id: s.id,
          name: s.name,
          lat: s.lat,
          lng: s.lng,
          busId: s.busId,
        })),
      },
    });
  } catch (err) {
    console.error("❌ Traveller login error:", err);
    res.status(500).json({ error: "server error" });
  }
});

// ===================== ADMIN: Buses CRUD =====================

// GET /admin/buses - List all buses with stops and drivers
app.get("/admin/buses", requireAdmin, async (_req, res) => {
  try {
    const buses = await prisma.bus.findMany({
      include: { stops: true, drivers: true },
      orderBy: { id: "asc" },
    });
    res.json(buses);
  } catch (e) {
    console.error("❌ Admin list buses error:", e);
    res.status(500).json({ error: "Failed to fetch buses" });
  }
});

// POST /admin/buses - Create a new bus with optional stops
app.post("/admin/buses", requireAdmin, async (req, res) => {
  try {
    const { number, route, location, stops, departureTime } = req.body;
    if (!number || !route) {
      return res.status(400).json({ error: "number and route are required" });
    }
    const bus = await prisma.bus.create({
      data: {
        number,
        route,
        location: location || "0,0",
        ...(departureTime && { departureTime: String(departureTime).slice(0, 20) }),
        stops: stops && stops.length > 0 ? { create: stops } : undefined,
      },
      include: { stops: true, drivers: true },
    });
    console.log(`✅ Admin created bus: ${bus.number}`);
    res.status(201).json(bus);
  } catch (e) {
    console.error("❌ Admin create bus error:", e);
    res.status(500).json({ error: "Failed to create bus" });
  }
});

// PUT /admin/buses/:id - Update a bus (number, route, location)
app.put("/admin/buses/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { number, route, location, comment, departureTime } = req.body;
    const bus = await prisma.bus.update({
      where: { id },
      data: {
        ...(departureTime !== undefined && {
          departureTime: String(departureTime).slice(0, 20),
        }),
        ...(number !== undefined && { number }),
        ...(route !== undefined && { route }),
        ...(location !== undefined && { location }),
        ...(comment !== undefined && { comment }),
      },
      include: { stops: true, drivers: true },
    });
    console.log(`✅ Admin updated bus ${id}`);
    res.json(bus);
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Bus not found" });
    console.error("❌ Admin update bus error:", e);
    res.status(500).json({ error: "Failed to update bus" });
  }
});

// DELETE /admin/buses/:id - Delete a bus (cascades stops & drivers)
app.delete("/admin/buses/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await prisma.bus.delete({ where: { id } });
    console.log(`✅ Admin deleted bus ${id}`);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Bus not found" });
    console.error("❌ Admin delete bus error:", e);
    res.status(500).json({ error: "Failed to delete bus" });
  }
});

// ===================== ADMIN: Drivers CRUD =====================

// GET /admin/drivers - List all drivers with their bus info
app.get("/admin/drivers", requireAdmin, async (_req, res) => {
  try {
    const drivers = await prisma.driver.findMany({
      include: { bus: { select: { id: true, number: true } } },
      orderBy: { id: "asc" },
    });
    res.json(drivers);
  } catch (e) {
    console.error("❌ Admin list drivers error:", e);
    res.status(500).json({ error: "Failed to fetch drivers" });
  }
});

// POST /admin/drivers - Create a new driver
app.post("/admin/drivers", requireAdmin, async (req, res) => {
  try {
    const { phone, busId, isActive } = req.body;
    if (!phone || !busId) {
      return res.status(400).json({ error: "phone and busId are required" });
    }

    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) {
      return res.status(400).json({ error: "Invalid phone number" });
    }

    const driver = await prisma.driver.create({
      data: {
        phone: normalizedPhone,
        busId: Number(busId),
        isActive: isActive !== undefined ? isActive : true,
      },
      include: { bus: { select: { id: true, number: true } } },
    });
    console.log(`✅ Admin created driver: ${driver.phone}`);
    res.status(201).json(driver);
  } catch (e) {
    if (e.code === "P2002")
      return res.status(409).json({ error: "Phone number already exists" });
    if (e.code === "P2003")
      return res.status(400).json({ error: "Bus not found" });
    console.error("❌ Admin create driver error:", e);
    res.status(500).json({ error: "Failed to create driver" });
  }
});

// PUT /admin/drivers/:id - Update a driver
app.put("/admin/drivers/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { phone, busId, isActive } = req.body;
    let normalizedPhone;
    if (phone !== undefined) {
      normalizedPhone = normalizePhone(phone);
      if (!normalizedPhone) {
        return res.status(400).json({ error: "Invalid phone number" });
      }
    }

    const driver = await prisma.driver.update({
      where: { id },
      data: {
        ...(normalizedPhone !== undefined && { phone: normalizedPhone }),
        ...(busId !== undefined && { busId: Number(busId) }),
        ...(isActive !== undefined && { isActive }),
      },
      include: { bus: { select: { id: true, number: true } } },
    });
    console.log(`✅ Admin updated driver ${id}`);
    res.json(driver);
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Driver not found" });
    if (e.code === "P2002")
      return res.status(409).json({ error: "Phone number already exists" });
    console.error("❌ Admin update driver error:", e);
    res.status(500).json({ error: "Failed to update driver" });
  }
});

// DELETE /admin/drivers/:id - Delete a driver
app.delete("/admin/drivers/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await prisma.driver.delete({ where: { id } });
    console.log(`✅ Admin deleted driver ${id}`);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Driver not found" });
    console.error("❌ Admin delete driver error:", e);
    res.status(500).json({ error: "Failed to delete driver" });
  }
});

// ===================== ADMIN: Announcement =====================

// PUT /admin/announcement - Set comment for all buses
app.put("/admin/announcement", requireAdmin, async (req, res) => {
  try {
    const { comment } = req.body;
    if (comment === undefined) {
      return res.status(400).json({ error: "comment is required" });
    }
    await prisma.bus.updateMany({
      data: { comment: comment || "" },
    });
    console.log(`✅ Admin set announcement for all buses: "${comment}"`);
    res.json({ ok: true });
  } catch (e) {
    console.error("❌ Admin announcement error:", e);
    res.status(500).json({ error: "Failed to update announcement" });
  }
});

// GET /admin/announcement - Get current announcement (from first bus)
app.get("/admin/announcement", requireAdmin, async (_req, res) => {
  try {
    const bus = await prisma.bus.findFirst({ select: { comment: true } });
    res.json({ comment: bus?.comment || "" });
  } catch (e) {
    console.error("❌ Admin get announcement error:", e);
    res.status(500).json({ error: "Failed to get announcement" });
  }
});

// ===================== ADMIN: Stops CRUD =====================

// POST /admin/stops - Add a stop to a bus
app.post("/admin/stops", requireAdmin, async (req, res) => {
  try {
    const { name, lat, lng, busId } = req.body;
    if (!name || lat == null || lng == null || !busId) {
      return res
        .status(400)
        .json({ error: "name, lat, lng, busId are required" });
    }
    const stop = await prisma.stop.create({
      data: { name, lat: Number(lat), lng: Number(lng), busId: Number(busId) },
    });
    console.log(`✅ Admin created stop: ${stop.name} for bus ${busId}`);
    res.status(201).json(stop);
  } catch (e) {
    console.error("❌ Admin create stop error:", e);
    res.status(500).json({ error: "Failed to create stop" });
  }
});

// DELETE /admin/stops/:id - Delete a stop
app.delete("/admin/stops/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await prisma.stop.delete({ where: { id } });
    console.log(`✅ Admin deleted stop ${id}`);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Stop not found" });
    console.error("❌ Admin delete stop error:", e);
    res.status(500).json({ error: "Failed to delete stop" });
  }
});

// ===================== ADMIN: Travellers CRUD =====================

// GET /admin/travellers - List all travellers with their bus info
app.get("/admin/travellers", requireAdmin, async (_req, res) => {
  try {
    const travellers = await prisma.traveller.findMany({
      include: { bus: { select: { id: true, number: true } } },
      orderBy: { id: "asc" },
    });
    res.json(travellers);
  } catch (e) {
    console.error("❌ Admin list travellers error:", e);
    res.status(500).json({ error: "Failed to fetch travellers" });
  }
});

// POST /admin/travellers - Create a new traveller
app.post("/admin/travellers", requireAdmin, async (req, res) => {
  try {
    const { email, password, name, busId } = req.body;
    if (!email || !password || !busId) {
      return res
        .status(400)
        .json({ error: "email, password and busId are required" });
    }
    const hashedPassword = await bcrypt.hash(String(password), 10);
    const traveller = await prisma.traveller.create({
      data: {
        email: email.toLowerCase().trim(),
        password: hashedPassword,
        name: name || "",
        busId: Number(busId),
      },
      include: { bus: { select: { id: true, number: true } } },
    });
    console.log(`✅ Admin created traveller: ${traveller.email}`);
    res.status(201).json(traveller);
  } catch (e) {
    if (e.code === "P2002")
      return res.status(409).json({ error: "Email already exists" });
    if (e.code === "P2003")
      return res.status(400).json({ error: "Bus not found" });
    console.error("❌ Admin create traveller error:", e);
    res.status(500).json({ error: "Failed to create traveller" });
  }
});

// PUT /admin/travellers/:id - Update a traveller
app.put("/admin/travellers/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { email, password, name, busId } = req.body;
    let hashedPassword;
    if (password !== undefined) {
      hashedPassword = await bcrypt.hash(String(password), 10);
    }
    const traveller = await prisma.traveller.update({
      where: { id },
      data: {
        ...(email !== undefined && { email: email.toLowerCase().trim() }),
        ...(hashedPassword !== undefined && { password: hashedPassword }),
        ...(name !== undefined && { name }),
        ...(busId !== undefined && { busId: Number(busId) }),
      },
      include: { bus: { select: { id: true, number: true } } },
    });
    console.log(`✅ Admin updated traveller ${id}`);
    res.json(traveller);
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Traveller not found" });
    if (e.code === "P2002")
      return res.status(409).json({ error: "Email already exists" });
    console.error("❌ Admin update traveller error:", e);
    res.status(500).json({ error: "Failed to update traveller" });
  }
});

// DELETE /admin/travellers/:id - Delete a traveller
app.delete("/admin/travellers/:id", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await prisma.traveller.delete({ where: { id } });
    console.log(`✅ Admin deleted traveller ${id}`);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === "P2025")
      return res.status(404).json({ error: "Traveller not found" });
    console.error("❌ Admin delete traveller error:", e);
    res.status(500).json({ error: "Failed to delete traveller" });
  }
});

// ===================== STATIC WEB APP =====================
// Serves the exported Expo web build (npm run web:build -> ./dist) so the whole
// product deploys as a single service. API routes above take precedence.
const fs = require("fs");
const DIST_DIR = path.join(__dirname, "..", "..", "dist");

if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  // Service worker must never be cached long-term or updates won't roll out.
  app.get("/service-worker.js", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(DIST_DIR, "service-worker.js"));
  });
  app.use(
    express.static(DIST_DIR, {
      maxAge: IS_PRODUCTION ? "7d" : 0,
      extensions: ["html"], // expo-router static export: /buslist -> buslist.html
      setHeaders(res, filePath) {
        if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  // SPA fallback for client-side routes (expo-router)
  app.get(/^(?!\/(buses|admin|driver|traveller|health|ws)(\/|$)).*/, (req, res, next) => {
    if (req.method !== "GET") return next();
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
  console.log(`🌐 Serving web app from ${DIST_DIR}`);
}

server.listen(PORT, "0.0.0.0", () => {
  const ip = getLanIPv4();
  console.log(`✅ Server running on http://localhost:${PORT}`);
  console.log(`🔌 WebSocket endpoint: ws://localhost:${PORT}/ws?busId=<id>`);
  console.log(`📱 Access from phone: http://${ip}:${PORT}`);
  console.log(
    `📍 Endpoints:\n   - GET /buses\n   - GET /buses/:id\n   - GET /health\n   - POST /driver/login\n   - POST /driver/location\n   - WS /ws?busId=<id>`,
  );
});

process.on("SIGINT", async () => {
  console.log("\n🛑 Shutting down server...");
  await prisma.$disconnect();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\n🛑 Shutting down server...");
  await prisma.$disconnect();
  process.exit(0);
});
