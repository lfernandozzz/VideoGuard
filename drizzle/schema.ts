import { int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

export const locations = mysqlTable("locations", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Location = typeof locations.$inferSelect;
export type InsertLocation = typeof locations.$inferInsert;

export const nvrs = mysqlTable("nvrs", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  manufacturer: varchar("manufacturer", { length: 60 }).notNull(),
  host: varchar("host", { length: 180 }).notNull(),
  rtspPort: int("rtspPort").notNull().default(554),
  username: varchar("username", { length: 120 }).notNull(),
  password: text("password").notNull(),
  channelCount: int("channelCount").notNull().default(1),
  status: mysqlEnum("status", ["online", "offline", "unknown"]).notNull().default("unknown"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Nvr = typeof nvrs.$inferSelect;
export type InsertNvr = typeof nvrs.$inferInsert;

export const cameras = mysqlTable("cameras", {
  id: int("id").autoincrement().primaryKey(),
  nvrId: int("nvrId"),
  channel: int("channel").notNull().default(1),
  name: varchar("name", { length: 120 }).notNull(),
  location: varchar("location", { length: 120 }).notNull(),
  protocol: mysqlEnum("protocol", ["ONVIF", "RTSP"]).notNull().default("ONVIF"),
  stream: text("stream").notNull(),
  status: mysqlEnum("status", ["online", "offline"]).notNull().default("online"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Camera = typeof cameras.$inferSelect;
export type InsertCamera = typeof cameras.$inferInsert;

export const securityEvents = mysqlTable("security_events", {
  id: int("id").autoincrement().primaryKey(),
  type: varchar("type", { length: 60 }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  camera: varchar("camera", { length: 120 }).notNull(),
  location: varchar("location", { length: 120 }).notNull(),
  severity: mysqlEnum("severity", ["high", "medium", "info"]).notNull().default("info"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type SecurityEvent = typeof securityEvents.$inferSelect;
export type InsertSecurityEvent = typeof securityEvents.$inferInsert;
