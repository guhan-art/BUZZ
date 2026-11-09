const path = require("node:path");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

process.env.BUZZ_DATABASE_URL ||= "file:./buzz.sqlite";
