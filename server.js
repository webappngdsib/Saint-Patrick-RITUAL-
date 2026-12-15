"use strict";

const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const { createHash, timingSafeEqual } = require("node:crypto");

const PORT = Number(process.env.PORT || 10000);
const APP_ORIGIN = process.env.APP_ORIGIN || "https://webappngdsib.github.io";
const AUTH_CODE_SHA256 = process.env.AUTH_CODE_SHA256 || "";
const JWT_SECRET = process.env.JWT_SECRET || "";

if (!process.env.DATABASE_URL || !AUTH_CODE_SHA256 || !JWT_SECRET) {
  throw new Error("DATABASE_URL, AUTH_CODE_SHA256 and JWT_SECRET must be configured.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(cors({
  origin(origin, callback) {
    if (!origin || origin === APP_ORIGIN) return callback(null, true);
    return callback(new Error("Origin not allowed."));
  },
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type"],
  maxAge: 600,
}));
app.use(express.json({ limit: "10mb", strict: true }));

const schema = `
  CREATE SEQUENCE IF NOT EXISTS member_registry_seq START WITH 12001;
  CREATE TABLE IF NOT EXISTS members (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    registry text UNIQUE NOT NULL,
    first_name text NOT NULL,
    last_name text NOT NULL,
    grand_lodge text NOT NULL,
    email text NOT NULL DEFAULT '',
    phone text NOT NULL DEFAULT '',
    city text NOT NULL DEFAULT '',
    country text NOT NULL,
    lodge text NOT NULL,
    initiation_date date NOT NULL,
    lodge_office text NOT NULL DEFAULT '',
    lodge_office_date date,
    grand_lodge_office text NOT NULL DEFAULT '',
    grand_lodge_office_date date,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    id integer PRIMARY KEY CHECK (id = 1),
    settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS members_lodge_idx ON members(lodge);
  CREATE INDEX IF NOT EXISTS members_grand_lodge_idx ON members(grand_lodge);
  CREATE INDEX IF NOT EXISTS members_country_idx ON members(country);
  CREATE INDEX IF NOT EXISTS members_initiation_date_idx ON members(initiation_date);
`;

const memberColumns = `
  id, registry, first_name AS "firstName", last_name AS "lastName",
  grand_lodge AS "grandLodge", email, phone, city, country, lodge,
  to_char(initiation_date, 'YYYY-MM-DD') AS "initiationDate",
  lodge_office AS "lodgeOffice",
  CASE WHEN lodge_office_date IS NULL THEN '' ELSE to_char(lodge_office_date, 'YYYY-MM-DD') END AS "lodgeOfficeDate",
  grand_lodge_office AS "grandLodgeOffice",
  CASE WHEN grand_lodge_office_date IS NULL THEN '' ELSE to_char(grand_lodge_office_date, 'YYYY-MM-DD') END AS "grandLodgeOfficeDate"
`;

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

function cleanText(value, maxLength, field, required = false) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw new Error(`${field} must be text.`);
  const cleaned = value.trim();
  if (required && !cleaned) throw new Error(`${field} is required.`);
  if (cleaned.length > maxLength) throw new Error(`${field} is too long.`);
  return cleaned;
}

function cleanDate(value, field, required = false) {
  const cleaned = cleanText(value, 10, field, required);
  if (cleaned && !/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) throw new Error(`${field} must be a valid date.`);
  return cleaned || null;
}

function memberPayload(body, creating = false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid member record.");
  return {
    firstName: cleanText(body.firstName, 80, "First name", true),
    lastName: cleanText(body.lastName, 80, "Last name", true),
    grandLodge: cleanText(body.grandLodge, 140, "Grand Lodge", true),
    email: cleanText(body.email, 160, "Email"),
    phone: cleanText(body.phone, 40, "Mobile"),
    city: cleanText(body.city, 100, "City"),
    country: cleanText(body.country, 100, "Country", true),
    lodge: cleanText(body.lodge, 140, "Saint Patrick Lodge", true),
    initiationDate: cleanDate(body.initiationDate, "Initiation date", true),
    lodgeOffice: cleanText(body.lodgeOffice, 100, "Lodge office"),
    lodgeOfficeDate: cleanDate(body.lodgeOfficeDate, "Lodge office date"),
    grandLodgeOffice: cleanText(body.grandLodgeOffice, 100, "Grand Lodge office"),
    grandLodgeOfficeDate: cleanDate(body.grandLodgeOfficeDate, "Grand Lodge office date"),
    creating,
  };
}

const loginAttempts = new Map();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireLogin(req, res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    req.user = jwt.verify(token, JWT_SECRET, { issuer: "saint-patrick-api", audience: "grand-secretary-ui" });
    return next();
  } catch {
    return sendError(res, 401, "Please sign in again.");
  }
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch {
    sendError(res, 503, "Database is temporarily unavailable.");
  }
});

app.post("/api/login", (req, res) => {
  const now = Date.now();
  const ip = req.ip || "unknown";
  const attempts = loginAttempts.get(ip) || { count: 0, resetAt: now + 10 * 60 * 1000 };
  if (now > attempts.resetAt) { attempts.count = 0; attempts.resetAt = now + 10 * 60 * 1000; }
  if (attempts.count >= 10) return sendError(res, 429, "Too many attempts. Wait ten minutes and try again.");
  attempts.count += 1;
  loginAttempts.set(ip, attempts);

  const code = typeof req.body?.accessCode === "string" ? req.body.accessCode : "";
  const submittedHash = createHash("sha256").update(code).digest();
  const expectedHash = Buffer.from(AUTH_CODE_SHA256, "hex");
  const valid = expectedHash.length === submittedHash.length && timingSafeEqual(expectedHash, submittedHash);
  if (!valid) return sendError(res, 401, "The access code is not correct.");
  loginAttempts.delete(ip);
  const token = jwt.sign({ sub: "grand-secretary" }, JWT_SECRET, { expiresIn: "12h", issuer: "saint-patrick-api", audience: "grand-secretary-ui" });
  return res.json({ token, expiresIn: 43200 });
});

app.get("/api/members", requireLogin, async (_req, res) => {
  try {
    const result = await pool.query(`SELECT ${memberColumns} FROM members ORDER BY registry::bigint ASC`);
    res.json({ members: result.rows });
  } catch (error) {
    console.error("members list failed", error.message);
    sendError(res, 500, "Could not load the member register.");
  }
});

app.get("/api/next-registry", requireLogin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT last_value + CASE WHEN is_called THEN 1 ELSE 0 END AS next FROM member_registry_seq");
    res.json({ registry: String(result.rows[0].next).padStart(5, "0") });
  } catch (error) {
    console.error("next registry lookup failed", error.message);
    sendError(res, 500, "Could not assign a register number.");
  }
});

app.post("/api/members", requireLogin, async (req, res) => {
  let member;
  try { member = memberPayload(req.body, true); }
  catch (error) { return sendError(res, 400, error.message); }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const serial = await client.query("SELECT nextval('member_registry_seq') AS n");
    const registry = String(serial.rows[0].n).padStart(5, "0");
    const values = [registry, member.firstName, member.lastName, member.grandLodge, member.email, member.phone, member.city, member.country, member.lodge, member.initiationDate, member.lodgeOffice, member.lodgeOfficeDate, member.grandLodgeOffice, member.grandLodgeOfficeDate];
    const created = await client.query(`INSERT INTO members (registry, first_name, last_name, grand_lodge, email, phone, city, country, lodge, initiation_date, lodge_office, lodge_office_date, grand_lodge_office, grand_lodge_office_date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING ${memberColumns}`, values);
    await client.query("COMMIT");
    res.status(201).json({ member: created.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("member create failed", error.message);
    sendError(res, 500, "Could not save this member.");
  } finally { client.release(); }
});

app.put("/api/members/:id", requireLogin, async (req, res) => {
  if (!UUID.test(req.params.id)) return sendError(res, 400, "Invalid member identifier.");
  let member;
  try { member = memberPayload(req.body); }
  catch (error) { return sendError(res, 400, error.message); }
  const values = [member.firstName, member.lastName, member.grandLodge, member.email, member.phone, member.city, member.country, member.lodge, member.initiationDate, member.lodgeOffice, member.lodgeOfficeDate, member.grandLodgeOffice, member.grandLodgeOfficeDate, req.params.id];
  try {
    const result = await pool.query(`UPDATE members SET first_name=$1,last_name=$2,grand_lodge=$3,email=$4,phone=$5,city=$6,country=$7,lodge=$8,initiation_date=$9,lodge_office=$10,lodge_office_date=$11,grand_lodge_office=$12,grand_lodge_office_date=$13,updated_at=now()
      WHERE id=$14 RETURNING ${memberColumns}`, values);
    if (!result.rowCount) return sendError(res, 404, "Member not found.");
    res.json({ member: result.rows[0] });
  } catch (error) {
    console.error("member update failed", error.message);
    sendError(res, 500, "Could not update this member.");
  }
});

app.delete("/api/members/:id", requireLogin, async (req, res) => {
  if (!UUID.test(req.params.id)) return sendError(res, 400, "Invalid member identifier.");
  try {
    const result = await pool.query("DELETE FROM members WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return sendError(res, 404, "Member not found.");
    res.status(204).end();
  } catch (error) {
    console.error("member delete failed", error.message);
    sendError(res, 500, "Could not delete this member.");
  }
});

app.get("/api/settings", requireLogin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT settings FROM app_settings WHERE id=1");
    res.json({ settings: result.rows[0]?.settings || {} });
  } catch (error) {
    console.error("settings read failed", error.message);
    sendError(res, 500, "Could not load the certificate design.");
  }
});

app.put("/api/settings", requireLogin, async (req, res) => {
  const settings = req.body?.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return sendError(res, 400, "Invalid certificate design.");
  if (Buffer.byteLength(JSON.stringify(settings), "utf8") > 8 * 1024 * 1024) return sendError(res, 413, "The certificate design is too large.");
  try {
    const result = await pool.query(`INSERT INTO app_settings (id,settings) VALUES (1,$1::jsonb)
      ON CONFLICT (id) DO UPDATE SET settings=EXCLUDED.settings,updated_at=now() RETURNING settings`, [JSON.stringify(settings)]);
    res.json({ settings: result.rows[0].settings });
  } catch (error) {
    console.error("settings update failed", error.message);
    sendError(res, 500, "Could not save the certificate design.");
  }
});

app.get("/api/backup", requireLogin, async (_req, res) => {
  try {
    const [members, settings] = await Promise.all([
      pool.query(`SELECT ${memberColumns} FROM members ORDER BY registry::bigint ASC`),
      pool.query("SELECT settings FROM app_settings WHERE id=1"),
    ]);
    res.json({ format: "saint-patrick-grand-secretary-backup-v1", createdAt: new Date().toISOString(), members: members.rows, settings: settings.rows[0]?.settings || {} });
  } catch (error) {
    console.error("backup export failed", error.message);
    sendError(res, 500, "Could not export the register.");
  }
});

app.use((error, _req, res, _next) => {
  if (error?.type === "entity.too.large") return sendError(res, 413, "The submitted data is too large.");
  if (error?.message === "Origin not allowed.") return sendError(res, 403, "This website is not authorised to use the register.");
  console.error("unhandled API error", error?.message || "unknown error");
  return sendError(res, 500, "The request could not be completed.");
});

async function start() {
  await pool.query(schema);
  app.listen(PORT, "0.0.0.0", () => console.log(`Grand Secretary API listening on ${PORT}`));
}

start().catch((error) => {
  console.error("API startup failed", error.message);
  process.exit(1);
});
