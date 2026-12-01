import http from "node:http";
import { readFile, writeFile, mkdir, readdir, rename, unlink } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFile } from "node:fs/promises";
import { createUsage } from "./core/usage.mjs";
import { accounts, anyAccount, accountRoute, accountStatus, setEnv } from "./core/accounts.mjs";
import { DEFAULT_MODELS, CHAIN, LABELS, PROVIDERS, createChain, geminiTranscribe, groqTranscribe, makeAI, testProvider, VOICES, ttsParts } from "./core/ai.mjs";
import { radarJobs } from "./core/radar.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
try { process.loadEnvFile(path.join(here, ".env")); } catch {} // claves en dev-coach/.env
const PORT = Number(process.env.PORT) || 5183;
const MODEL = "claude-opus-5-5";
// en orden: si uno está saturado (503), sin cuota (429) o no responde, se prueba el siguiente
const GEMINI_MODELS = process.env.GEMINI_MODEL ? process.env.GEMINI_MODEL.split(",").map((m) => m.trim()).filter(Boolean) : DEFAULT_MODELS;

// proveedores gratis en cadena (Gemini → Groq → Cerebras → OpenRouter); las claves viven en el .env y se cambian desde Ajustes
const ENV_VARS = { gemini: "GEMINI_API_KEY", groq: "GROQ_API_KEY", cerebras: "CEREBRAS_API_KEY", openrouter: "OPENROUTER_API_KEY" };
const ENV_FILE = path.join(process.env.DEV_DATA || here, ".env");
const keys = () => Object.fromEntries(CHAIN.map((n) => [n, process.env[ENV_VARS[n]] || ""]));
const hasFree = () => anyAccount() || CHAIN.some((n) => keys()[n]);
// la conexión elegida primero y la otra de respaldo; luego las claves gratis
// consumo de IA: una línea JSON por llamada en ai-usage.jsonl, con la función (ruta) que la pidió
const USAGE_FILE = path.join(process.env.DEV_DATA || here, "ai-usage.jsonl");
const reqCtx = new AsyncLocalStorage();
const usage = createUsage({
  load: existsSync(USAGE_FILE) ? readFileSync(USAGE_FILE, "utf8").split("\n").filter(Boolean).slice(-5000).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [],
  persist: (row) => appendFile(USAGE_FILE, JSON.stringify(row) + "\n").catch(() => {}),
  context: () => ({ route: reqCtx.getStore() }),
});
const usageRoute = async (b) => {
  if (b.clear) { usage.clear(); await writeFile(USAGE_FILE, ""); }
  return usage.summary(Number(b.days) || 0);
};
const makeChain = () => createChain(keys(), { geminiModels: GEMINI_MODELS, first: accounts(), meter: usage.meter });
let chain = makeChain();
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null; // Claude solo si no hay ninguna clave gratis

// Claude: JSON con structured outputs.
async function claudeJson({ system, messages, schema, effort }) {
  const msg = await client.messages.parse({
    model: MODEL,
    max_tokens: 4096,
    output_config: { effort, format: zodOutputFormat(schema) },
    ...(system && { system }),
    messages,
  });
  refusalCheck(msg);
  if (!msg.parsed_output) throw new Error("No se pudo leer la respuesta del modelo.");
  return msg.parsed_output;
}
const json = (args) => (hasFree() || !client ? chain(args) : claudeJson(args));


function refusalCheck(msg) {
  if (msg.stop_reason === "refusal") throw Object.assign(new Error("El modelo rechazó esta petición."), { status: 422 });
}

// chat sin Gemini: Claude con respaldo de modelo en el servidor
async function claudeChat({ system, messages }) {
  const msg = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 1024,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system,
    messages,
  });
  refusalCheck(msg);
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
}


// dictado: audio WAV en base64 → texto (solo con Gemini; Claude no recibe audio)
// dictado: Whisper en este Mac (gratis, sin cuota). Si fallara, Gemini como respaldo.
let whisper;
function getWhisper() {
  if (!whisper) whisper = (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.cacheDir = path.join(process.env.DEV_DATA || here, "models");
    return pipeline("automatic-speech-recognition", "onnx-community/whisper-base", { dtype: "q8", device: "cpu" });
  })().catch((e) => { whisper = null; throw e; });
  return whisper;
}
// WAV PCM 16 bits mono (lo que envía la app) → Float32Array
function wavSamples(b64) {
  const buf = Buffer.from(String(b64 || ""), "base64");
  let o = 12;
  while (o + 8 <= buf.length && buf.toString("ascii", o, o + 4) !== "data") o += 8 + buf.readUInt32LE(o + 4);
  const pcm = buf.subarray(o + 8), out = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = pcm.readInt16LE(i * 2) / 32768;
  return out;
}
let asrQueue = Promise.resolve();
async function localTranscript(audio) {
  const job = asrQueue.then(async () => {
    const pcm = wavSamples(audio);
    // sin voz Whisper se inventa palabras ("you", "thank you"): si casi no hay sonido, no hay texto
    let loud = 0; for (const v of pcm) if (Math.abs(v) > 0.05) loud++;
    if (loud < 1600) return ""; // < 0,1 s por encima del ruido
    const asr = await getWhisper();
    const { text } = await asr(pcm, { chunk_length_s: 30, language: "spanish", task: "transcribe" });
    // Whisper escribe [BLANK_AUDIO], (silence)… cuando no hay voz
    return text.replace(/\[[^\]]*\]|\([^)]*\)/g, "").trim();
  });
  asrQueue = job.catch(() => {});
  return job;
}
async function transcribe(body) {
  try { return { text: await localTranscript(body.audio) }; }
  catch (e) {
    console.warn("Whisper falló, uso Gemini:", e.message);
  }
  const k = keys();
  if (k.gemini) try { return { text: await geminiTranscribe(chain, body.audio) }; } catch (e) { console.warn("Gemini no transcribió:", e.message); }
  if (k.groq) return { text: await groqTranscribe(k.groq, body.audio) };
  throw Object.assign(new Error("No pude transcribir tu voz. Escribe tu respuesta."), { status: 500 });
}


// voz natural del entrevistador: Kokoro (modelo abierto, corre en este Mac, gratis y sin límites)
const TTS_DIR = path.join(process.env.DEV_DATA || here, "tts-cache");
mkdirSync(TTS_DIR, { recursive: true });
const ttsFile = (key) => path.join(TTS_DIR, createHash("sha1").update(key).digest("hex") + ".wav");
let kokoro; // se carga la primera vez (descarga ~90 MB una sola vez)
async function getKokoro() {
  if (!kokoro) kokoro = (async () => {
    const { env } = await import("@huggingface/transformers");
    env.cacheDir = path.join(process.env.DEV_DATA || here, "models");
    const { KokoroTTS } = await importQuiet("kokoro-js");
    return KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  })().catch((e) => { kokoro = null; throw e; });
  return kokoro;
}
let queue = Promise.resolve(); // una síntesis cada vez: el modelo no es reentrante
async function tts(body) {
  const text = String(body.text || "").slice(0, 4000).trim();
  if (!text) throw Object.assign(new Error("Texto vacío."), { status: 400 });
  const { voice, other, parts } = ttsParts(text, body.voice, body.voice2);
  const cached = ttsFile(`kokoro|${voice}|${other}|${text}`);
  if (existsSync(cached)) return readFile(cached);
  const job = queue.then(async () => {
    const model = await getKokoro();
    const pcm = [];
    for (const p of parts) {
      const a = await model.generate(p.text, { voice: p.voice });
      pcm.push(a.audio, new Float32Array(Math.round(a.sampling_rate * 0.35))); // pausa entre turnos
    }
    return wav24k(pcm);
  });
  queue = job.catch(() => {});
  const wav = await job;
  await writeFile(cached, wav);
  return wav;
}
function wav24k(chunks, rate = 24000) {
  const n = chunks.reduce((t, c) => t + c.length, 0), buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  let o = 44;
  for (const c of chunks) for (const v of c) { buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 0x7fff), o); o += 2; }
  return buf;
}

const AI = makeAI({ json, chatReply: (args) => (hasFree() || !client ? chain(args) : claudeChat(args)) });

// Ajustes → Proveedores de IA: dice qué claves hay (nunca las devuelve), las guarda en el .env y las prueba
const err = (msg, status, code) => Object.assign(new Error(msg), { status, code });
// Ajustes → Proveedores de IA: qué hay (las claves nunca se devuelven), elegir Claude o Gemini, iniciar sesión, probar y guardar claves
async function keysRoute(b) {
  const acc = await accountRoute(b, { envFile: ENV_FILE, onChange: () => (chain = makeChain()) });
  if (acc) return acc;
  if (b.test) { await testProvider(b.test, b.key || keys()[b.test] || ""); return { ok: true }; }
  if (b.set) {
    const vars = {};
    for (const [n, v] of Object.entries(b.set)) {
      const val = String(v || "").trim();
      if (!ENV_VARS[n] || /[\s"'=]/.test(val)) throw err("Esa clave no tiene un formato válido.", 400);
      vars[ENV_VARS[n]] = val;
    }
    await setEnv(ENV_FILE, vars); chain = makeChain();
  }
  return { ...accountStatus(), providers: CHAIN.map((n) => ({ id: n, label: LABELS[n], set: Boolean(keys()[n]), url: PROVIDERS[n]?.keyUrl || "https://aistudio.google.com/apikey" })) };
}

// ---------- perfiles y progreso en SQLite (progress.db junto al .env del usuario) ----------
// profiles: una persona por perfil, con PIN opcional. states: el progreso actual de cada perfil.
// snapshots: una copia por perfil y día (últimos 90), para poder volver atrás.
const db = new DatabaseSync(path.join(process.env.DEV_DATA || here, "progress.db"));
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS profiles (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pin TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS states (profile INTEGER PRIMARY KEY REFERENCES profiles(id), json TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS snapshots (profile INTEGER NOT NULL REFERENCES profiles(id), day TEXT NOT NULL, json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (profile, day));`);
// versión anterior (un solo usuario): sus tablas se pasan al primer perfil y se dejan intactas
if (!db.prepare("SELECT 1 FROM profiles").get() && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'state'").get()) {
  const old = db.prepare("SELECT json, updated_at FROM state WHERE id = 1").get();
  if (old) {
    db.exec("BEGIN");
    db.prepare("INSERT INTO profiles (id, name, created_at) VALUES (1, 'Mi plan', ?)").run(new Date().toISOString());
    db.prepare("INSERT INTO states (profile, json, updated_at) VALUES (1, ?, ?)").run(old.json, old.updated_at);
    db.exec("INSERT INTO snapshots (profile, day, json, updated_at) SELECT 1, day, json, updated_at FROM backups");
    db.exec("COMMIT");
  }
}

// sesión: el perfil abierto en la ventana (app local de una sola ventana)
let active = null, failures = 0, lockedUntil = 0;
const fail = (status, msg) => { throw Object.assign(new Error(msg), { status }); };
const me = () => active ?? fail(401, "Elige tu perfil para continuar.");
const hashPin = (pin) => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(pin, salt, 32).toString("hex")}`; };
const pinOk = (pin, stored) => { const [salt, h] = stored.split(":"); return timingSafeEqual(Buffer.from(h, "hex"), scryptSync(String(pin || ""), salt, 32)); };
function cleanProfile({ name, pin }) {
  name = String(name || "").trim().replace(/\s+/g, " ");
  if (!name || name.length > 30) fail(400, "Escribe un nombre de 1 a 30 caracteres.");
  if (pin != null && pin !== "" && !/^\d{4,8}$/.test(String(pin))) fail(400, "El PIN debe tener de 4 a 8 números.");
  return { name, pin: pin ? hashPin(String(pin)) : null };
}
const profilesList = () => ({ active, profiles: db.prepare("SELECT id, name, pin IS NOT NULL AS hasPin FROM profiles ORDER BY name").all().map((p) => ({ ...p, hasPin: !!p.hasPin })) });
function profileCreate(body) {
  const { name, pin } = cleanProfile(body);
  try { active = Number(db.prepare("INSERT INTO profiles (name, pin, created_at) VALUES (?, ?, ?)").run(name, pin, new Date().toISOString()).lastInsertRowid); }
  catch { fail(409, "Ya hay un perfil con ese nombre."); }
  return profilesList();
}
function login({ id, pin }) {
  if (Date.now() < lockedUntil) fail(429, "Demasiados intentos. Espera 30 segundos.");
  const p = db.prepare("SELECT id, pin FROM profiles WHERE id = ?").get(Number(id)) ?? fail(404, "Ese perfil no existe.");
  if (p.pin && !pinOk(pin, p.pin)) {
    if (++failures >= 5) { failures = 0; lockedUntil = Date.now() + 30000; }
    fail(403, "PIN incorrecto.");
  }
  failures = 0; active = p.id;
  return profilesList();
}
const logout = () => { active = null; return {}; };
// cambia nombre y/o PIN del perfil abierto; pin "" lo quita, sin pin lo deja como está
function profileUpdate(body) {
  const id = me(), { name, pin } = cleanProfile(body);
  try { db.prepare("UPDATE profiles SET name = ? WHERE id = ?").run(name, id); } catch { fail(409, "Ya hay un perfil con ese nombre."); }
  if (body.pin !== undefined) db.prepare("UPDATE profiles SET pin = ? WHERE id = ?").run(pin, id);
  return profilesList();
}

const isState = (x) => x && typeof x === "object" && !Array.isArray(x) && typeof x.start === "string" && x.days && typeof x.days === "object" && Array.isArray(x.deck);
function stateGet() {
  cloudPull(me()); // si el móvil (u otro equipo) dejó en la nube un progreso más nuevo, se adopta
  const row = db.prepare("SELECT json, updated_at FROM states WHERE profile = ?").get(me());
  return row ? { state: JSON.parse(row.json), updated_at: row.updated_at } : {};
}
// todos los perfiles con su progreso (para el recordatorio de Electron)
export const allStates = () => db.prepare("SELECT p.id, p.name, s.json FROM profiles p JOIN states s ON s.profile = p.id").all().map((r) => ({ id: r.id, name: r.name, state: JSON.parse(r.json) }));
function stateSave({ state, keepPrevious }) {
  const id = me();
  if (!isState(state)) fail(400, "Progreso no válido.");
  const json = JSON.stringify(state), now = new Date().toISOString();
  if (json.length > 5e6) fail(413, "Progreso demasiado grande.");
  // al importar o restaurar, el progreso que se reemplaza queda guardado aparte
  if (keepPrevious) db.prepare("INSERT OR REPLACE INTO snapshots (profile, day, json, updated_at) SELECT profile, ?, json, ? FROM states WHERE profile = ?").run(`${new Date().toLocaleString("sv").slice(0, 16)} (antes de reemplazar)`, now, id);
  db.prepare("INSERT INTO states (profile, json, updated_at) VALUES (?, ?, ?) ON CONFLICT(profile) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at").run(id, json, now);
  db.prepare("INSERT INTO snapshots (profile, day, json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(profile, day) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at").run(id, new Date().toLocaleDateString("sv"), json, now); // día local
  db.prepare("DELETE FROM snapshots WHERE profile = ? AND day NOT IN (SELECT day FROM snapshots WHERE profile = ? ORDER BY day DESC LIMIT 90)").run(id, id);
  cloudSchedule(id, state);
  return { updated_at: now };
}
const backupsList = () => { const id = me(); return { cloud: cloudStatus.get(id) || null, backups: db.prepare("SELECT day, updated_at, length(json) AS size FROM snapshots WHERE profile = ? ORDER BY day DESC").all(id) }; };

// ---------- copia en una carpeta sincronizada (Google Drive, iCloud Drive, Dropbox) ----------
// solo se escribe dentro de <carpeta>/Dev Coach/<perfil>/: progreso.json (lo último) y una copia por día (30 días)
const cloudStatus = new Map(), cloudPending = new Map();
function cloudSchedule(id, state) {
  if (!state.cloud?.dir) return;
  clearTimeout(cloudPending.get(id));
  cloudPending.set(id, setTimeout(() => cloudWrite(id), 15000)); // agrupa cambios seguidos en una sola escritura
}
async function cloudWrite(id) {
  clearTimeout(cloudPending.get(id)); cloudPending.delete(id);
  const row = db.prepare("SELECT p.name, s.json, s.updated_at FROM profiles p JOIN states s ON s.profile = p.id WHERE p.id = ?").get(id);
  const state = row && JSON.parse(row.json), dir = state?.cloud?.dir;
  if (!dir) return null;
  try {
    if (!path.isAbsolute(dir) || !existsSync(dir) || !statSync(dir).isDirectory()) throw new Error("La carpeta no está disponible. ¿Está abierta la app de Google Drive?");
    const folder = cloudFolder(dir, row.name, id);
    await mkdir(folder, { recursive: true });
    // updated_at: cuándo se guardó este progreso; quien lea el archivo lo adopta solo si es más nuevo que el suyo
    const now = new Date(), body = JSON.stringify({ app: "devcoach", version: 1, exported_at: now.toISOString(), updated_at: row.updated_at, device: "mac", profile: row.name, state }, null, 2);
    for (const name of ["progreso.json", `progreso-${now.toLocaleDateString("sv")}.json`]) {
      await writeFile(path.join(folder, `.${name}.tmp`), body); // sin archivos a medias en la nube
      await rename(path.join(folder, `.${name}.tmp`), path.join(folder, name));
    }
    const daily = (await readdir(folder)).filter((f) => /^progreso-\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
    for (const f of daily.slice(0, -30)) await unlink(path.join(folder, f));
    cloudStatus.set(id, { at: now.toISOString(), folder });
  } catch (e) { cloudStatus.set(id, { error: e.message }); }
  return cloudStatus.get(id);
}
const cloudNow = async () => ({ cloud: await cloudWrite(me()) });
const cloudFolder = (dir, name, id) => path.join(dir, "Dev Coach", name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || `perfil ${id}`);
// lectura de la nube: si progreso.json trae un progreso guardado después del de aquí (en el móvil),
// se adopta; el de aquí queda en Copias. La carpeta elegida en este Mac se conserva.
function cloudPull(id) {
  const row = db.prepare("SELECT p.name, s.json, s.updated_at FROM profiles p JOIN states s ON s.profile = p.id WHERE p.id = ?").get(id);
  const state = row && JSON.parse(row.json), dir = state?.cloud?.dir;
  if (!dir) return false;
  let f;
  try { f = JSON.parse(readFileSync(path.join(cloudFolder(dir, row.name, id), "progreso.json"), "utf8")); } catch { return false; }
  if (f?.app !== "devcoach" || !f.state || typeof f.updated_at !== "string" || !(f.updated_at > row.updated_at)) return false;
  db.prepare("INSERT OR REPLACE INTO snapshots (profile, day, json, updated_at) VALUES (?, ?, ?, ?)").run(id, `${new Date().toLocaleString("sv").slice(0, 16)} (antes de traer de la nube)`, row.json, row.updated_at);
  db.prepare("UPDATE states SET json = ?, updated_at = ? WHERE profile = ?").run(JSON.stringify({ ...f.state, cloud: state.cloud }), f.updated_at, id);
  return true;
}
const cloudPullNow = () => ({ changed: cloudPull(me()) });
// al cerrar la app no se pierde la última copia pendiente
export const flushCloud = () => Promise.all([...cloudPending.keys()].map(cloudWrite));
function backupRestore({ day }) {
  const row = db.prepare("SELECT json FROM snapshots WHERE profile = ? AND day = ?").get(me(), String(day || "")) ?? fail(404, "No hay copia de ese día.");
  return { state: JSON.parse(row.json) };
}

// phonemizer (espeak compilado con Emscripten, dentro de kokoro-js) instala al cargarse manejadores
// globales que relanzan cualquier error no capturado y tumban la app entera: se quitan justo después de cargar
async function importQuiet(spec) {
  const events = ["unhandledRejection", "uncaughtException"], before = events.map((e) => new Set(process.listeners(e)));
  try { return await import(spec); }
  finally { events.forEach((e, i) => process.listeners(e).forEach((l) => before[i].has(l) || process.off(e, l))); }
}

// para B2 Coach: la semana activa y la oferta, en un archivo junto a progress.db (solo en el Mac)
async function linkSave(b) {
  if (!process.env.DEV_DATA) return { saved: false };
  const str = (v, n) => String(v ?? "").slice(0, n);
  const link = { week: Number(b.week) || 1, theme: str(b.theme, 200), topics: str(b.topics, 600), interview: (Array.isArray(b.interview) ? b.interview : []).slice(0, 6).map((q) => str(q, 300)),
    offer: b.offer ? { title: str(b.offer.title, 160), interviewDate: /^\d{4}-\d{2}-\d{2}$/.test(b.offer.interviewDate) ? b.offer.interviewDate : "" } : null,
    englishWeight: Number(b.englishWeight) || 0, updatedAt: new Date().toISOString() };
  await writeFile(path.join(process.env.DEV_DATA, "devcoach-link.json"), JSON.stringify(link, null, 1));
  return { saved: true };
}
const routes = { "/api/usage": usageRoute, "/api/profiles": profilesList, "/api/profiles/create": profileCreate, "/api/profiles/update": profileUpdate, "/api/login": login, "/api/logout": logout, "/api/state/get": stateGet, "/api/state/save": stateSave, "/api/backups": backupsList, "/api/backups/restore": backupRestore, "/api/cloud/now": cloudNow, "/api/cloud/pull": cloudPullNow,
  "/api/quiz": AI.quiz, "/api/theory/grade": AI.theoryGrade, "/api/exercise": AI.exercise, "/api/code/review": AI.codeReview, "/api/chat": AI.chat, "/api/interview/grade": AI.interviewGrade,
  "/api/diagnose": AI.diagnose, "/api/job": AI.job, "/api/cv/parse": AI.cvParse, "/api/cv/skills": AI.cvSkills, "/api/cv/tailor": AI.cvTailor, "/api/cv/review": AI.cvReview, "/api/cv/coach": AI.cvCoach, "/api/cv/linkedin": AI.cvLinkedin, "/api/cv/market": AI.cvMarket,
  "/api/link/save": linkSave,
  "/api/radar/jobs": (b) => radarJobs(b, async (u, headers) => { const r = await fetch(u, { headers, signal: AbortSignal.timeout(20000) }); return { status: r.status, data: await r.json().catch(() => null) }; }), "/api/project/review": AI.projectReview, "/api/transcribe": transcribe, "/api/tts": tts, "/api/keys": keysRoute, "/api/plan": AI.plan };
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/config") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ provider: hasFree() ? "free" : client ? "claude" : "none", transcribe: true, tts: false, voices: VOICES }));
  // solo la propia app: una web abierta en el navegador no puede cambiar claves ni progreso con un POST a localhost
  const origin = req.headers.origin;
  if (req.method === "POST" && origin && origin !== `http://localhost:${PORT}` && origin !== `http://127.0.0.1:${PORT}`) return res.writeHead(403).end();
  if (req.method === "POST" && routes[url.pathname]) {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try {
      const out = await reqCtx.run(url.pathname, () => routes[url.pathname](JSON.parse(raw || "{}")));
      if (Buffer.isBuffer(out)) return res.writeHead(200, { "content-type": "audio/wav" }).end(out);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    } catch (err) {
      const status = err instanceof Anthropic.APIError ? err.status || 502 : err.status || 500;
      const message = !hasFree() && err instanceof Anthropic.AuthenticationError ? "Falta una clave de IA: ponla en Ajustes → Proveedores de IA." : err.message;
      console.error(url.pathname, status, err.message);
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: message, code: err.code }));
    }
    return;
  }
  const file = path.join(PUBLIC, url.pathname === "/" ? "index.html" : path.normalize(url.pathname));
  if (!file.startsWith(PUBLIC)) return res.writeHead(403).end();
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" }).end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

export const ready = new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Dev Coach → http://localhost:${PORT} (IA: ${[...accounts().map(([n]) => n), ...CHAIN.filter((n) => keys()[n])].map((n) => LABELS[n]).join(" → ") || (client ? MODEL : "sin clave")})`);
    getWhisper().catch((e) => console.warn("Dictado local no disponible:", e.message));
    resolve(PORT);
  });
});
