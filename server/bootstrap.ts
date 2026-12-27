import { getDb } from "./db";

const statements = [
  `CREATE TABLE IF NOT EXISTS locations (
    id int NOT NULL AUTO_INCREMENT,
    name varchar(120) NOT NULL,
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  )`,
  `CREATE TABLE IF NOT EXISTS nvrs (
    id int NOT NULL AUTO_INCREMENT,
    name varchar(120) NOT NULL,
    manufacturer varchar(60) NOT NULL,
    host varchar(180) NOT NULL,
    rtspPort int NOT NULL DEFAULT 554,
    username varchar(120) NOT NULL,
    password text NOT NULL,
    channelCount int NOT NULL DEFAULT 1,
    status enum('online','offline','unknown') NOT NULL DEFAULT 'unknown',
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  )`,
  `CREATE TABLE IF NOT EXISTS cameras (
    id int NOT NULL AUTO_INCREMENT,
    nvrId int NULL,
    channel int NOT NULL DEFAULT 1,
    name varchar(120) NOT NULL,
    location varchar(120) NOT NULL,
    protocol enum('ONVIF','RTSP') NOT NULL DEFAULT 'ONVIF',
    stream text NOT NULL,
    status enum('online','offline') NOT NULL DEFAULT 'online',
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  )`,
  `CREATE TABLE IF NOT EXISTS security_events (
    id int NOT NULL AUTO_INCREMENT,
    type varchar(60) NOT NULL,
    title varchar(160) NOT NULL,
    camera varchar(120) NOT NULL,
    location varchar(120) NOT NULL,
    severity enum('high','medium','info') NOT NULL DEFAULT 'info',
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  )`,
];

export async function ensureSchema() {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] DATABASE_URL ausente; o painel usará dados de exemplo.");
    return;
  }
  const connection = (db as unknown as { $client: { query: (sql: string) => Promise<unknown> } }).$client;
  for (const statement of statements) {
    await connection.query(statement);
  }
  console.log("[Database] Esquema verificado.");
}
