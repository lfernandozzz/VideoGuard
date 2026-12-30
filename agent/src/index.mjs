import "node:process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { URL } from "node:url";
import { Onvif } from "onvif";

const HOST = process.env.AGENT_HOST || "0.0.0.0";
const PORT = Number(process.env.AGENT_PORT || 8787);
const DATA_DIR = path.resolve(process.env.AGENT_DATA_DIR || "./data");
const CAMERA_FILE = path.join(DATA_DIR, "cameras.json");
const HLS_DIR = path.join(DATA_DIR, "hls");
const PROBE_TIMEOUT = Number(process.env.FFPROBE_TIMEOUT_MS || 12000);
const STREAM_STALE_TIMEOUT = Math.max(15000, Number(process.env.AGENT_STREAM_STALE_MS) || 30000);
const VIDEO_MODE = ["auto", "copy", "transcode"].includes(process.env.AGENT_VIDEO_MODE || "auto") ? (process.env.AGENT_VIDEO_MODE || "auto") : "auto";
const VIDEO_ENCODER = ["auto", "amf", "software"].includes(process.env.AGENT_VIDEO_ENCODER || "auto") ? (process.env.AGENT_VIDEO_ENCODER || "auto") : "auto";
const VIDEO_DECODER = ["auto", "d3d11va", "software"].includes(process.env.AGENT_VIDEO_DECODER || "auto") ? (process.env.AGENT_VIDEO_DECODER || "auto") : "auto";
const STARTUP_CONCURRENCY = Math.max(1, Math.min(16, Math.floor(Number(process.env.AGENT_START_CONCURRENCY) || 8)));
const FIRST_SEGMENT_TIMEOUT = Math.max(5000, Number(process.env.AGENT_FIRST_SEGMENT_TIMEOUT_MS) || 30000);
const AGENT_TOKEN = process.env.AGENT_TOKEN || "";
const AGENT_TOKEN_BUFFER = Buffer.from(AGENT_TOKEN);
const jobs = new Map();
const startingJobs = new Map();
const codecCache = new Map();
const restartTimers = new Map();
const restartAttempts = new Map();
const timestampTranscodeJobs = new Set();
const timestampWarningCounts = new Map();
let transcoderPromise;
let decoderPromise;
let activeStartupTasks = 0;
const startupWaiters = [];

fs.mkdirSync(HLS_DIR, { recursive: true });
if (!fs.existsSync(CAMERA_FILE)) fs.writeFileSync(CAMERA_FILE, "[]\n");

function readCameras() {
  try {
    const raw = fs.readFileSync(CAMERA_FILE, "utf8").replace(/^\uFEFF/, "").trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    const backup = `${CAMERA_FILE}.corrompido-${Date.now()}`;
    try { fs.copyFileSync(CAMERA_FILE, backup); } catch {}
    console.error(`Arquivo cameras.json inválido; backup salvo em ${backup}. O agente iniciou sem câmeras.`, error instanceof Error ? error.message : error);
    fs.writeFileSync(CAMERA_FILE, "[]\n");
    return [];
  }
}
function writeCameras(cameras) {
  const temporary = `${CAMERA_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(cameras, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, CAMERA_FILE);
}
function json(res, status, body) { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type,authorization", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS", "access-control-allow-private-network": "true" }); res.end(JSON.stringify(body)); }
function isPrivateClientAddress(address = "") {
  const ip = address.toLowerCase().replace(/^::ffff:/, "").split("%")[0];
  if (ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:")) return true;
  const octets = ip.split(".").map(Number);
  if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  return octets[0] === 10 || octets[0] === 127 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168) || (octets[0] === 169 && octets[1] === 254);
}
function hasValidAgentToken(req) {
  const value = req.headers.authorization;
  if (!AGENT_TOKEN_BUFFER.length || typeof value !== "string" || !value.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(value.slice(7));
  return supplied.length === AGENT_TOKEN_BUFFER.length && timingSafeEqual(supplied, AGENT_TOKEN_BUFFER);
}
function safeUrl(value) { try { const u = new URL(value); if (u.password) u.password = "***"; return u.toString(); } catch { return "[invalid-url]"; } }
function redactRtspCredentials(value) { return String(value).replace(/(rtsps?:\/\/)[^\s/@]+@/gi, "$1[credentials-redacted]@"); }
function authenticatedUrl(camera) { try { const parsed = new URL(camera.url); if (camera.username) parsed.username = camera.username; if (camera.password) parsed.password = camera.password; return parsed.toString(); } catch { return camera.url; } }
function setRtspSubtype(value, subtype) { try { const parsed = new URL(value); if (parsed.searchParams.has("subtype")) parsed.searchParams.set("subtype", String(subtype)); return parsed.toString(); } catch { return value; } }
function profileUrl(camera, profile = "secondary") {
  const authenticated = authenticatedUrl(camera);
  try {
    const parsed = new URL(authenticated);
    const hikvisionChannel = parsed.pathname.match(/\/Streaming\/Channels\/(\d+)0[12]$/i);
    if (hikvisionChannel) {
      parsed.pathname = parsed.pathname.replace(/0[12]$/, profile === "primary" ? "01" : "02");
      return parsed.toString();
    }
    if (parsed.searchParams.has("subtype")) parsed.searchParams.set("subtype", profile === "primary" ? "0" : "1");
    return parsed.toString();
  } catch { return authenticated; }
}
function rtspCandidates(camera) { const preferred = authenticatedUrl(camera); const candidates = [preferred]; if (preferred.includes("subtype=1")) candidates.push(preferred.replace("subtype=1", "subtype=0")); else if (preferred.includes("subtype=0")) candidates.push(preferred.replace("subtype=0", "subtype=1")); return [...new Set(candidates)]; }
function body(req) { return new Promise((resolve, reject) => { let raw = ""; req.on("data", chunk => { raw += chunk; if (raw.length > 1_000_000) req.destroy(); }); req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (error) { reject(error); } }); req.on("error", reject); }); }
function run(command, args, timeoutMs) { return new Promise((resolve, reject) => { const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] }); let stdout = ""; let stderr = ""; const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Tempo limite excedido ao testar o stream")); }, timeoutMs); child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; }); child.on("error", error => { clearTimeout(timer); reject(error); }); child.on("close", code => { clearTimeout(timer); if (code === 0) resolve({ stdout, stderr }); else reject(new Error(stderr.trim() || `Processo encerrou com código ${code}`)); }); }); }
function getTranscoder() {
  if (!transcoderPromise) transcoderPromise = (async () => {
    if (VIDEO_ENCODER === "software") return "libx264";
    try {
      const nullOutput = process.platform === "win32" ? "NUL" : "/dev/null";
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=128x128:r=5", "-frames:v", "1", "-c:v", "h264_amf", "-usage", "transcoding", "-quality", "speed", "-rc", "cbr", "-b:v", "512k", "-f", "null", nullOutput], 20000);
      console.log("Transcodificador AMD AMF ativo (h264_amf).");
      return "h264_amf";
    } catch (error) {
      console.warn(`AMD AMF indisponível (${error instanceof Error ? error.message : "falha no teste"}); usando libx264 pela CPU.`);
      return "libx264";
    }
  })();
  return transcoderPromise;
}
function getVideoDecoder() {
  if (!decoderPromise) decoderPromise = (async () => {
    if (VIDEO_DECODER === "software") return null;
    if (VIDEO_DECODER === "auto" && process.platform !== "win32") return null;
    try {
      const result = await run("ffmpeg", ["-hide_banner", "-hwaccels"], 10000);
      const available = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).some(line => line.trim() === "d3d11va");
      if (available) {
        console.log("Decodificação AMD D3D11VA disponível; será usada nos streams transcodificados.");
        return "d3d11va";
      }
      throw new Error("FFmpeg não lista d3d11va em -hwaccels");
    } catch (error) {
      console.warn(`D3D11VA indisponível (${error instanceof Error ? error.message : "falha no teste"}); usando decodificação por software.`);
      return null;
    }
  })();
  return decoderPromise;
}
async function probeRtsp(url, camera = {}) { let lastError; for (const inputUrl of rtspCandidates({ ...camera, url })) { try { const result = await run("ffprobe", ["-hide_banner", "-rtsp_transport", "tcp", "-v", "error", "-show_entries", "stream=index,codec_name,codec_type,width,height", "-of", "json", inputUrl], PROBE_TIMEOUT); const parsed = JSON.parse(result.stdout || "{}"); return { url: safeUrl(inputUrl), streams: parsed.streams || [] }; } catch (error) { lastError = error; } } throw lastError || new Error("Não foi possível abrir o RTSP"); }
async function resolveOnvif({ url, username, password }) { const parsed = new URL(url); const onvif = new Onvif({ url, hostname: parsed.hostname, port: parsed.port ? Number(parsed.port) : 80, username, password, timeout: PROBE_TIMEOUT, preserveAddress: true }); await onvif.connect(); const info = await onvif.device.getDeviceInformation(); const media = await onvif.media.getStreamUri({ protocol: "RTSP" }); await onvif.close(); const streamUrl = media?.uri || media?.Uri; if (!streamUrl) throw new Error("A câmera ONVIF não retornou uma URL RTSP"); return { device: info, streamUrl }; }
async function testCamera(input) { if (!input.url) throw new Error("Informe a URL RTSP ou o endpoint ONVIF"); if (input.protocol === "ONVIF") { const resolved = await resolveOnvif(input); return { protocol: "ONVIF", device: resolved.device, stream: await probeRtsp(resolved.streamUrl, input) }; } return { protocol: "RTSP", stream: await probeRtsp(input.url, input) }; }
function cameraById(id) { return readCameras().find(camera => camera.id === id); }
async function withStartupSlot(task) {
  if (activeStartupTasks >= STARTUP_CONCURRENCY) await new Promise(resolve => startupWaiters.push(resolve));
  else activeStartupTasks++;
  try { return await task(); }
  finally {
    const next = startupWaiters.shift();
    if (next) next();
    else activeStartupTasks--;
  }
}
async function chooseVideoMode(camera, profile) {
  if (VIDEO_MODE === "copy" || VIDEO_MODE === "transcode") return VIDEO_MODE;
  if (timestampTranscodeJobs.has(`${camera.id}:${profile}`)) return "transcode";
  const cacheKey = `${camera.id}:${profile}`;
  const cached = codecCache.get(cacheKey);
  if (cached) return cached.mode;
  try {
    const result = await run("ffprobe", ["-hide_banner", "-rtsp_transport", "tcp", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "default=nw=1:nk=1", profileUrl(camera, profile)], PROBE_TIMEOUT);
    const codec = result.stdout.trim().toLowerCase();
    const mode = codec === "h264" ? "copy" : "transcode";
    codecCache.set(cacheKey, { codec, mode });
    console.log(`[stream ${camera.id}] codec=${codec || "desconhecido"}; modo=${mode}`);
    return mode;
  } catch {
    console.warn(`[stream ${camera.id}] não foi possível detectar o codec; usando transcodificação de compatibilidade`);
    return "transcode";
  }
}
function hasFirstHlsSegment(job) {
  if (!fs.existsSync(job.playlist)) return false;
  try {
    const segments = fs.readFileSync(job.playlist, "utf8").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
    return segments.some(segment => {
      if (path.basename(segment) !== segment) return false;
      const segmentPath = path.join(job.dir, segment);
      return fs.existsSync(segmentPath) && fs.statSync(segmentPath).size > 0;
    });
  } catch { return false; }
}
function waitForFirstSegment(job, requestedAt, cameraId) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearInterval(checkTimer);
      clearTimeout(timeoutTimer);
      job.process.removeListener("close", processClosed);
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else {
        job.firstSegmentAt = Date.now();
        console.log(`[stream ${cameraId}] primeiro segmento em ${job.firstSegmentAt - requestedAt} ms`);
        resolve();
      }
    };
    const check = () => { if (hasFirstHlsSegment(job)) finish(); };
    const processClosed = (code, signal) => finish(new Error(`FFmpeg encerrou antes do primeiro segmento (código ${code ?? "n/a"}, sinal ${signal ?? "n/a"})`));
    const checkTimer = setInterval(check, 200);
    const timeoutTimer = setTimeout(() => {
      job.restartReason = "tempo limite aguardando o primeiro segmento";
      console.warn(`[stream ${cameraId}] ${job.restartReason} após ${FIRST_SEGMENT_TIMEOUT} ms`);
      job.process.kill("SIGTERM");
      finish(new Error(`Tempo limite de ${FIRST_SEGMENT_TIMEOUT} ms aguardando o primeiro segmento HLS`));
    }, FIRST_SEGMENT_TIMEOUT);
    job.process.once("close", processClosed);
    check();
  });
}
async function startHls(camera, profile = "secondary") {
  const jobKey = `${camera.id}:${profile}`;
  if (jobs.has(jobKey)) return jobs.get(jobKey);
  if (startingJobs.has(jobKey)) return startingJobs.get(jobKey);
  const requestedAt = Date.now();
  const pending = restartTimers.get(jobKey);
  if (pending) { clearTimeout(pending); restartTimers.delete(jobKey); }
  const starting = withStartupSlot(async () => {
    const mode = await chooseVideoMode(camera, profile);
    const encoder = mode === "copy" ? null : await getTranscoder();
    const decoder = mode === "copy" ? null : await getVideoDecoder();
    console.log(`[stream ${camera.id}] modo=${mode} (config=${VIDEO_MODE}); encoder=${encoder || "nenhum (copy)"}`);
    if (decoder) console.log(`[stream ${camera.id}] decoder=${decoder}`);
    const safeCameraId = String(camera.id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const dir = path.join(HLS_DIR, `${safeCameraId}-${profile}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const playlist = path.join(dir, "index.m3u8");
    const hwDecodeArgs = decoder ? ["-hwaccel", decoder] : [];
    const zeroCopyArgs = decoder === "d3d11va" && profile === "primary" && encoder === "h264_amf" ? ["-hwaccel_output_format", "d3d11"] : [];
    const inputArgs = ["-hide_banner", "-loglevel", "warning", ...hwDecodeArgs, ...zeroCopyArgs, "-rtsp_transport", "tcp", "-fflags", "+genpts", "-i", profileUrl(camera, profile), "-an"];
    const copyArgs = ["-c:v", "copy", "-fflags", "+genpts", "-f", "hls", "-hls_time", "2", "-hls_list_size", "6", "-hls_flags", "delete_segments", "-hls_allow_cache", "0", playlist];
    const secondaryEncodeArgs = profile === "secondary" ? ["-vf", "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=10", "-b:v", "512k", "-maxrate", "512k", "-bufsize", "1024k", "-g", "20", "-keyint_min", "20"] : ["-g", "50", "-keyint_min", "50"];
    const encoderArgs = encoder === "h264_amf" ? ["-c:v", "h264_amf", "-usage", "transcoding", "-quality", "speed", "-rc", "cbr", "-pix_fmt", "yuv420p"] : ["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-pix_fmt", "yuv420p"];
    const softwareOnlyArgs = encoder === "libx264" ? ["-sc_threshold", "0"] : [];
    const transcodeArgs = [...encoderArgs, ...secondaryEncodeArgs, ...softwareOnlyArgs, "-force_key_frames", "expr:gte(t,n_forced*2)", "-fflags", "+genpts", "-f", "hls", "-hls_time", "2", "-hls_list_size", "6", "-hls_flags", "delete_segments+independent_segments", "-hls_allow_cache", "0", playlist];
    const args = [...inputArgs, ...(mode === "copy" ? copyArgs : transcodeArgs)];
    const process = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
  const startedAt = Date.now();
  const job = { process, dir, playlist, watchdog: null, jobKey, stopped: false, firstSegmentAt: null, lastAccessAt: Date.now(), restartReason: null };
    process.stderr.on("data", data => {
      const message = String(data);
      console.log(`[stream ${camera.id}] ${redactRtspCredentials(message.trim())}`);
      if (VIDEO_MODE !== "auto" || mode !== "copy" || timestampTranscodeJobs.has(jobKey)) return;
      const warningCount = (message.match(/Non-monotonic DTS/g) || []).length;
      if (!warningCount) return;
      const totalWarnings = (timestampWarningCounts.get(jobKey) || 0) + warningCount;
      timestampWarningCounts.set(jobKey, totalWarnings);
      if (totalWarnings >= 3) {
        timestampTranscodeJobs.add(jobKey);
        job.restartReason = "timestamps RTSP fora de ordem; alternando de copy para transcode";
        console.warn(`[stream ${camera.id}] ${job.restartReason} para estabilizar o HLS`);
        process.kill("SIGTERM");
      }
    });
  process.on("close", (code, signal) => {
    if (job.watchdog) clearInterval(job.watchdog);
    jobs.delete(jobKey);
    codecCache.delete(jobKey);
    if (job.stopped) return;
    const reason = job.restartReason || "processo FFmpeg encerrou inesperadamente";
    console.warn(`[stream ${camera.id}] reinício: motivo=${reason}; código=${code ?? "n/a"}; sinal=${signal ?? "n/a"}`);
    const attempt = (restartAttempts.get(jobKey) || 0) + 1;
    restartAttempts.set(jobKey, attempt);
    const delay = Math.min(5000 * attempt, 30000) + Math.floor(Math.random() * 3000);
    console.log(`[stream ${camera.id}] reconexão ${attempt} em até ${Math.ceil(delay / 1000)}s`);
    restartTimers.set(jobKey, setTimeout(() => {
      restartTimers.delete(jobKey);
      const latest = cameraById(camera.id);
      if (latest) void startHls(latest, profile).catch(error => console.error(`[stream ${camera.id}] falha ao reiniciar:`, redactRtspCredentials(error instanceof Error ? error.stack || error.message : error)));
    }, delay));
  });
  job.watchdog = setInterval(() => {
    if (!jobs.has(jobKey)) return;
    const age = Date.now() - startedAt;
    let stale = false;
    if (fs.existsSync(playlist)) {
      stale = Date.now() - fs.statSync(playlist).mtimeMs > STREAM_STALE_TIMEOUT;
    } else {
      stale = age > STREAM_STALE_TIMEOUT;
    }
    if (!stale && age > 60000) restartAttempts.set(jobKey, 0);
    if (stale) {
      job.restartReason = "playlist sem atualização";
      console.log(`[stream ${camera.id}] ${job.restartReason}; reiniciando`);
      process.kill("SIGTERM");
    }
  }, 10000);
  jobs.set(jobKey, job);
  await waitForFirstSegment(job, requestedAt, camera.id);
  return job;
  });
  startingJobs.set(jobKey, starting);
  try { return await starting; } finally { startingJobs.delete(jobKey); }
}
function stopHls(cameraId, profile) { const jobKey = `${cameraId}:${profile}`; const pending = restartTimers.get(jobKey); if (pending) { clearTimeout(pending); restartTimers.delete(jobKey); } const job = jobs.get(jobKey); if (!job) return false; job.stopped = true; if (job.watchdog) clearInterval(job.watchdog); job.process.kill("SIGTERM"); return true; }
const idleStreamCleanup = setInterval(() => {
  const now = Date.now();
  for (const job of jobs.values()) {
    if (job.stopped || !job.firstSegmentAt || now - job.lastAccessAt < 30000) continue;
    job.stopped = true;
    if (job.watchdog) clearInterval(job.watchdog);
    console.log(`[stream ${job.jobKey}] encerrado após 30 s sem requisições de consumidores`);
    job.process.kill("SIGTERM");
  }
}, 5000);
idleStreamCleanup.unref();
function serveFile(res, file, contentType) { if (!fs.existsSync(file)) return json(res, 404, { error: "Arquivo ainda não está disponível" }); res.writeHead(200, { "content-type": contentType, "cache-control": "no-cache", "access-control-allow-origin": "*" }); fs.createReadStream(file).pipe(res); }
function servePlaylist(res, file, profile) { if (!fs.existsSync(file)) return json(res, 404, { error: "Arquivo ainda não está disponível" }); const playlist = fs.readFileSync(file, "utf8").split("\n").map(line => line.trim().endsWith(".ts") ? `${line}?profile=${profile}` : line).join("\n"); res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "cache-control": "no-cache", "access-control-allow-origin": "*" }); res.end(playlist); }
async function handler(req, res) {
  if (!isPrivateClientAddress(req.socket.remoteAddress)) return json(res, 403, { error: "Acesso permitido somente pela rede local" });
  if (req.method === "OPTIONS") return json(res, 204, {});
  if (AGENT_TOKEN_BUFFER.length < 32) return json(res, 503, { error: "Agente sem token seguro configurado; configure AGENT_TOKEN com pelo menos 32 caracteres" });
  if (!hasValidAgentToken(req)) return json(res, 401, { error: "Token do agente inválido ou ausente" });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean);
  try {
  if (req.method === "GET" && url.pathname === "/api/health") return json(res, 200, { ok: true, service: "videoguard-agent", version: "0.1.0", ffmpeg: true });
  if (req.method === "GET" && url.pathname === "/api/cameras") return json(res, 200, { cameras: readCameras().map(({ password, ...camera }) => camera) });
  if (req.method === "POST" && url.pathname === "/api/cameras/test") return json(res, 200, await testCamera(await body(req)));
  if (req.method === "POST" && url.pathname === "/api/cameras") { const input = await body(req); const camera = { id: input.id || randomUUID(), name: input.name, protocol: input.protocol || "RTSP", url: input.url, onvifUrl: input.onvifUrl, username: input.username, password: input.password, createdAt: new Date().toISOString() }; if (!camera.name || !camera.url) return json(res, 400, { error: "name e url são obrigatórios" }); const cameras = readCameras().filter(item => item.id !== camera.id); cameras.push(camera); writeCameras(cameras); return json(res, 201, { camera: { ...camera, password: undefined } }); }
  if (req.method === "POST" && parts[0] === "api" && parts[1] === "streams" && parts[3] === "test") { const camera = cameraById(parts[2]); if (!camera) return json(res, 404, { error: "Câmera não encontrada" }); return json(res, 200, await testCamera(camera)); }
  if (req.method === "DELETE" && parts[0] === "api" && parts[1] === "streams" && parts.length === 3) { const profile = url.searchParams.get("profile") === "primary" ? "primary" : "secondary"; return json(res, 200, { stopped: stopHls(parts[2], profile), profile }); }
  if (req.method === "GET" && parts[0] === "api" && parts[1] === "streams" && parts.length === 4) {
    const camera = cameraById(parts[2]);
    if (!camera) return json(res, 404, { error: "Câmera não encontrada" });
    const profile = url.searchParams.get("profile") === "primary" ? "primary" : "secondary";
    const jobKey = `${camera.id}:${profile}`;
    const job = jobs.get(jobKey);
    if (!job) {
      if (!startingJobs.has(jobKey)) {
        void startHls(camera, profile).catch(error => console.warn(`[stream ${camera.id}] falha ao iniciar: ${redactRtspCredentials(error instanceof Error ? error.message : error)}`));
      }
      return json(res, 503, { error: "Stream iniciando; tente novamente em instantes" });
    }
    if (job.stopped) return json(res, 503, { error: "Stream encerrando; tente novamente em instantes" });
    job.lastAccessAt = Date.now();
    if (!job.firstSegmentAt) return json(res, 503, { error: "Aguardando o primeiro segmento do stream" });
    const file = parts[3];
    const filePath = file === "index.m3u8" ? job.playlist : path.join(job.dir, file);
    return file === "index.m3u8" ? servePlaylist(res, filePath, profile) : serveFile(res, filePath, "video/mp2t");
  }
  if (req.method === "GET" && parts[0] === "hls" && parts.length === 3) return serveFile(res, path.join(HLS_DIR, parts[1], parts[2]), parts[2].endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t");
  return json(res, 404, { error: "Rota não encontrada" });
 } catch (error) { const message = error instanceof Error ? error.message : "Falha no agente"; console.error(redactRtspCredentials(error instanceof Error ? error.stack || message : message)); return json(res, 502, { error: redactRtspCredentials(message) }); } }

http.createServer(handler).listen(PORT, HOST, () => console.log(`VideoGuard Agent ouvindo em http://${HOST}:${PORT}`));
process.on("SIGINT", () => { for (const job of jobs.values()) job.process.kill("SIGTERM"); process.exit(0); });
