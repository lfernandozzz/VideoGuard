import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { cameras, InsertCamera, InsertLocation, InsertNvr, InsertSecurityEvent, locations, nvrs, securityEvents } from "../drizzle/schema";

// The managed database closes a connection after about 340 seconds without
// traffic, and TCP keep-alive does not prevent it. Keep this pool when changing
// the file: it closes idle connections first, so a request after a quiet period
// does not pick up a connection the server already dropped.
const IDLE_TIMEOUT_MS = 240_000;
const CONNECTION_LOST_CODES = new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}

function isReadStatement(query: unknown): boolean {
  const sql = typeof query === "string" ? query : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}

function createDb(uri: string) {
  const pool = mysql.createPool({
    uri,
    connectionLimit: 10,
    // mysql2 closes idle connections only when maxIdle is below connectionLimit.
    maxIdle: 5,
    idleTimeout: IDLE_TIMEOUT_MS,
  });

  // Retry a read once on another connection when its connection was lost.
  // Writes are not retried: a lost connection cannot tell whether they applied.
  for (const method of ["query", "execute"] as const) {
    const run = pool[method].bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const runWithRetry = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }

  return drizzle(pool);
}

let _db: ReturnType<typeof createDb> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function listCameras() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(cameras).orderBy(cameras.id);
}

export async function createCamera(camera: InsertCamera) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.insert(cameras).values(camera);
  const created = await db.select().from(cameras).where(eq(cameras.id, result[0].insertId)).limit(1);
  return created[0];
}

export async function listLocations() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(locations).orderBy(locations.name);
}

export async function createLocation(location: InsertLocation) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.insert(locations).values(location);
  const created = await db.select().from(locations).where(eq(locations.id, result[0].insertId)).limit(1);
  return created[0];
}

export async function listNvrs() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select({ id: nvrs.id, name: nvrs.name, manufacturer: nvrs.manufacturer, host: nvrs.host, rtspPort: nvrs.rtspPort, username: nvrs.username, channelCount: nvrs.channelCount, status: nvrs.status, createdAt: nvrs.createdAt, updatedAt: nvrs.updatedAt }).from(nvrs).orderBy(nvrs.name);
}

export async function createNvr(nvr: InsertNvr) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.insert(nvrs).values(nvr);
  const created = await db.select({ id: nvrs.id, name: nvrs.name, manufacturer: nvrs.manufacturer, host: nvrs.host, rtspPort: nvrs.rtspPort, username: nvrs.username, channelCount: nvrs.channelCount, status: nvrs.status, createdAt: nvrs.createdAt, updatedAt: nvrs.updatedAt }).from(nvrs).where(eq(nvrs.id, result[0].insertId)).limit(1);
  const nvrId = Number(result[0].insertId);
  const channelCount = Math.min(nvr.channelCount ?? 32, 2048);
  const makeStream = (channel: number) => nvr.manufacturer.toLowerCase().includes("hik")
    ? `rtsp://${nvr.host}:${nvr.rtspPort}/Streaming/Channels/${channel}02`
    : `rtsp://${nvr.host}:${nvr.rtspPort}/cam/realmonitor?channel=${channel}&subtype=1`;
  await db.insert(cameras).values(Array.from({ length: channelCount }, (_, index) => {
    const channel = index + 1;
    return {
      nvrId,
      channel,
      name: `${nvr.name} · Canal ${String(channel).padStart(2, "0")}`,
      location: nvr.name,
      protocol: "RTSP" as const,
      stream: makeStream(channel),
      status: "offline" as const,
    };
  }));
  return created[0];
}

export async function deleteNvr(nvrId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(cameras).where(eq(cameras.nvrId, nvrId));
  await db.delete(nvrs).where(eq(nvrs.id, nvrId));
  return { success: true };
}

export async function listSecurityEvents() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(securityEvents).orderBy(securityEvents.createdAt);
}

export async function createSecurityEvent(event: InsertSecurityEvent) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.insert(securityEvents).values(event);
  const created = await db.select().from(securityEvents).where(eq(securityEvents.id, result[0].insertId)).limit(1);
  return created[0];
}
