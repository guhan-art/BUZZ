require("./config");

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");

async function migrate() {
  const prisma = new PrismaClient();
  try {
    // Open the file first so the migration engine can initialize it on Windows.
    await prisma.$connect();
  } finally {
    await prisma.$disconnect();
  }

  const schema = path.join(__dirname, "../prisma/schema.prisma");
  const result = spawnSync(process.execPath, [
    require.resolve("prisma/build/index.js"), "migrate", "deploy", "--schema", schema,
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

migrate().catch((error) => {
  console.error("Could not initialize the BUZZ database:", error.message);
  process.exitCode = 1;
});
