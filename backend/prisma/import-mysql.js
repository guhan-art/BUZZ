require("../src/config");

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const mysql = require("mysql2/promise");

const prisma = new PrismaClient();
const tables = [
  ["Bus", "bus"],
  ["Stop", "stop"],
  ["Driver", "driver"],
  ["Traveller", "traveller"],
  ["AdminCredential", "adminCredential"],
];

async function readSource() {
  const connection = await mysql.createConnection(process.env.DATABASE_URL || {
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT) || 3306,
    database: process.env.DB_NAME || "bus_tracking",
  });
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    await connection.beginTransaction();
    const snapshot = new Map();
    for (const [table, model] of tables) {
      const [rows] = await connection.query("SELECT * FROM ?? ORDER BY id", [table]);
      snapshot.set(model, rows);
    }
    await connection.commit();
    return snapshot;
  } finally {
    await connection.end();
  }
}

async function main() {
  const snapshot = await readSource();
  for (const driver of snapshot.get("driver")) {
    driver.isActive = Boolean(driver.isActive);
  }
  for (const traveller of snapshot.get("traveller")) {
    traveller.email = traveller.email.trim().toLowerCase();
    if (!/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(traveller.password)) {
      traveller.password = await bcrypt.hash(traveller.password, 10);
    }
  }

  await prisma.$transaction(async (db) => {
    for (const [, model] of tables) {
      if (await db[model].findFirst({ select: { id: true } })) {
        throw new Error("Import requires an empty SQLite database. Import before starting BUZZ or use a new BUZZ_DATABASE_URL.");
      }
    }
    for (const [, model] of tables) {
      const rows = snapshot.get(model);
      if (rows.length) {
        await db[model].createMany({ data: rows });
      }
    }
  }, { timeout: 30000 });

  const counts = tables.map(([table, model]) => `${table}: ${snapshot.get(model).length}`);
  console.log(`Imported MySQL records (${counts.join(", ")}).`);
}

main().catch((error) => {
  console.error("MySQL import failed:", error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
