import { AREAS, AREA, WEEKS, DAILY, DAYS, STANDARD, usePlan } from "./plan.js";
import { weekSummary, summaryText, summaryDelta, readiness, weights, verdict } from "./summary.js";
import { createEditor } from "./editor.js";

// ---------- estado ----------
const KEY = "devcoach.v1";
const today = () => new Date().toISOString().slice(0, 10);
const DEFAULTS = () => ({ start: today(), days: {}, deck: [], results: [], voice: "", rate: 1 });
// el progreso vive en SQLite (servidor local); localStorage queda solo como copia rápida
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
  return d;
}

// ---------- inicio de sesión: cada persona tiene su perfil (PIN opcional) y su propio plan ----------
// pantalla completa sobre la app hasta que se elige o se crea un perfil
function profileGate() {
  const h = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shell = document.querySelector(".shell");
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "login"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-labelledby", "login-h");
    document.body.append(box); shell.inert = true;
    const done = (P) => { box.remove(); shell.inert = false; resolve(P); };
    const newForm = (first) => `
      <form id="new" class="login-new">
        <h3>${first ? "Crea tu perfil para empezar" : "Nuevo perfil"}</h3>
        <label>Nombre <input type="text" id="n-name" maxlength="30" autocomplete="off" required></label>
        <label>PIN (opcional, 4 a 8 números) <input type="password" id="n-pin" inputmode="numeric" pattern="\\d{4,8}" maxlength="8" autocomplete="new-password"></label>
        <p class="muted">Con PIN, nadie más puede abrir tu plan desde este ${window.MOBILE ? "teléfono" : "Mac"}.</p>
        <button class="primary" type="submit">Crear y entrar</button>
      </form>`;
    const render = (P, msg = "") => {
      const first = !P.profiles.length;
      box.innerHTML = `<div class="login-card">
        <div class="brand"><div class="logo" aria-hidden="true">&lt;/&gt;</div><h1>Dev <span class="ghost">Coach</span><small>Junior React · 8 semanas</small></h1></div>
        <h2 id="login-h">${first ? "Bienvenido" : "¿Quién va a practicar?"}</h2>
        ${first ? "" : `<div class="who-list">${P.profiles.map((p) => `<button type="button" class="who-btn" data-id="${p.id}" data-pin="${p.hasPin}" data-name="${h(p.name)}">
          <span class="avatar" aria-hidden="true">${h(p.name[0].toUpperCase())}</span><span>${h(p.name)}</span>${p.hasPin ? '<span class="muted">· con PIN</span>' : ""}</button>`).join("")}</div>
          <form id="pin-form" hidden><label><span id="pin-l">PIN</span> <input type="password" id="pin" inputmode="numeric" maxlength="8" autocomplete="current-password"></label>
          <button class="primary" type="submit">Entrar</button></form>
          <details id="add"><summary>Añadir otra persona</summary>${newForm(false)}</details>`}
        ${first ? newForm(true) : ""}
        <p class="status error" id="login-st" role="alert">${h(msg)}</p></div>`;
      const st = box.querySelector("#login-st"), err = (e) => { st.textContent = e.message; };
      let chosen;
      box.querySelectorAll(".who-btn").forEach((b) => b.onclick = () => {
        chosen = +b.dataset.id; st.textContent = "";
        box.querySelectorAll(".who-btn").forEach((x) => x.setAttribute("aria-pressed", x === b));
        if (b.dataset.pin !== "true") return post("/api/login", { id: chosen }).then(done, err);
        const f = box.querySelector("#pin-form"); f.hidden = false;
        box.querySelector("#pin-l").textContent = `PIN de ${b.dataset.name}`;
        box.querySelector("#pin").value = ""; box.querySelector("#pin").focus();
      });
      box.querySelector("#pin-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        post("/api/login", { id: chosen, pin: box.querySelector("#pin").value }).then(done, (e2) => { err(e2); box.querySelector("#pin").select(); });
      });
      box.querySelector("#new").addEventListener("submit", (e) => {
        e.preventDefault();
        post("/api/profiles/create", { name: box.querySelector("#n-name").value, pin: box.querySelector("#n-pin").value }).then((P) => done({ ...P, created: true }), err);
      });
      (box.querySelector(".who-btn") || box.querySelector("#n-name")).focus();
    };
    post("/api/profiles", {}).then((P) => P.active ? done(P) : render(P), (e) => render({ profiles: [] }, e.message));
  });
}
const PROFILES = await profileGate();
const ME = PROFILES.profiles.find((p) => p.id === PROFILES.active);
const LOCAL = `${KEY}.${ME.id}`; // copia rápida por perfil
const stored = await post("/api/state/get", {}).catch(() => ({}));
const S = Object.assign(DEFAULTS(), stored.state || {});
// una sola lista de ofertas (S.offers) y varios planes (S.plans); S.job y S.plan siguen siendo la oferta y el plan activos.
// Estados de antes: la oferta objetivo, las ofertas del CV y el plan a medida pasan a esas listas
(function migrateJobs() {
  const id = () => Math.random().toString(36).slice(2, 9);
  S.offers ||= []; S.plans ||= [];
  if (S.job && !S.job.id) {
    S.job.id = id();
    S.offers.unshift({ id: S.job.id, title: S.job.title, text: S.job.text || "", link: "", weights: S.job.weights, extras: S.job.extras || [], english: S.job.english || "", date: S.job.date });
  }
  if (S.cv?.offers) {
    for (const o of S.cv.offers) if (!S.offers.some((x) => x.id === o.id)) S.offers.push({ id: o.id, title: o.title, text: o.text, link: "", date: S.cv.baseAt || "" });
    S.cv.versions?.forEach((v) => { if (v.offerId === "job") v.offerId = S.job?.id; });
    delete S.cv.offers;
  }
  if (S.plan && !S.plan.id) { S.plan.id = id(); S.plan.offerId = S.job?.id || null; S.plans.push({ ...S.plan }); S.planId = S.plan.id; }
})();
usePlan(S);
if (S.plan) document.querySelectorAll(".brand small").forEach((e) => (e.textContent = `Plan a medida · ${S.plan.weeks.length} semanas`));
let saveTimer;
// guarda ya lo pendiente, cierra la sesión y vuelve a la pantalla de perfiles
async function logout() {
  clearTimeout(saveTimer);
  await post("/api/state/save", { state: S }).catch(() => {});
  await post("/api/logout", {});
  location.reload();
}
const save = () => {
  try { localStorage.setItem(LOCAL, JSON.stringify(S)); } catch {}
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => post("/api/state/save", { state: S }).catch((e) => console.warn("No se guardó el progreso:", e.message)), 300);
  clearTimeout(linkTimer);
  linkTimer = setTimeout(() => post("/api/link/save", linkData()).catch(() => {}), 2000);
};
let linkTimer;
// lo que B2 Coach necesita para su situación del día: semana, temas, preguntas y oferta (sin datos personales ni CV)
function linkData() {
  const w = WEEKS[currentWeek()], o = activeOffer();
  return { week: currentWeek() + 1, theme: w.theme, topics: w.topics, interview: w.interview,
    offer: S.job ? { title: S.job.title, interviewDate: o?.interviewDate || "" } : null,
    englishWeight: weights(S).english || 0, updatedAt: new Date().toISOString() };
}
let replacing = false; // al reemplazar el progreso, la página vieja no debe volver a guardar el suyo al recargar
// al volver a la ventana: si en la nube hay un progreso más nuevo (del móvil), se recarga con él
addEventListener("visibilitychange", async () => {
  if (document.hidden || !S.cloud?.dir && !window.MOBILE) return;
  const { changed } = await post("/api/cloud/pull", {}).catch(() => ({}));
  if (changed) { replacing = true; location.reload(); }
});
addEventListener("beforeunload", () => !replacing && navigator.sendBeacon?.("/api/state/save", new Blob([JSON.stringify({ state: S })], { type: "application/json" })));
save();
// reemplaza todo el progreso (importar o restaurar una copia) y recarga la app
async function replaceState(next) {
  replacing = true; clearTimeout(saveTimer);
  await post("/api/state/save", { state: Object.assign(DEFAULTS(), next), keepPrevious: true });
  try { localStorage.setItem(LOCAL, JSON.stringify(Object.assign(DEFAULTS(), next))); } catch {}
  location.reload();
}

const dayIndex = () => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(S.start)) / 864e5));
const off = () => S.weekOffset || 0; // semanas saltadas por el test de nivel
const currentWeek = () => Math.min(WEEKS.length - 1, Math.floor(dayIndex() / 7) + off());
let selWeek = currentWeek();
const dayKey = () => `d${dayIndex()}`;
let onTaskDone = null; // «Hoy» repinta sus pasos cuando una práctica se completa
function markDone(task) {
  S.days[dayKey()] = { ...(S.days[dayKey()] || {}), [task]: true };
  save(); onTaskDone?.();
}

// ---------- iconos (trazo, estilo Lucide) y anillo de puntuación ----------
const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  mic: svg('<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4M8 22h8"/>'),
  headphones: svg('<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>'),
  flame: svg('<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>'),
  target: svg('<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>'),
};
// puntuación 0-100 como anillo (naranja → rosa), con el número en el centro
function ring(score, label) {
  const v = Math.max(0, Math.min(100, Math.round(score))), c = 2 * Math.PI * 44;
  return `<div class="ring" role="img" aria-label="${esc(label)}: ${v} de 100"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44" fill="none" stroke-width="10"/>
    <circle class="val" cx="50" cy="50" r="44" fill="none" stroke-width="10" stroke-dasharray="${(c * v) / 100} ${c}"/></svg><div><b>${v}</b><span>${esc(label)}</span></div></div>`;
}
// resumen fijo en la barra lateral: nivel actual y racha
function sideStats() {
  const box = document.getElementById("side-stats"); if (!box) return;
  box.innerHTML = `<div class="who"><span class="avatar" aria-hidden="true">${esc(ME.name[0].toUpperCase())}</span><div><b>${esc(ME.name)}</b>
      <button class="link" id="switch">Cambiar de perfil</button></div></div>
`;
  box.querySelector("#switch").onclick = logout;
}

// ---------- utilidades ----------
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const announce = (t) => { $("#live").textContent = t; };

// ---------- sin internet o sin cuota: aviso con lo que sí funciona ----------
const NET = {
  offline: "Sin conexión a internet.",
  quota: "Se agotó por ahora la cuota gratuita de Gemini; se recupera sola (normalmente en minutos u horas).",
};
function showNet(code) {
  const box = document.getElementById("net"); if (!box) return;
  if (!code) { box.hidden = true; return; }
  box.innerHTML = `<p><strong>${NET[code]}</strong> Siguen funcionando: Repaso, el plan y volver a ejecutar los tests de un ejercicio ya abierto.
    Generar preguntas y ejercicios, las entrevistas y las revisiones necesitan la IA.</p><button class="secondary" type="button" aria-label="Cerrar aviso">✕</button>`;
  box.querySelector("button").onclick = () => (box.hidden = true);
  box.hidden = false;
}
addEventListener("offline", () => showNet("offline"));
addEventListener("online", () => showNet(null));
async function api(path, body, { silent = false } = {}) {
  if (!navigator.onLine && !["/api/tts", "/api/transcribe"].includes(path)) {
    if (!silent) showNet("offline");
    throw Object.assign(new Error(NET.offline), { code: "offline" });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 200000);
  try {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Error ${r.status}`), { code: data.code });
    return data;
  } catch (e) {
    if (e.code && !silent) showNet(e.code);
    throw Object.assign(new Error(e.name === "AbortError" ? "La IA tardó más de 3 minutos. Inténtalo otra vez." : e.message), { code: e.code });
  } finally { clearTimeout(timer); }
}

// voz del entrevistador (Kokoro; si falla, la del sistema)
function voices() { return speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en")); }
const VOICE_INFO = { af_heart: "Heart · mujer, cálida", am_michael: "Michael · hombre, natural", af_bella: "Bella · mujer, expresiva", am_puck: "Puck · hombre, animado" };
let player = new Audio();
const audioCache = new Map();
function stopAudio() { player.pause(); speechSynthesis.cancel(); window.MOBILE?.stop(); }

// móvil: la voz natural (Kokoro, ~90 MB) se descarga la primera vez; se muestra el avance
if (window.MOBILE) {
  let box, last = -1;
  window.MOBILE.onVoiceProgress = ({ file, loaded, total }) => {
    if (!/onnx/.test(file) || !total) return;
    const p = Math.floor((100 * loaded) / total);
    if (p === last) return; last = p;
    box ??= Object.assign(document.body.appendChild(document.createElement("div")), { className: "toast", role: "status" });
    box.textContent = `Descargando la voz natural (solo la primera vez): ${p} %`;
    if (p >= 100) { setTimeout(() => box?.remove(), 2000); box = null; }
  };
}
// pide (una sola vez) el audio de un texto; sirve también para precargar
function audioUrl(text, voices) {
  const [voice, voice2] = voices || [CFG.voices?.includes(S.voice) ? S.voice : CFG.voices?.[0]];
  const key = `${voice}|${voice2}|${text}`;
  if (!audioCache.has(key)) {
    const p = fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, voice, voice2 }) })
      .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status); return URL.createObjectURL(await r.blob()); });
    p.catch(() => audioCache.delete(key));
    audioCache.set(key, p);
  }
  return audioCache.get(key);
}
const prefetch = (voices, ...texts) => cfgReady.then(() => CFG.tts && texts.forEach((t) => audioUrl(t, voices).catch(() => {})));

// la voz del sistema menos robótica en español: Premium/Mejorada > Siri > Mónica/Paulina/Jorge > cualquier es-*
const spanishVoices = () => voices().filter((v) => /^es[-_]/i.test(v.lang) && !/Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley/.test(v.name));
function bestSystemVoice() {
  const es = spanishVoices();
  return es.find((v) => /Premium|Mejorada|Enhanced/i.test(v.name)) || es.find((v) => /Siri/i.test(v.name))
    || es.find((v) => /^(Mónica|Monica|Paulina|Jorge|Juan|Marisol|Diego|Angélica)/.test(v.name)) || es[0] || voices()[0];
}
function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 9000);
}

async function speak(text, rate = S.rate, voices) {
  stopAudio();
  await cfgReady;
  if (CFG.tts) {
    try {
      const slow = setTimeout(() => toast("Preparando el audio… (la primera vez de un texto largo tarda un poco)"), 1500);
      const url = await audioUrl(text, voices).finally(() => clearTimeout(slow));
      player = new Audio(url);
      player.playbackRate = rate; // conserva el tono
      await new Promise((resolve) => { player.onended = player.onpause = player.onerror = resolve; player.play().catch(resolve); });
      return;
    } catch (e) {
      console.warn("Voz natural no disponible, uso la del sistema:", e.message);
      if (!speak.warned) {
        speak.warned = true;
        toast(window.MOBILE ? "La voz natural falló; uso la de Android." : "La voz natural falló; uso la voz del Mac.");
      }
      if (window.MOBILE) return window.MOBILE.speak(text, rate);
    }
  }
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text.replace(/^[AB]:\s*/gm, ""));
    u.lang = "es-ES"; u.rate = rate;
    const v = voices().find((v) => v.name === S.voice) || bestSystemVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.onend = u.onerror = resolve;
    speechSynthesis.speak(u);
  });
}

// voz → texto. En Electron el reconocimiento del navegador no funciona: se graba y lo transcribe Whisper en el Mac.
const SR = navigator.userAgent.includes("Electron") ? null : window.SpeechRecognition || window.webkitSpeechRecognition;
let CFG = {};
const cfgReady = fetch("/api/config").then((r) => r.json()).then((c) => { CFG = c; if (location.hash === "#today" || !location.hash) go("today"); }).catch(() => {});

// graba hasta listenOnce.stop() (o 2 min), convierte a WAV 16 kHz mono y lo transcribe en el servidor
// autoStop: corta solo cuando hablas y luego callas `pause` ms; si nadie habla en 12 s, para sin transcribir
async function recordWav(onPhase, { autoStop, pause = 2000, onLevel } = {}) {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { throw new Error("Permite el micrófono (Ajustes del sistema → Privacidad → Micrófono)."); }
  const rec = new MediaRecorder(stream), chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  const stop = () => rec.state === "recording" && rec.stop();
  let cancelled = false, spoke = !autoStop, vad, actx;
  rec.start();
  const timer = setTimeout(stop, 120000);
  listenOnce.stop = stop;
  listenOnce.cancel = () => { cancelled = true; stop(); };
  if (autoStop || onLevel) {
    actx = new AudioContext();
    const an = actx.createAnalyser(); an.fftSize = 2048;
    actx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize), t0 = Date.now();
    let noise = 0.008, quietSince = t0;
    vad = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      onLevel?.(Math.min(1, rms * 12));
      if (!autoStop) return;
      if (Date.now() - t0 < 400) { noise = Math.max(noise, rms); return; } // ruido de fondo
      if (rms > Math.max(0.02, noise * 2.5)) { spoke = true; quietSince = Date.now(); }
      else if (spoke && Date.now() - quietSince > pause) stop();
      else if (!spoke && Date.now() - t0 > 12000) stop();
    }, 100);
  }
  await stopped;
  clearInterval(vad); actx?.close();
  if (cancelled || !spoke) {
    clearTimeout(timer); stream.getTracks().forEach((t) => t.stop());
    throw Object.assign(new Error(cancelled ? "Cancelado." : "No te oí."), { cancelled, silent: !cancelled });
  }
  onPhase?.("processing");
  clearTimeout(timer); stream.getTracks().forEach((t) => t.stop());
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer())
    .catch(() => { throw new Error("La grabación quedó vacía. Pulsa el micrófono, habla y luego pulsa ■."); })
    .finally(() => ctx.close());
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const buf = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o, t) => [...t].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); buf.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVEfmt "); buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true); buf.setUint16(22, 1, true); buf.setUint32(24, 16000, true); buf.setUint32(28, 32000, true);
  buf.setUint16(32, 2, true); buf.setUint16(34, 16, true); str(36, "data"); buf.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => buf.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  let bin = ""; const bytes = new Uint8Array(buf.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function recordAndTranscribe(onPhase, opts) {
  const { text } = await api("/api/transcribe", { audio: await recordWav(onPhase, opts) });
  if (!text) throw new Error("No se oyó nada. Prueba otra vez.");
  return text;
}

// auto: termina sola cuando dejas de hablar (conversación manos libres); si no, escucha hasta que pulsas parar
function listenOnce(onInterim, onPhase, { auto = false } = {}) {
  if (!SR && CFG.transcribe) return recordAndTranscribe(onPhase);
  return new Promise((resolve, reject) => {
    if (!SR) return reject(new Error("El dictado no está disponible. Mientras, escribe tu respuesta."));
    const rec = new SR();
    rec.lang = "es-ES"; rec.interimResults = true; rec.maxAlternatives = 1; rec.continuous = !auto;
    let finalText = "";
    rec.onresult = (e) => {
      let interim = "";
      for (const r of e.results) (r.isFinal ? (finalText = r[0].transcript) : (interim += r[0].transcript));
      onInterim?.(finalText || interim);
    };
    rec.onerror = (e) => reject(new Error(e.error === "not-allowed" ? "Permite el micrófono para esta página." : e.error === "no-speech" ? "No se oyó nada. Prueba otra vez." : `Micrófono: ${e.error}`));
    rec.onend = () => resolve(finalText);
    rec.start();
    listenOnce.stop = () => { onPhase?.("processing"); rec.stop(); };
  });
}

// Un solo flujo de micrófono para todas las vistas: grabando (con reloj) → transcribiendo → listo.
// Mientras transcribe, el botón y los controles de `lock` quedan bloqueados para no perder la respuesta.
async function micFlow(btn, status, { onInterim, stopHTML = "■", lock = [], capture = listenOnce, busyText = "Transcribiendo tu voz… suele tardar unos segundos" } = {}) {
  if (btn.dataset.phase === "rec") return listenOnce.stop?.();
  if (btn.dataset.phase === "busy") return null;
  const idleHTML = btn.innerHTML, idleLabel = btn.getAttribute("aria-label");
  const say = (html, cls = "status muted") => { status.className = cls; status.innerHTML = html; };
  stopAudio();
  btn.dataset.phase = "rec"; btn.setAttribute("aria-pressed", "true"); btn.innerHTML = stopHTML;
  if (idleLabel) btn.setAttribute("aria-label", "Terminar grabación");
  const t0 = Date.now();
  const clock = () => { const sec = Math.floor((Date.now() - t0) / 1000); say(`<span class="rec-dot" aria-hidden="true"></span>Grabando ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} · pulsa ■ cuando termines`); };
  clock(); const tick = setInterval(clock, 1000);
  const busy = () => {
    clearInterval(tick);
    btn.dataset.phase = "busy"; btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = `<span class="spinner" aria-hidden="true"></span>`;
    if (idleLabel) btn.setAttribute("aria-label", "Procesando");
    lock.forEach((el) => el && (el.disabled = true));
    say(`<span class="spinner" aria-hidden="true"></span>${busyText}`);
  };
  try {
    const text = await capture(onInterim, (phase) => phase === "processing" && busy());
    say("");
    return text;
  } catch (e) {
    say(esc(e.message), "status error");
    return null;
  } finally {
    clearInterval(tick);
    btn.dataset.phase = ""; btn.disabled = false; btn.removeAttribute("aria-busy"); btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = idleHTML;
    if (idleLabel) btn.setAttribute("aria-label", idleLabel);
    lock.forEach((el) => el && (el.disabled = false));
  }
}

// repetición espaciada (Leitner)
const BOX_DAYS = [0, 1, 3, 7, 14, 30];
function addCard(front, back, note = "") {
  if (S.deck.some((c) => c.front === front)) return;
  S.deck.push({ front, back, note, box: 0, due: today() });
}
const dueCards = () => S.deck.filter((c) => c.due <= today());

// ---------- resultados y utilidades de texto ----------
function addResult(r) { S.results.push({ date: today(), week: currentWeek() + 1, ...r }); save(); }
const myLevel = () => (verdict(S).ready ? "Listo para postular" : S.placement?.level || "Sin test aún");
// texto de la IA con `código`, **negrita** y bloques ``` → HTML seguro
function md(t) {
  return esc(t || "").split(/```[\w-]*\n?/).map((part, i) => (i % 2 ? `<pre class="code"><code>${part.replace(/\n$/, "")}</code></pre>`
    : part.split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${p.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>")}</p>`).join(""))).join("");
}
const pre = (code) => `<pre class="code"><code>${esc(code)}</code></pre>`;
const spin = (t) => `<p class="status muted" role="status"><span class="spinner" aria-hidden="true"></span>${t}</p>`;
const weekFocus = (w = currentWeek()) => WEEKS[w].focus.map((id) => AREA[id]);
// el área más floja (o sin datos) entre las candidatas: el plan insiste donde más falta
const weakest = (list) => [...list].sort((a, b) => (readiness(S, a.id)?.pct ?? -1) - (readiness(S, b.id)?.pct ?? -1))[0];
// áreas como las necesita la IA (incluidas las nuevas de un plan a medida, que no conoce)
const areaDef = (id) => (AREA[id] ? { id, label: AREA[id].label, desc: AREA[id].desc } : id);
const CODABLE = AREAS.filter((a) => ["js", "react", "redux", "ts"].includes(a.kind));
const areaOptions = (list, sel) => list.map((a) => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(a.label)}</option>`).join("");

// ---------- sandbox: ejecuta código + tests en un iframe aislado (public/sandbox.html) ----------
// un iframe nuevo por ejecución: nada queda de la anterior. Si no termina en `ms`, se elimina
// ts: el código y los tests son TypeScript (áreas con kind "ts")
function runSandbox(code, tests, ts = false, ms = 15000) {
  return new Promise((resolve) => {
    const f = document.createElement("iframe");
    // allow-forms: para que llegue el evento submit; la CSP del sandbox (form-action 'none') impide enviarlo
    f.className = "sandbox"; f.setAttribute("sandbox", "allow-scripts allow-forms"); f.setAttribute("aria-hidden", "true"); f.tabIndex = -1; f.title = "Ejecución de tests";
    let timer;
    const end = (out) => { clearTimeout(timer); removeEventListener("message", on); f.remove(); resolve(out); };
    const on = (ev) => {
      if (ev.source !== f.contentWindow) return;
      if (ev.data?.type === "ready") { clearTimeout(timer); f.contentWindow.postMessage({ code, tests, ts }, "*"); timer = setTimeout(() => end({ timeout: true }), ms); }
      else if (ev.data?.type === "result") end(ev.data);
    };
    addEventListener("message", on);
    timer = setTimeout(() => end({ timeout: true }), ms + 10000); // no llegó a cargar
    f.src = "sandbox.html";
    document.body.append(f);
  });
}
const tally = (r) => { const res = r.results || []; return { passed: res.filter((x) => x.ok).length, total: res.length, error: r.timeout ? "timeout" : r.compileError || res.find((x) => !x.ok)?.error }; };
function testsHTML(r) {
  if (r.timeout) return `<p class="status error">Los tests no terminaron a tiempo: ¿hay un bucle infinito o una promesa que nunca se resuelve?</p>`;
  if (r.compileError) return `<p class="status error">Tu código no se pudo ejecutar:</p>${pre(r.compileError)}`;
  const t = tally(r);
  return `<p class="${t.passed === t.total ? "good" : "error"}" role="status"><strong>${t.passed} de ${t.total} tests pasan.</strong></p>
    <ul class="tests">${r.results.map((x) => `<li class="${x.ok ? "t-ok" : "t-bad"}">${esc(x.name)}${x.ok ? "" : `<pre>${esc(x.error)}</pre>`}</li>`).join("")}</ul>
    ${r.logs?.length ? `<details><summary>console.log (${r.logs.length})</summary>${pre(r.logs.join("\n"))}</details>` : ""}`;
}
// pide un ejercicio y solo lo acepta si la solución de referencia pasa sus tests y el código inicial no
async function makeExercise(body, onTry) {
  let retry;
  for (let i = 1; i <= 3; i++) {
    onTry?.(i);
    const x = await api("/api/exercise", { ...body, areaDef: areaDef(body.area), retry, avoid: (S.seenEx || []).slice(-15) });
    const ts = AREA[x.area]?.kind === "ts", ok = tally(await runSandbox(x.solution, x.tests, ts)), bad = tally(await runSandbox(x.starter, x.tests, ts));
    if (ok.total >= 3 && ok.passed === ok.total && bad.passed < bad.total) {
      S.seenEx = [...(S.seenEx || []), x.title].slice(-40); save();
      return x;
    }
    retry = ok.total < 3 ? "it had fewer than 3 tests" : ok.passed < ok.total ? `the reference solution failed a test: ${String(ok.error).slice(0, 300)}` : "the starter code already passed all the tests";
    console.warn("Ejercicio descartado:", retry);
  }
  throw new Error("No conseguí un ejercicio válido (la solución de referencia no pasaba sus propios tests). Prueba otra vez.");
}

// ---------- Empleo: ofertas (una sola lista), consultor de CV, LinkedIn, CV por oferta y varios planes ----------
let cvTab = "offers", cvOpen = null, offerPlan = null; // pestaña abierta, versión adaptada abierta, oferta con el creador de plan abierto
const CV_TABS = [["offers", "Ofertas"], ["base", "Mi CV"], ["skills", "Proyectos y skills"], ["linkedin", "LinkedIn"], ["versions", "CV por oferta"]];
// abre Empleo en una pestaña concreta
function cvGo(tab, open) { cvTab = tab; if (open !== undefined) cvOpen = open; go("cv"); }
const cvTools = () => import("./cv-tools.js");
const uid = () => Math.random().toString(36).slice(2, 9);
const nowISO = () => new Date().toISOString().slice(0, 10);
const LEVEL = { strong: "Dominado", working: "Con experiencia", learning: "Aprendiendo" };

// el proyecto del curso: lo que ya hiciste en «Proyecto» (hitos marcados y revisiones aprobadas)
function appProject() {
  const P = S.project || { done: {}, reviews: {} };
  const tasks = WEEKS.flatMap((w, i) => (P.done?.[i] || []).map((on, k) => (on ? w.milestone.tasks[k] : null))).filter(Boolean);
  const ok = Object.values(P.reviews || {}).filter((r) => r?.approve).length;
  return {
    id: "app", source: "app", on: S.cv?.appOn !== false,
    name: S.plan?.project?.name || "Monthly requests platform", url: P.repo || "",
    stack: ["React", "Redux Toolkit", "React Testing Library", "JavaScript"],
    desc: `${S.plan?.project?.pitch_es || "App para gestionar solicitudes mensuales."} Hecho: ${tasks.slice(0, 25).join("; ") || "aún nada marcado"}.${ok ? ` ${ok} hitos con code review aprobado.` : ""}`,
  };
}
const cvProjects = () => [appProject(), ...(S.cv?.projects || [])];
const usedProjects = () => cvProjects().filter((p) => p.on).map(({ source, name, url, stack, desc }) => ({ source, name, url, stack, desc }));
const practice = () => AREAS.map((a) => ({ area: a.label, score: readiness(S, a.id)?.pct ?? null })).filter((x) => x.score !== null);

// formulario editable del CV: cada sección en un cuadro de texto con un formato sencillo
const CV_HELP = {
  links: "Una por línea: Nombre | https://…",
  skills: "Un grupo por línea: Frontend: React, TypeScript",
  experience: "Puesto | Empresa | Ciudad | Inicio | Fin\n- logro\n- logro\n(línea en blanco entre puestos)",
  projects: "Nombre | https://… | React, Redux\n- qué hiciste\n(línea en blanco entre proyectos)",
  education: "Título | Centro | Inicio | Fin\nDetalle opcional\n(línea en blanco entre estudios)",
  languages: "Uno por línea: Inglés | B2",
  certifications: "Una por línea",
};
const blocks = (t) => String(t || "").split(/\n\s*\n/).map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
const cells = (l) => l.split("|").map((x) => x.trim());
const bul = (ls) => ls.filter((l) => /^[-•*]/.test(l)).map((l) => l.replace(/^[-•*]\s*/, ""));
function cvToForm(cv) {
  const c = cv.contact || {};
  return {
    name: cv.name || "", headline: cv.headline || "", email: c.email || "", phone: c.phone || "", location: c.location || "",
    links: (c.links || []).map((l) => `${l.label} | ${l.url}`).join("\n"), summary: cv.summary || "",
    skills: (cv.skills || []).map((g) => `${g.group}: ${g.items.join(", ")}`).join("\n"),
    experience: (cv.experience || []).map((e) => [[e.role, e.company, e.location, e.start, e.end].join(" | "), ...e.bullets.map((b) => `- ${b}`)].join("\n")).join("\n\n"),
    projects: (cv.projects || []).map((p) => [[p.name, p.url, (p.stack || []).join(", ")].join(" | "), ...p.bullets.map((b) => `- ${b}`)].join("\n")).join("\n\n"),
    education: (cv.education || []).map((e) => [[e.degree, e.school, e.start, e.end].join(" | "), e.details].filter(Boolean).join("\n")).join("\n\n"),
    languages: (cv.languages || []).map((l) => `${l.name} | ${l.level}`).join("\n"),
    certifications: (cv.certifications || []).join("\n"),
  };
}
function formToCv(f) {
  const lines = (t) => String(t || "").split("\n").map((l) => l.trim()).filter(Boolean);
  return {
    name: f.name.trim(), headline: f.headline.trim(), summary: f.summary.trim(),
    contact: { email: f.email.trim(), phone: f.phone.trim(), location: f.location.trim(), links: lines(f.links).map((l) => { const [label, url] = cells(l); return url ? { label, url } : { label: "", url: label }; }) },
    skills: lines(f.skills).map((l) => { const i = l.indexOf(":"); return { group: i > 0 ? l.slice(0, i).trim() : "", items: (i > 0 ? l.slice(i + 1) : l).split(",").map((x) => x.trim()).filter(Boolean) }; }),
    experience: blocks(f.experience).map((b) => { const [role = "", company = "", location = "", start = "", end = ""] = cells(b[0]); return { role, company, location, start, end, bullets: bul(b.slice(1)) }; }),
    projects: blocks(f.projects).map((b) => { const [name = "", url = "", stack = ""] = cells(b[0]); return { name, url, stack: stack.split(",").map((x) => x.trim()).filter(Boolean), bullets: bul(b.slice(1)) }; }),
    education: blocks(f.education).map((b) => { const [degree = "", school = "", start = "", end = ""] = cells(b[0]); return { degree, school, start, end, details: b.slice(1).join(" ") }; }),
    languages: lines(f.languages).map((l) => { const [name, level = ""] = cells(l); return { name, level }; }),
    certifications: lines(f.certifications),
  };
}
function cvFormHTML(cv, p) {
  const f = cvToForm(cv);
  const input = (k, label, type = "text") => `<div><label for="${p}-${k}">${label}</label><input type="${type}" id="${p}-${k}" data-k="${k}" value="${esc(f[k])}"></div>`;
  const area = (k, label, rows) => `<label for="${p}-${k}">${label}</label>${CV_HELP[k] ? `<p class="muted small" id="${p}-${k}-h">${esc(CV_HELP[k]).replace(/\n/g, "<br>")}</p>` : ""}
    <textarea id="${p}-${k}" data-k="${k}" rows="${rows}" ${CV_HELP[k] ? `aria-describedby="${p}-${k}-h"` : ""}>${esc(f[k])}</textarea>`;
  return `<div class="cv-form" id="${p}-form">
    <div class="cv-grid">${input("name", "Nombre")}${input("headline", "Titular (puesto)")}</div>
    <div class="cv-grid">${input("email", "Email", "email")}${input("phone", "Teléfono", "tel")}${input("location", "Ciudad")}</div>
    ${area("links", "Enlaces (GitHub, portafolio, LinkedIn)", 3)}${area("summary", "Resumen", 4)}${area("skills", "Skills", 5)}
    ${area("experience", "Experiencia", 9)}${area("projects", "Proyectos", 8)}${area("education", "Formación", 4)}
    ${area("languages", "Idiomas", 2)}${area("certifications", "Certificaciones", 2)}</div>`;
}
const readCvForm = (box) => formToCv(Object.fromEntries([...box.querySelectorAll("[data-k]")].map((x) => [x.dataset.k, x.value])));

const cvBusy = (st, msg) => { st.className = "status muted"; st.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(msg)}`; };
const cvFail = (st, e) => { st.className = "status error"; st.textContent = e.message; };
const cvOk = (st, msg) => { st.className = "status good"; st.textContent = msg; };

// lee un archivo o el texto pegado
async function cvSourceText(fileInput, textarea) {
  const f = fileInput.files?.[0];
  if (f) { const { readFileText } = await cvTools(); return { text: await readFileText(f), name: f.name }; }
  return { text: textarea.value.trim(), name: "texto pegado" };
}

const SRC = { app: "Del curso", github: "GitHub", sheet: "Hoja de proyectos", manual: "Añadido a mano" };
async function githubRepos(user) {
  const gh = (u) => fetch(`https://api.github.com/${u}`, { headers: { accept: "application/vnd.github+json" } }).then(async (r) => {
    if (r.status === 404) throw new Error("No existe ese usuario de GitHub.");
    if (r.status === 403) throw new Error("GitHub limita las consultas sin cuenta: prueba dentro de una hora.");
    if (!r.ok) throw new Error(`GitHub respondió ${r.status}.`);
    return r.json();
  });
  const repos = (await gh(`users/${encodeURIComponent(user)}/repos?per_page=100&sort=pushed`)).filter((r) => !r.fork && !r.archived).slice(0, 12);
  // README de los más recientes (cuenta para el límite de 60 consultas por hora)
  const readme = await Promise.all(repos.slice(0, 8).map((r) => fetch(`https://api.github.com/repos/${r.full_name}/readme`, { headers: { accept: "application/vnd.github.raw" } }).then((x) => (x.ok ? x.text() : ""), () => "")));
  return repos.map((r, i) => ({
    id: `gh-${r.id}`, source: "github", on: true, name: r.name, url: r.homepage || r.html_url,
    stack: [r.language, ...(r.topics || [])].filter(Boolean).slice(0, 8),
    desc: [r.description, (readme[i] || "").replace(/<[^>]+>|!\[[^\]]*\]\([^)]*\)|[#>*`_]/g, " ").replace(/\s+/g, " ").trim().slice(0, 600)].filter(Boolean).join(" — ") || "(sin descripción)",
  }));
}

function cvSkills(box) {
  const C = S.cv, sk = C.skills;
  const list = cvProjects();
  box.innerHTML = `<div id="sheet-card"></div><section class="card"><h2>Tus proyectos</h2>
      <p class="muted">Marca los que cuentan para tu CV. Con ellos y tus resultados del curso se ajustan los skills.</p>
      <ul class="clean cv-projects">${list.map((p) => `<li class="cv-proj">
        <label class="row"><input type="checkbox" data-on="${esc(p.id)}" ${p.on ? "checked" : ""}> <strong>${esc(p.name)}</strong> <span class="pill-tag">${SRC[p.source]}</span></label>
        <p class="muted small">${p.stack?.length ? `${esc(p.stack.join(", "))} · ` : ""}${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : "sin enlace"}</p>
        <p class="small">${esc(p.desc).slice(0, 400)}</p>
        ${p.source === "app" ? "" : `<button class="secondary small-btn" data-del="${esc(p.id)}" aria-label="Quitar ${esc(p.name)}">Quitar</button>`}</li>`).join("")}</ul>
    </section>
    <section class="card"><h2>Desde GitHub</h2>
      <p class="muted">Lee tus repositorios públicos (sin forks): nombre, lenguaje, temas, descripción y el README.</p>
      <label for="gh-user">Usuario de GitHub</label>
      <div class="row"><input type="text" id="gh-user" value="${esc(C.github?.user || "")}" autocomplete="off" spellcheck="false" style="flex:1;min-width:160px"><button class="secondary" id="gh-go">Leer repos</button></div>
      <p class="status" id="gh-st" role="status">${C.github?.at ? `Leído el ${esc(C.github.at)}.` : ""}</p></section>
    <section class="card"><h2>Añadir un proyecto a mano</h2>
      <form id="pj-add"><div class="cv-grid"><div><label for="pa-name">Nombre</label><input type="text" id="pa-name" required></div><div><label for="pa-url">Enlace</label><input type="url" id="pa-url" placeholder="https://"></div></div>
      <label for="pa-stack">Stack (separado por comas)</label><input type="text" id="pa-stack" placeholder="React, TypeScript, Vite">
      <label for="pa-desc">Qué hiciste y qué lograste</label><textarea id="pa-desc" rows="3" required></textarea>
      <div class="row" style="margin-top:8px"><button class="secondary">Añadir</button></div></form></section>
    <section class="card" id="sk-card"><h2>Skills con evidencia</h2>
      <p class="muted">La IA cruza tu CV, los proyectos marcados y tus resultados del curso. Cada skill dice qué la respalda; lo que no tiene respaldo no sube.</p>
      <div class="row"><button class="primary" id="sk-go">${sk ? "Volver a ajustar" : "Ajustar skills"}</button></div>
      <p class="status" id="sk-st" role="status"></p>
      ${sk ? `<p class="muted small">Ajustado el ${esc(sk.at)}.</p>
        ${["strong", "working", "learning"].map((lv) => { const xs = sk.skills.filter((s) => s.level === lv); return xs.length ? `<h3>${LEVEL[lv]}</h3><ul class="clean cv-skills">${xs.map((s) => `<li><strong>${esc(s.name)}</strong> <span class="muted small">${esc(s.group)}</span><br><span class="small">${esc(s.evidence_es)}</span>
          <button class="link-btn small" data-skdel="${esc(s.name)}" aria-label="Quitar ${esc(s.name)}">Quitar</button></li>`).join("")}</ul>` : ""; }).join("")}
        ${sk.notes_es?.length ? `<h3>A tener en cuenta</h3><ul>${sk.notes_es.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}` : ""}
    </section>`;
  sheetCard($("#sheet-card", box), () => cvSkills(box));
  box.querySelectorAll("[data-on]").forEach((c) => (c.onchange = () => {
    if (c.dataset.on === "app") C.appOn = c.checked; else C.projects.find((p) => p.id === c.dataset.on).on = c.checked;
    save();
  }));
  box.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { C.projects = C.projects.filter((p) => p.id !== b.dataset.del); save(); cvSkills(box); }));
  box.querySelectorAll("[data-skdel]").forEach((b) => (b.onclick = () => { sk.skills = sk.skills.filter((s) => s.name !== b.dataset.skdel); save(); cvSkills(box); }));
  $("#gh-go", box).onclick = async () => {
    const st = $("#gh-st", box), user = $("#gh-user", box).value.trim().replace(/^@|^https?:\/\/github\.com\//g, "").split("/")[0];
    if (!user) { cvFail(st, new Error("Escribe tu usuario de GitHub.")); return $("#gh-user", box).focus(); }
    try {
      cvBusy(st, "Leyendo tus repositorios…"); $("#gh-go", box).disabled = true;
      const repos = await githubRepos(user);
      const keep = new Map((C.projects || []).filter((p) => p.source === "github").map((p) => [p.id, p.on]));
      C.projects = [...(C.projects || []).filter((p) => p.source !== "github"), ...repos.map((r) => ({ ...r, on: keep.get(r.id) ?? r.on }))];
      C.github = { user, at: nowISO() }; save();
      cvSkills(box); cvOk($("#gh-st", box), `${repos.length} repositorios leídos. Desmarca los que no quieras en el CV.`);
    } catch (e) { cvFail(st, e); $("#gh-go", box).disabled = false; }
  };
  $("#pj-add", box).onsubmit = (e) => {
    e.preventDefault();
    C.projects.push({ id: uid(), source: "manual", on: true, name: $("#pa-name", box).value.trim(), url: $("#pa-url", box).value.trim(),
      stack: $("#pa-stack", box).value.split(",").map((x) => x.trim()).filter(Boolean), desc: $("#pa-desc", box).value.trim() });
    save(); cvSkills(box); toast("Proyecto añadido.");
  };
  $("#sk-go", box).onclick = async () => {
    const st = $("#sk-st", box);
    if (!C.base && !usedProjects().length) return cvFail(st, new Error("Primero carga tu CV o marca algún proyecto."));
    try {
      cvBusy(st, "La IA está ajustando tus skills (unos 20-40 s)…"); $("#sk-go", box).disabled = true;
      const r = await api("/api/cv/skills", { cv: C.base, projects: usedProjects(), practice: practice(), today: nowISO() });
      C.skills = { ...r, at: nowISO() }; save();
      cvSkills(box); cvOk($("#sk-st", box), `${r.skills.length} skills con su evidencia.`);
      $("#sk-card", box).scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { cvFail(st, e); $("#sk-go", box).disabled = false; }
  };
}

function cv(el) {
  S.cv ||= { base: null, projects: [], github: { user: "" }, skills: null, versions: [] };
  S.cv.versions ||= []; S.cv.projects ||= []; S.offers ||= [];
  el.innerHTML = `<div class="tabs" role="tablist" aria-label="Empleo">${CV_TABS.map(([id, label]) =>
    `<button role="tab" id="tab-cv-${id}" aria-controls="tp-cv-${id}" aria-selected="${cvTab === id}" tabindex="${cvTab === id ? 0 : -1}" data-tab="${id}">${label}</button>`).join("")}</div>
    ${CV_TABS.map(([id]) => `<div role="tabpanel" id="tp-cv-${id}" aria-labelledby="tab-cv-${id}" tabindex="0" ${cvTab === id ? "" : "hidden"}></div>`).join("")}`;
  const tabs = [...el.querySelectorAll("[role=tab]")];
  const draw = { offers: cvOffers, base: cvBase, skills: cvSkills, linkedin: cvLinkedin, versions: cvVersions };
  const pick = (t, focus = true) => {
    cvTab = t.dataset.tab;
    tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; $(`#tp-cv-${x.dataset.tab}`, el).hidden = !on; });
    draw[cvTab]($(`#tp-cv-${cvTab}`, el));
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => pick(t);
    t.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length]); }
      else if (e.key === "Home") { e.preventDefault(); pick(tabs[0]); } else if (e.key === "End") { e.preventDefault(); pick(tabs.at(-1)); }
    };
  });
  pick(tabs.find((t) => t.dataset.tab === cvTab) || tabs[0], false);
}

// ---------- ofertas y planes ----------
const RADAR_KEY = "devcoach.radar"; // dirección y token de Workana Radar: solo en este dispositivo, nunca en el progreso
function radarConf() {
  try { return { url: "https://workana-radar-d6512b.netlify.app", token: "", ...JSON.parse(localStorage.getItem(RADAR_KEY) || "{}") }; }
  catch { return { url: "https://workana-radar-d6512b.netlify.app", token: "" }; }
}
const offerToJob = (o) => ({ id: o.id, title: o.title, weights: o.weights, extras: o.extras || [], english: o.english || "", text: o.text, date: o.date });
// preparación para una oferta: media de tu preparación por área, ponderada con lo que pesa cada área en la oferta
function offerFit(o) {
  if (!o.weights) return null;
  let sum = 0, w = 0, known = 0;
  for (const a of STANDARD.areas) {
    const k = o.weights[a.id] || 0; if (!k) continue;
    const r = readiness(S, a.id); w += k; if (r) { sum += r.pct * k; known++; }
  }
  return w ? { pct: Math.round(sum / w), known } : null;
}
const planOf = (offerId) => (S.plans || []).find((p) => p.offerId === offerId);
const activePlanId = () => (S.plan ? S.planId || S.plan.id : "std");
// cambiar de plan: la posición (día de inicio, semana y hitos del proyecto) es de cada plan; resultados, tarjetas y CV son de todos.
// replaceState guarda antes una copia y recarga para recalcular áreas y semanas
function switchPlan(id) {
  const next = JSON.parse(JSON.stringify(S));
  next.plans ||= [];
  const pos = { start: S.start, weekOffset: S.weekOffset, done: S.project?.done || {}, reviews: S.project?.reviews || {} };
  const cur = activePlanId();
  if (cur === "std") next.stdPos = pos; else { const p = next.plans.find((x) => x.id === cur); if (p) p.pos = pos; }
  const target = id === "std" ? null : next.plans.find((x) => x.id === id);
  const t = (target ? target.pos : next.stdPos) || { start: today(), weekOffset: target ? 0 : (S.placement?.start_week || 1) - 1, done: {}, reviews: {} };
  Object.assign(next, { start: t.start, weekOffset: t.weekOffset, project: { repo: S.project?.repo || "", done: t.done || {}, reviews: t.reviews || {} } });
  if (target) {
    const { pos: _, ...plan } = target;
    next.plan = plan; next.planId = target.id;
    const o = (next.offers || []).find((x) => x.id === target.offerId);
    if (o?.weights) next.job = offerToJob(o);
  } else { delete next.plan; next.planId = "std"; }
  replaceState(next);
}
function planOptions() {
  return [["std", "Plan estándar de 8 semanas"], ...(S.plans || []).map((p) => [p.id, `${p.title} · ${p.weeks.length} semanas`])]
    .map(([id, label]) => `<option value="${esc(id)}" ${id === activePlanId() ? "selected" : ""}>${esc(label)}</option>`).join("");
}

function cvOffers(box) {
  const act = S.job?.id;
  const M = S.market, R = radarConf();
  box.innerHTML = `<section class="card" id="mk"><h2>Lo que piden tus ofertas</h2>
      <p class="muted">La IA lee todas tus ofertas a la vez y saca lo que más se repite. Con eso haces <strong>un CV maestro</strong> que cubre la mayoría; el CV por oferta queda para cuando una lo merezca.</p>
      ${M ? `<p class="small muted">${M.n} ofertas · ${esc(M.at)}${M.n !== S.offers.length ? " · tienes ofertas nuevas: repite el análisis" : ""}</p>
        <h3>Funciones que más se repiten</h3><ul>${M.functions_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <h3>Requisitos</h3><ul class="clean diag">${M.requirements.map((r) => `<li><span class="st st-${{ yes: "good", partial: "improve", no: "missing" }[r.have]}">${{ yes: "Lo tienes", partial: "A medias", no: "Te falta" }[r.have]}</span>
          <strong>${esc(r.name)}</strong> <span class="muted small">en ${r.count} de ${M.n}</span><br><span class="small">${esc(r.evidence_es)}</span></li>`).join("")}</ul>
        <p class="small"><strong>Palabras clave para tu CV:</strong> ${M.keywords.map(esc).join(" · ")}</p>
        <h3>Cómo cubrirlas con un solo CV</h3><ol>${M.advice_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
        <p class="small muted">El diagnóstico y el consultor de «Mi CV» ya usan este análisis.</p>` : ""}
      <div class="row"><button class="${M ? "secondary" : "primary"}" id="mk-go" ${S.offers.length >= 2 && S.cv.base ? "" : "disabled"}>${M ? "Repetir el análisis" : "Analizar mis ofertas"}</button>
        ${S.offers.length < 2 ? `<span class="muted small">Necesitas al menos 2 ofertas.</span>` : !S.cv.base ? `<span class="muted small">Primero carga tu CV en «Mi CV».</span>` : ""}</div>
      <p class="status" id="mk-st" role="status"></p></section>
    <section class="card"><details id="rd" ${R.token ? "" : "open"}><summary><strong>Traer ofertas de Workana Radar</strong></summary>
      <p class="muted small">Importa los empleos que guardaste en tu Workana Radar (sin los rechazados ni descartados). El token es el mismo con el que entras allí y solo se guarda en este dispositivo.</p>
      <div class="cv-grid"><div><label for="rd-url">Dirección</label><input type="url" id="rd-url" value="${esc(R.url)}"></div>
        <div><label for="rd-token">Token</label><input type="password" id="rd-token" value="${esc(R.token)}" autocomplete="off"></div></div>
      <div class="row" style="margin-top:8px"><button class="secondary" id="rd-go">Traer ofertas</button></div>
      <p class="status" id="rd-st" role="status"></p></details></section>
    <section class="card"><h2>Tus ofertas</h2>
      <p class="muted">Las ofertas a las que quieres aplicar. Para cada una puedes crear su plan de estudio y su CV adaptado. La <strong>activa</strong> es la que mide tu mapa de preparación y el veredicto «listo para postular».</p>
      ${S.offers.length ? "" : `<p>Aún no tienes ofertas. Añade la primera abajo.</p>`}
      ${S.job && !act ? `<p class="muted">Oferta activa: ${esc(S.job.title)}.</p>` : ""}
      <ul class="clean offers">${S.offers.map((o) => {
        const fit = offerFit(o), p = planOf(o.id), vs = S.cv.versions.filter((v) => v.offerId === o.id).length, on = o.id === act;
        return `<li class="offer ${on ? "on" : ""}">
          <h3>${esc(o.title)} ${on ? `<span class="pill-tag on">Activa</span>` : ""}</h3>
          <p class="muted small">${o.radar ? "Workana Radar · " : ""}${esc(o.date || "")}${o.link ? ` · <a href="${esc(o.link)}" target="_blank" rel="noopener">ver oferta</a>` : ""}</p>
          ${fit ? (fit.known ? `<p><strong>${fit.pct}%</strong> <span class="muted">de preparación para esta oferta</span></p>` : `<p class="muted">Preparación: aún sin resultados (haz el test de nivel o practica).</p>`)
            : `<p class="muted">Sin analizar: <button class="link-btn" data-an="${o.id}">analizar ahora</button></p>`}
          ${o.extras?.length ? `<p class="small"><strong>Fuera del plan:</strong> ${o.extras.map(esc).join(" · ")}</p>` : ""}
          <p class="small">Plan: ${p ? `<strong>${esc(p.title)}</strong>${activePlanId() === p.id ? " (activo)" : ""}` : "sin plan propio"} · CV adaptado: ${vs ? `${vs} ${vs === 1 ? "versión" : "versiones"}` : "ninguno"}</p>
          <div class="row">
            ${on ? "" : `<button class="secondary" data-act="${o.id}" ${o.weights ? "" : "disabled"}>Hacer activa</button>`}
            ${p ? (activePlanId() === p.id ? "" : `<button class="secondary" data-useplan="${p.id}">Usar su plan</button>`) : `<button class="secondary" data-mkplan="${o.id}" ${o.weights ? "" : "disabled"}>Crear plan de estudio</button>`}
            <button class="secondary" data-tailor="${o.id}" ${S.cv.base ? "" : "disabled"}>Adaptar CV</button>
            ${vs ? `<button class="secondary" data-vers="${o.id}">Ver CV adaptado</button>` : ""}
            <button class="link-btn" data-odel="${o.id}" aria-label="Borrar la oferta ${esc(o.title)}">Borrar</button>
          </div>
          <label class="row small" style="margin-top:8px">Fecha de la entrevista <input type="date" data-idate="${o.id}" value="${esc(o.interviewDate || "")}" style="width:auto"></label>
          <p class="status" id="st-${o.id}" role="status"></p>
          <div id="pc-${o.id}"></div></li>`;
      }).join("")}</ul>
      ${S.job ? `<p class="small"><button class="link-btn" id="of-ref">Medir contra la oferta de referencia (Junior React)</button></p>` : ""}
    </section>
    <section class="card"><h2>Añadir una oferta</h2>
      <label for="of-link">Enlace (opcional)</label><input type="url" id="of-link" placeholder="https://">
      <label for="of-text">Texto de la oferta</label><textarea id="of-text" rows="7"></textarea>
      <div class="row" style="margin-top:8px"><button class="primary" id="of-add">Añadir y analizar</button></div>
      <p class="status" id="of-st" role="status"></p></section>`;
  const analyze = async (o) => {
    const r = await api("/api/job", { text: o.text, areas: STANDARD.areas.map((a) => a.id) });
    const w = Object.fromEntries(STANDARD.areas.map((a) => [a.id, 0]));
    r.areas.filter((a) => w[a.id] !== undefined).forEach((a) => (w[a.id] = Math.max(1, Math.min(3, Math.round(a.weight)))));
    Object.assign(o, { title: o.title || r.title, weights: w, extras: r.extras_es, english: r.english_es });
    if (S.job?.id === o.id) S.job = offerToJob(o);
  };
  $("#of-add", box).onclick = async () => {
    const st = $("#of-st", box), b = $("#of-add", box), text = $("#of-text", box).value.trim(), link = $("#of-link", box).value.trim();
    if (text.length < 150) { cvFail(st, new Error("Pega el texto completo de la oferta.")); return $("#of-text", box).focus(); }
    const o = { id: uid(), title: "", text: text.slice(0, 12000), link, date: today() };
    try { cvBusy(st, "Analizando la oferta…"); b.disabled = true; await analyze(o); }
    catch (e) { o.title = text.split("\n")[0].slice(0, 70); toast(`Guardada sin analizar: ${e.message}`); }
    S.offers.unshift(o);
    if (!S.job && o.weights) S.job = offerToJob(o); // la primera oferta pasa a ser la activa
    save(); cvOffers(box); toast(`Oferta añadida: ${o.title}.`);
  };
  $("#mk-go", box).onclick = async () => {
    const st = $("#mk-st", box), b = $("#mk-go", box);
    try {
      cvBusy(st, `La IA está leyendo tus ${S.offers.length} ofertas (unos 30-60 s)…`); b.disabled = true;
      const r = await api("/api/cv/market", { offers: S.offers.map((o) => ({ title: o.title, text: o.text })), cv: S.cv.base, projects: usedProjects(), skills: S.cv.skills?.skills || [], today: nowISO() });
      S.market = { ...r, n: S.offers.length, at: nowISO() }; save(); cvOffers(box); $("#mk", box).scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { cvFail(st, e); b.disabled = false; }
  };
  $("#rd-go", box).onclick = async () => {
    const st = $("#rd-st", box), b = $("#rd-go", box), conf = { url: $("#rd-url", box).value.trim(), token: $("#rd-token", box).value.trim() };
    try {
      cvBusy(st, "Leyendo tu Workana Radar…"); b.disabled = true;
      const jobs = await api("/api/radar/jobs", conf);
      try { localStorage.setItem(RADAR_KEY, JSON.stringify(conf)); } catch {}
      const fresh = jobs.filter((j) => !S.offers.some((o) => o.radar === j.id) && !(S.radarSkip || []).includes(j.id));
      for (let i = 0; i < fresh.length; i++) {
        const j = fresh[i], o = { id: uid(), radar: j.id, title: j.title, text: j.text, link: j.link, date: today() };
        cvBusy(st, `Analizando ${i + 1} de ${fresh.length}: ${j.title}…`);
        try { await analyze(o); } catch {} // sin análisis se queda igual: «analizar ahora»
        o.title = j.title; S.offers.push(o); save();
      }
      if (!S.job) { const f = S.offers.find((o) => o.weights); if (f) S.job = offerToJob(f); }
      save(); cvOffers(box);
      cvOk($("#rd-st", box), fresh.length ? `${fresh.length} ofertas nuevas de ${jobs.length} en tu radar.` : `Nada nuevo: tus ${jobs.length} ofertas del radar ya están aquí.`);
    } catch (e) { cvFail(st, e); b.disabled = false; }
  };
  box.querySelectorAll("[data-an]").forEach((b) => (b.onclick = async () => {
    const o = S.offers.find((x) => x.id === b.dataset.an), st = $(`#st-${o.id}`, box);
    try { cvBusy(st, "Analizando la oferta…"); await analyze(o); save(); cvOffers(box); } catch (e) { cvFail(st, e); }
  }));
  box.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => {
    S.job = offerToJob(S.offers.find((x) => x.id === b.dataset.act)); save(); sideStats(); cvOffers(box); toast(`Oferta activa: ${S.job.title}.`);
  }));
  $("#of-ref", box)?.addEventListener("click", () => { delete S.job; save(); sideStats(); cvOffers(box); toast("Se mide contra la oferta de referencia."); });
  box.querySelectorAll("[data-useplan]").forEach((b) => (b.onclick = () => {
    const p = S.plans.find((x) => x.id === b.dataset.useplan);
    if (confirm(`¿Usar «${p.title}»? Sigues en la semana en la que lo dejaste; tus resultados se conservan.`)) switchPlan(p.id);
  }));
  box.querySelectorAll("[data-mkplan]").forEach((b) => (b.onclick = () => {
    const o = S.offers.find((x) => x.id === b.dataset.mkplan), pc = $(`#pc-${o.id}`, box);
    if (offerPlan === o.id) { offerPlan = null; pc.innerHTML = ""; return; }
    offerPlan = o.id; planCard(pc, o); pc.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  box.querySelectorAll("[data-tailor]").forEach((b) => (b.onclick = async () => {
    const o = S.offers.find((x) => x.id === b.dataset.tailor), st = $(`#st-${o.id}`, box);
    try { cvBusy(st, "La IA está adaptando tu CV a esta oferta (unos 30-60 s)…"); b.disabled = true; await tailorTo(o); cvGo("versions"); }
    catch (e) { cvFail(st, e); b.disabled = false; }
  }));
  box.querySelectorAll("[data-vers]").forEach((b) => (b.onclick = () => cvGo("versions", S.cv.versions.find((v) => v.offerId === b.dataset.vers)?.id)));
  box.querySelectorAll("[data-idate]").forEach((i) => (i.onchange = () => {
    const o = S.offers.find((x) => x.id === i.dataset.idate); o.interviewDate = i.value; save();
    toast(i.value ? `Entrevista el ${i.value}: «Hoy» muestra la cuenta atrás.` : "Fecha de entrevista quitada.");
  }));
  box.querySelectorAll("[data-odel]").forEach((b) => (b.onclick = () => {
    const o = S.offers.find((x) => x.id === b.dataset.odel);
    if (planOf(o.id) && activePlanId() === planOf(o.id).id) return toast("Es la oferta de tu plan activo: cambia antes de plan en la pantalla Plan.");
    if (!confirm(`¿Borrar «${o.title}»? Se borran también su plan y sus CV adaptados.`)) return;
    if (o.radar) (S.radarSkip ||= []).push(o.radar); // borrada: no se vuelve a traer del radar
    S.offers = S.offers.filter((x) => x !== o); S.plans = (S.plans || []).filter((p) => p.offerId !== o.id);
    S.cv.versions = S.cv.versions.filter((v) => v.offerId !== o.id);
    if (S.job?.id === o.id) delete S.job;
    save(); sideStats(); cvOffers(box);
  }));
}
const marketBrief = () => S.market && { requirements: S.market.requirements, functions_es: S.market.functions_es, keywords: S.market.keywords, advice_es: S.market.advice_es };
async function tailorTo(o) {
  const r = await api("/api/cv/tailor", { cv: S.cv.base, skills: S.cv.skills?.skills || [], projects: usedProjects(), offer: o.text, today: nowISO() });
  const ver = { id: uid(), offerId: o.id, title: o.title, at: nowISO(), ...r };
  S.cv.versions = [ver, ...S.cv.versions].slice(0, 30); cvOpen = ver.id; save();
  return ver;
}

// ---------- Mi CV: subir, diagnóstico y consultor ----------
const SECTION_ES = { headline: "Titular", summary: "Resumen", links: "Enlaces", skills: "Skills", experience: "Experiencia", projects: "Proyectos", education: "Formación", languages: "Idiomas", certifications: "Certificaciones" };
const STATUS_ES = { good: "Bien", improve: "Mejorable", missing: "Falta" };
function cvBase(box) {
  const C = S.cv, R = C.review;
  box.innerHTML = `<section class="card"><h2>Tu currículum</h2>
      <p class="muted">Sube tu CV (PDF, Word .docx o texto) o pega su texto. Después, el consultor lo revisa como un reclutador y lo mejoráis juntos para LinkedIn y para tus ofertas.
        Se envía a la IA que tengas en Ajustes. El archivo no se guarda: solo el texto.</p>
      ${C.base ? `<p class="muted">Cargado de <strong>${esc(C.sourceName || "tu CV")}</strong> · ${esc(C.baseAt || "")}.</p>` : ""}
      <label for="cv-file">Archivo</label><input type="file" id="cv-file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain">
      <details style="margin-top:8px"><summary>O pegar el texto</summary><label for="cv-text" class="sr-only">Texto del CV</label><textarea id="cv-text" rows="6"></textarea></details>
      <div class="row" style="margin-top:8px"><button class="${C.base ? "secondary" : "primary"}" id="cv-load">${C.base ? "Cargar otro CV" : "Cargar CV"}</button></div>
      <p class="status" id="cv-st" role="status"></p>
    </section>
    ${C.base ? `<section class="card" id="diag"><h2>Diagnóstico</h2>
      <p class="muted">Cómo vería tu CV un reclutador de puestos junior y remotos hoy.</p>
      ${R ? `<div class="sum-grid"><div class="sum-tile"><b>${R.score}</b><span>de 100 · ${esc(R.at)}</span></div></div>
        <ul class="clean diag">${R.sections.map((x) => `<li><span class="st st-${x.status}">${STATUS_ES[x.status]}</span> <strong>${SECTION_ES[x.section] || x.section}</strong><br><span class="small">${esc(x.why_es)}</span></li>`).join("")}</ul>
        <h3>Prioridades</h3><ol>${R.priorities_es.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>
        ${R.missing_es?.length ? `<h3>Lo que necesito que me cuentes</h3><ul>${R.missing_es.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}` : ""}
      <div class="row"><button class="${R ? "secondary" : "primary"}" id="dg-go">${R ? "Repetir diagnóstico" : "Hacer diagnóstico"}</button></div>
      <p class="status" id="dg-st" role="status"></p></section>
    <section class="card" id="coach"><h2>Tu consultor de CV</h2>
      <p class="muted">Te pregunta lo que falta (logros, cifras, enlaces) y te propone cada sección reescrita. Tú decides si la aplicas. No inventa nada: si no sabe un dato, te lo pregunta.</p>
      <div class="chat" role="log" aria-label="Conversación con el consultor">${(C.chat || []).map(chatMsg).join("")}</div>
      ${(C.chat || []).length ? `<form id="co-form"><label for="co-in">Tu respuesta</label><textarea id="co-in" rows="3"></textarea>
        <div class="row" style="margin-top:8px"><button class="primary" id="co-send">Enviar</button><button type="button" class="secondary" id="co-reset">Empezar de nuevo</button></div></form>`
        : `<div class="row"><button class="primary" id="co-start">Empezar con el consultor</button></div>`}
      <p class="status" id="co-st" role="status"></p></section>
    <section class="card"><details id="cv-edit"><summary><strong>Editar el CV a mano</strong></summary>
      <p class="muted">Lo que apliques del consultor también aparece aquí.</p>
      ${cvFormHTML(C.base, "cvb")}
      <div class="row" style="margin-top:12px"><button class="primary" id="cvb-save">Guardar cambios</button><button class="secondary" id="cvb-pdf">Descargar PDF</button><button class="secondary" id="cvb-docx">Descargar Word</button></div>
      <p class="status" id="cvb-st" role="status"></p></details></section>` : ""}`;
  $("#cv-load", box).onclick = async () => {
    const st = $("#cv-st", box), b = $("#cv-load", box);
    if (C.base && !confirm("¿Cargar otro CV? Sustituye el actual (las versiones por oferta se conservan).")) return;
    try {
      cvBusy(st, "Leyendo el archivo…"); b.disabled = true;
      const { text, name } = await cvSourceText($("#cv-file", box), $("#cv-text", box));
      if (text.length < 200) throw new Error("No hay suficiente texto. Elige el archivo de tu CV o pega su texto.");
      cvBusy(st, "La IA está ordenando tu CV (unos 20-40 s)…");
      C.base = await api("/api/cv/parse", { text, today: nowISO() });
      Object.assign(C, { sourceName: name, baseAt: nowISO(), review: null, chat: [] }); save();
      cvBase(box); cvOk($("#cv-st", box), "CV cargado. Ahora pide el diagnóstico.");
      $("#diag", box)?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { cvFail(st, e); b.disabled = false; }
  };
  if (!C.base) return;
  $("#dg-go", box).onclick = async () => {
    const st = $("#dg-st", box);
    try {
      cvBusy(st, "El consultor está revisando tu CV (unos 20-40 s)…"); $("#dg-go", box).disabled = true;
      C.review = { ...(await api("/api/cv/review", { cv: C.base, projects: usedProjects(), skills: C.skills?.skills || [], market: marketBrief(), today: nowISO() })), at: nowISO() };
      save(); cvBase(box); $("#diag", box).scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { cvFail(st, e); $("#dg-go", box).disabled = false; }
  };
  const turn = async (userText) => {
    const st = $("#co-st", box);
    C.chat ||= [];
    if (userText) C.chat.push({ role: "user", content: userText });
    try {
      cvBusy(st, "El consultor está pensando…");
      box.querySelectorAll("#co-send, #co-start").forEach((b) => (b.disabled = true));
      const r = await api("/api/cv/coach", { cv: C.base, review: C.review, projects: usedProjects(), skills: C.skills?.skills || [], market: marketBrief(), today: nowISO(),
        history: C.chat.map((m) => ({ role: m.role, content: m.content + (m.patches?.length ? `\n[proposed: ${m.patches.map((p) => `${p.section} (${p.state || "pending"})`).join(", ")}]` : "") })) });
      C.chat.push({ role: "assistant", content: r.message_es, patches: r.patches.map((p) => ({ ...p, state: "pending" })) });
      save(); cvBase(box);
      const last = [...box.querySelectorAll(".chat .msg")].at(-1);
      last?.scrollIntoView({ behavior: "smooth", block: "center" }); $("#co-in", box)?.focus({ preventScroll: true });
    } catch (e) {
      if (userText) { C.chat.pop(); $("#co-in", box) && ($("#co-in", box).value = userText); }
      cvFail(st, e); box.querySelectorAll("#co-send, #co-start").forEach((b) => (b.disabled = false));
    }
  };
  $("#co-start", box)?.addEventListener("click", () => turn());
  $("#co-form", box)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = $("#co-in", box).value.trim();
    if (!t) return $("#co-in", box).focus();
    turn(t);
  });
  $("#co-in", box)?.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("#co-form", box).requestSubmit(); });
  $("#co-reset", box)?.addEventListener("click", () => { if (confirm("¿Empezar la conversación de nuevo? Los cambios ya aplicados a tu CV se quedan.")) { C.chat = []; save(); cvBase(box); } });
  box.querySelectorAll("[data-patch]").forEach((b) => (b.onclick = () => {
    const [mi, pi] = b.dataset.patch.split(":").map(Number), p = C.chat[mi].patches[pi];
    if (b.dataset.do === "apply") {
      const f = cvToForm(C.base); p.before = f[p.section]; f[p.section] = p.text; C.base = formToCv(f); C.baseAt = nowISO(); p.state = "applied";
      toast(`Aplicado a tu CV: ${SECTION_ES[p.section]}.`);
    } else if (b.dataset.do === "undo") {
      const f = cvToForm(C.base); f[p.section] = p.before; C.base = formToCv(f); p.state = "pending";
    } else p.state = "discarded";
    save(); cvBase(box);
    $(`[data-patch="${b.dataset.patch}"]`, box)?.focus();
  }));
  $("#cvb-save", box).onclick = () => { C.base = readCvForm($("#cvb-form", box)); C.baseAt = nowISO(); save(); cvOk($("#cvb-st", box), "Guardado."); };
  const lang = () => (/[áéíóúñ]|\b(experiencia|formación|desarrollador)/i.test(JSON.stringify(C.base)) ? "es" : "en");
  $("#cvb-pdf", box).onclick = () => downloadCv(readCvForm($("#cvb-form", box)), lang(), "pdf", `CV ${C.base.name}`, $("#cvb-st", box));
  $("#cvb-docx", box).onclick = () => downloadCv(readCvForm($("#cvb-form", box)), lang(), "docx", `CV ${C.base.name}`, $("#cvb-st", box));
}
function chatMsg(m, mi) {
  if (m.role === "user") return `<div class="msg me"><span class="sr-only">Tú: </span>${esc(m.content)}</div>`;
  return `<div class="msg bot"><span class="sr-only">Consultor: </span>${esc(m.content)}
    ${(m.patches || []).map((p, pi) => `<div class="patch ${p.state}">
      <p class="small"><strong>Propuesta · ${SECTION_ES[p.section] || p.section}</strong> — ${esc(p.why_es)}</p>
      <pre class="patch-text">${esc(p.text)}</pre>
      ${p.state === "pending" ? `<div class="row"><button class="primary small-btn" data-patch="${mi}:${pi}" data-do="apply">Aplicar a mi CV</button><button class="secondary small-btn" data-patch="${mi}:${pi}" data-do="skip">Descartar</button></div>`
        : p.state === "applied" ? `<p class="small good">Aplicada. <button class="link-btn" data-patch="${mi}:${pi}" data-do="undo">Deshacer</button></p>${p.before ? `<details><summary class="small">Antes</summary><pre class="patch-text">${esc(p.before)}</pre></details>` : ""}`
        : `<p class="small muted">Descartada.</p>`}</div>`).join("")}</div>`;
}
async function downloadCv(cvDoc, lang, kind, name, st) {
  try {
    cvBusy(st, kind === "pdf" ? "Creando el PDF…" : "Creando el documento de Word…");
    const tools = await cvTools();
    const blob = await (kind === "pdf" ? tools.cvPdf(cvDoc, lang) : tools.cvDocx(cvDoc, lang));
    const where = await tools.saveBlob(blob, `${name}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) + `.${kind}`);
    cvOk(st, where ? `Guardado en ${where}.` : "Descargado.");
  } catch (e) { cvFail(st, e); }
}

// hoja de proyectos (en «Proyectos y skills»)
function sheetCard(box, redraw) {
  const C = S.cv, n = C.projects.filter((p) => p.source === "sheet").length;
  box.innerHTML = `<section class="card"><h2>Hoja de proyectos</h2>
      <p class="muted">Si tienes un documento con tus proyectos, súbelo: la IA saca cada proyecto (nombre, enlace, stack y qué hiciste) y lo añade a la lista.</p>
      ${n ? `<p class="muted">Ahora: ${n} proyectos de <strong>${esc(C.sheetName || "tu hoja")}</strong>.</p>` : ""}
      <label for="sh-file">Archivo</label><input type="file" id="sh-file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain">
      <details style="margin-top:8px"><summary>O pegar el texto</summary><label for="sh-text" class="sr-only">Texto de la hoja de proyectos</label><textarea id="sh-text" rows="5"></textarea></details>
      <div class="row" style="margin-top:8px"><button class="secondary" id="sh-load">Leer proyectos</button></div>
      <p class="status" id="sh-st" role="status"></p></section>`;
  $("#sh-load", box).onclick = async () => {
    const st = $("#sh-st", box), b = $("#sh-load", box);
    try {
      cvBusy(st, "Leyendo el archivo…"); b.disabled = true;
      const { text, name } = await cvSourceText($("#sh-file", box), $("#sh-text", box));
      if (text.length < 40) throw new Error("No hay suficiente texto. Elige el archivo o pega su texto.");
      cvBusy(st, "La IA está sacando los proyectos…");
      const r = await api("/api/cv/parse", { text, kind: "projects", today: nowISO() });
      C.projects = [...C.projects.filter((p) => p.source !== "sheet"), ...r.projects.map((p) => ({ ...p, id: uid(), source: "sheet", on: true }))];
      C.sheetName = name; save();
      redraw(); toast(`${r.projects.length} proyectos añadidos.`);
    } catch (e) { cvFail(st, e); b.disabled = false; }
  };
}

// ---------- LinkedIn ----------
async function copyText(t, btn) {
  try { await navigator.clipboard.writeText(t); }
  catch { const a = Object.assign(document.createElement("textarea"), { value: t }); document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); }
  const old = btn.textContent; btn.textContent = "Copiado ✓"; setTimeout(() => (btn.textContent = old), 1500);
}
function cvLinkedin(box) {
  const C = S.cv, L = C.linkedin;
  const block = (id, title, text, max) => `<div class="li-block"><div class="row" style="justify-content:space-between"><h3>${title}</h3><button class="secondary small-btn" data-copy="${id}">Copiar</button></div>
    ${max ? `<p class="small muted">${text.length} / ${max} caracteres</p>` : ""}<pre class="patch-text" id="li-${id}">${esc(text)}</pre></div>`;
  box.innerHTML = `<section class="card"><h2>Tu perfil de LinkedIn</h2>
      ${C.base ? "" : `<p class="status error">Primero carga tu CV en «Mi CV».</p>`}
      <p class="muted">El consultor escribe tu perfil a partir de tu CV, tus proyectos y tus skills, con las palabras que buscan los reclutadores, listo para copiar en cada apartado de LinkedIn.</p>
      <div class="cv-grid"><div><label for="li-lang">Idioma del perfil</label><select id="li-lang"><option value="en" ${L?.lang !== "es" ? "selected" : ""}>Inglés (recomendado para remoto)</option><option value="es" ${L?.lang === "es" ? "selected" : ""}>Español</option></select></div>
        <div><label for="li-target">Puesto que buscas</label><input type="text" id="li-target" value="${esc(C.liTarget || "Junior Frontend / React Developer")}"></div></div>
      <details style="margin-top:8px" ${C.liCurrent ? "open" : ""}><summary>Revisar también mi perfil actual</summary>
        <p class="muted small">En LinkedIn: tu perfil → «Más» → «Guardar en PDF». Sube ese PDF o pega el texto de tu perfil.</p>
        <label for="li-file">PDF del perfil</label><input type="file" id="li-file" accept=".pdf,.txt,application/pdf,text/plain">
        <label for="li-cur">O el texto</label><textarea id="li-cur" rows="5">${esc(C.liCurrent || "")}</textarea></details>
      <div class="row" style="margin-top:8px"><button class="primary" id="li-go" ${C.base ? "" : "disabled"}>${L ? "Rehacer el perfil" : "Crear mi perfil de LinkedIn"}</button></div>
      <p class="status" id="li-st" role="status"></p></section>
    ${L ? `${L.review?.score ? `<section class="card"><h2>Tu perfil actual</h2>
        <div class="sum-grid"><div class="sum-tile"><b>${L.review.score}</b><span>de 100</span></div></div>
        ${L.review.issues_es.length ? `<h3>Lo que falla</h3><ul>${L.review.issues_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${L.review.mismatches_es.length ? `<h3>No coincide con tu CV</h3><ul>${L.review.mismatches_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</section>` : ""}
      <section class="card" id="li-out"><h2>Perfil propuesto · ${L.lang === "es" ? "español" : "inglés"}</h2><p class="muted small">${esc(L.at)}</p>
        ${block("headline", "Titular", L.headline, 220)}
        ${block("about", "Acerca de", L.about, 2600)}
        ${L.experience.map((e, i) => block(`exp${i}`, `Experiencia · ${esc(e.title)} — ${esc(e.company)} <span class="muted small">${esc(e.dates)}</span>`, e.description, 2000)).join("")}
        ${L.projects.map((p, i) => block(`pj${i}`, `Proyecto · ${esc(p.name)}`, [p.url, p.description].filter(Boolean).join("\n"))).join("")}
        ${block("top", "Aptitudes destacadas (fija estas 5)", L.top_skills.join(", "))}
        ${block("skills", "Más aptitudes", L.skills.join(", "))}
        <div class="li-block"><h3>«Open to work» (solo visible para reclutadores)</h3><ul class="small">
          <li><strong>Puestos:</strong> ${L.open_to_work.titles.map(esc).join(" · ")}</li><li><strong>Ubicaciones:</strong> ${L.open_to_work.locations.map(esc).join(" · ")}</li>
          <li><strong>Modalidad:</strong> ${L.open_to_work.workplace.map(esc).join(" · ")}</li><li><strong>Tipo:</strong> ${L.open_to_work.types.map(esc).join(" · ")}</li></ul></div>
        ${block("url", "URL personalizada", L.custom_url)}
        <h3>Ideas para «Destacados»</h3><ul>${L.featured_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <h3>Mejoras rápidas</h3><ul>${L.tips_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : ""}`;
  box.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copyText($(`#li-${b.dataset.copy}`, box).textContent, b)));
  $("#li-go", box).onclick = async () => {
    const st = $("#li-st", box), b = $("#li-go", box);
    try {
      b.disabled = true;
      let current = $("#li-cur", box).value.trim();
      if ($("#li-file", box).files?.[0]) { cvBusy(st, "Leyendo tu perfil…"); current = await (await cvTools()).readFileText($("#li-file", box).files[0]); }
      C.liCurrent = current.slice(0, 15000); C.liTarget = $("#li-target", box).value.trim();
      cvBusy(st, "El consultor está escribiendo tu perfil (unos 30-60 s)…");
      C.linkedin = { ...(await api("/api/cv/linkedin", { cv: C.base, projects: usedProjects(), skills: C.skills?.skills || [], lang: $("#li-lang", box).value, target: C.liTarget, current: C.liCurrent, today: nowISO() })), at: nowISO() };
      save(); cvLinkedin(box); $("#li-out", box).scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { cvFail(st, e); b.disabled = false; }
  };
}

// ---------- CV por oferta ----------
function cvVersions(box) {
  const C = S.cv, v = C.versions.find((x) => x.id === cvOpen), offer = (id) => S.offers.find((o) => o.id === id);
  box.innerHTML = `<section class="card"><h2>CV adaptado a una oferta</h2>
      <p class="muted">Solo cuando una oferta lo merece: el CV en el idioma de la oferta, con sus palabras clave donde de verdad las tienes y lo más relevante primero. No inventa empresas, fechas, cifras ni skills.</p>
      ${!C.base ? `<p class="status error">Primero carga tu CV en «Mi CV».</p>` : !S.offers.length ? `<p>No tienes ofertas. <button class="link-btn" id="to-offers">Añade una en «Ofertas»</button>.</p>`
        : `<label for="vs-of">Oferta</label><div class="row"><select id="vs-of" style="flex:1;min-width:200px">${S.offers.map((o) => `<option value="${o.id}" ${v?.offerId === o.id ? "selected" : ""}>${esc(o.title)}</option>`).join("")}</select><button class="primary" id="vs-go">Adaptar CV</button></div>`}
      <p class="status" id="vs-st" role="status"></p></section>
    ${v ? `<section class="card" id="cvv"><h2>${esc(v.title)}</h2>
      <p class="muted">${v.lang === "en" ? "En inglés" : "En español"} · ${esc(v.at)}</p>
      <div class="sum-grid"><div class="sum-tile"><b>${v.fit}%</b><span>encaje con la oferta (según lo que puedes demostrar)</span></div></div>
      ${v.keywords?.length ? `<p><strong>Palabras clave de la oferta en tu CV:</strong> ${v.keywords.map(esc).join(" · ")}</p>` : ""}
      ${v.missing_es?.length ? `<h3>Lo que pide y aún no tienes</h3><ul>${v.missing_es.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
        ${offer(v.offerId) && !planOf(v.offerId) ? `<p class="muted small">Puedes convertirlo en estudio: <button class="link-btn" id="vs-plan">crea un plan para esta oferta</button>.</p>` : ""}` : ""}
      ${v.changes_es?.length ? `<details><summary>Qué se adaptó</summary><ul>${v.changes_es.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></details>` : ""}
      <h3>Revisa y ajusta</h3>${cvFormHTML(v.cv, "cvv")}
      <div class="row" style="margin-top:12px"><button class="primary" id="cvv-pdf">Descargar PDF</button><button class="secondary" id="cvv-docx">Descargar Word</button><button class="secondary" id="cvv-save">Guardar cambios</button></div>
      <p class="status" id="cvv-st" role="status"></p></section>` : ""}
    ${C.versions.length ? `<section class="card"><h2>Versiones guardadas</h2><ul class="clean">${C.versions.map((x) => `<li class="row" style="justify-content:space-between">
      <span><strong>${esc(x.title)}</strong> <span class="muted small">${x.lang.toUpperCase()} · ${x.fit}% · ${esc(x.at)}</span></span>
      <span class="row"><button class="secondary" data-open="${x.id}" ${x.id === cvOpen ? 'aria-current="true"' : ""}>Abrir</button><button class="secondary" data-vdel="${x.id}" aria-label="Borrar la versión ${esc(x.title)}">Borrar</button></span></li>`).join("")}</ul></section>` : ""}`;
  $("#to-offers", box)?.addEventListener("click", () => cvGo("offers"));
  $("#vs-plan", box)?.addEventListener("click", () => { offerPlan = null; cvGo("offers"); setTimeout(() => $(`[data-mkplan="${v.offerId}"]`)?.click(), 0); });
  box.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => { cvOpen = b.dataset.open; cvVersions(box); $("#cvv", box)?.scrollIntoView({ block: "start" }); }));
  box.querySelectorAll("[data-vdel]").forEach((b) => (b.onclick = () => {
    if (!confirm("¿Borrar esta versión del CV?")) return;
    C.versions = C.versions.filter((x) => x.id !== b.dataset.vdel); if (cvOpen === b.dataset.vdel) cvOpen = null; save(); cvVersions(box);
  }));
  $("#vs-go", box)?.addEventListener("click", async () => {
    const st = $("#vs-st", box), b = $("#vs-go", box);
    try {
      cvBusy(st, "La IA está adaptando tu CV (unos 30-60 s)…"); b.disabled = true;
      await tailorTo(offer($("#vs-of", box).value));
      cvVersions(box); cvOk($("#vs-st", box), "Listo: revisa la versión adaptada y descárgala.");
      $("#cvv", box).scrollIntoView({ behavior: "smooth", block: "start" }); $("#cvv h2", box).tabIndex = -1; $("#cvv h2", box).focus({ preventScroll: true });
    } catch (e) { cvFail(st, e); b.disabled = false; }
  });
  if (!v) return;
  const current = () => (v.cv = readCvForm($("#cvv-form", box)));
  $("#cvv-save", box).onclick = () => { current(); save(); cvOk($("#cvv-st", box), "Guardado."); };
  const name = `CV ${v.cv.name || ""} - ${v.title}`;
  $("#cvv-pdf", box).onclick = () => { current(); save(); downloadCv(v.cv, v.lang, "pdf", name, $("#cvv-st", box)); };
  $("#cvv-docx", box).onclick = () => { current(); save(); downloadCv(v.cv, v.lang, "docx", name, $("#cvv-st", box)); };
}

// ---------- vistas ----------
const views = { today: hoy, practice: practiceView, plan, theory, code, interview, project, review, test, cv, settings };
// las prácticas sueltas viven dentro de Practicar; el test de nivel, en Ajustes
const PARENT = { plan: "practice", theory: "practice", code: "practice", interview: "practice", project: "practice", review: "practice", test: "settings" };
function go(name) {
  document.querySelectorAll("nav button").forEach((b) => b.toggleAttribute("aria-current", false));
  document.querySelector(`nav button[data-view="${PARENT[name] || name}"]`).setAttribute("aria-current", "page");
  stopAudio(); listenOnce.cancel?.(); // no dejar el micrófono abierto al cambiar de sección
  onTaskDone = null;
  $("#view").classList.toggle("wide", name === "today");
  views[name]($("#view"));
  sideStats();
  $("#view").focus();
  location.hash = name;
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => go(b.dataset.view)));

function weekProgress(w) {
  let done = 0;
  for (let d = (w - off()) * 7; d < (w - off()) * 7 + 7; d++) done += Object.keys(S.days[`d${d}`] || {}).length;
  return Math.round((100 * done) / (7 * DAILY.length));
}

// ---------- sesión de hoy ----------
const WHY = {
  theory: "Preguntas como las de un test técnico o una entrevista, de las áreas de la semana",
  code: "Un ejercicio con tests automáticos y code review de la IA",
  interview: "Preguntas de entrevista por voz y su evaluación",
  review: "Las tarjetas que tocan hoy (tus fallos y lecciones)",
  project: "Avanza el hito de la semana de tu proyecto de portafolio",
};
// con 14 días de resultados, 5 min pasan de lo más fuerte (teoría, código o entrevista) a lo más flojo
const recentAvg = (kind) => {
  const from = Date.parse(today()) - 14 * 864e5, v = S.results.filter((e) => e.kind === kind && Date.parse(e.date) >= from).map((e) => e.score);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};
const SKILLS = [{ id: "theory", label: "Teoría" }, { id: "code", label: "Código" }, { id: "interview", label: "Entrevista" }];
function adapt() {
  if (S.adapt === false) return null;
  const have = SKILLS.map((k) => ({ ...k, avg: recentAvg(k.id) })).filter((k) => k.avg != null).sort((a, b) => a.avg - b.avg);
  const weak = have[0], strong = have.at(-1);
  if (have.length < 2 || strong.avg - weak.avg < 10) return null;
  return { weak, strong };
}
const daily = () => { const a = adapt(); return DAILY.map((t) => ({ ...t, min: t.min + (a ? (t.id === a.weak.id ? 5 : t.id === a.strong.id ? -5 : 0) : 0) })); };
const dayDone = (k) => DAILY.every((t) => S.days[k]?.[t.id]);
function streak() {
  let n = 0, d = dayIndex();
  if (!dayDone(`d${d}`)) d--; // hoy aún cuenta si no has terminado
  while (d >= 0 && dayDone(`d${d}`)) { n++; d--; }
  return n;
}
function todayHTML() {
  const done = S.days[dayKey()] || {}, tasks = daily(), next = tasks.find((t) => !done[t.id]);
  const left = tasks.filter((t) => !done[t.id]).reduce((a, t) => a + t.min, 0);
  const wkStart = Math.floor(dayIndex() / 7) * 7, missed = [];
  for (let d = wkStart; d < dayIndex(); d++) if (!dayDone(`d${d}`)) missed.push(d - wkStart + 1);
  const n = streak(), a = adapt(), sum = weekSummary(S), focus = weakest(weekFocus());
  return `<section class="card" id="today">
    <h2>Hoy · día ${Math.min(dayIndex() + 1, DAYS - off() * 7)} de ${DAYS - off() * 7}</h2>
    <p class="muted">${next ? `Te quedan unos <strong>${left} min</strong>. Hazlo en este orden:` : "¡Sesión de hoy completa! Mañana sigue."}
      ${n > 1 ? ` · ${ICON.flame} ${n} días seguidos` : ""}</p>
    ${!S.placement ? `<p class="adapt">${ICON.target} <span>Aún no has hecho el <a href="#test" data-go-test>test inicial</a>: así el plan empieza en la semana que te corresponde.</span></p>` : ""}
    <ol class="today">${tasks.map((t) => `<li class="${done[t.id] ? "t-done" : t === next ? "t-next" : ""}">
      <span class="t-check" aria-hidden="true">${done[t.id] ? "✓" : ""}</span>
      <span class="t-body"><strong>${t.label}</strong> · ${t.min} min<br><span class="muted">${WHY[t.id]}</span></span>
      ${done[t.id] ? `<span class="muted">Hecho</span>` : `<button class="${t === next ? "primary" : "secondary"}" data-go="${t.id === "theory" ? "theory" : t.id}">${t === next ? "Empezar" : "Ir"}</button>`}
    </li>`).join("")}</ol>
    <p class="muted">Foco de hoy: <strong>${esc(focus.label)}</strong>${readiness(S, focus.id) ? ` (preparación ${readiness(S, focus.id).pct})` : ""}, la más floja de las áreas de esta semana.</p>
    ${[0, 1].includes(new Date().getDay()) && sum.practiced ? `<p class="muted">Tu semana: ${esc(summaryText(sum))} <a href="#plan" data-go-sum>Ver resumen →</a></p>` : ""}
    ${a ? `<p class="adapt">${ICON.target} <span>Ajustado a tus resultados de los últimos 14 días: <strong>+5 min de ${a.weak.label}</strong> (media ${a.weak.avg}) y 5 min menos de ${a.strong.label} (${a.strong.avg}). Se puede desactivar en Ajustes.</span></p>` : ""}
    ${currentWeek() >= 5 ? `<p class="muted">Recta final: haz un <a href="#interview" data-go-mock>simulacro de entrevista completo</a> una vez por semana.</p>` : ""}
    ${missed.length ? `<p class="status error">Esta semana te faltó completar el día ${missed.join(", ")}. Para no retrasarte, haz hoy un ejercicio de código extra o recupera el fin de semana.</p>` : ""}
  </section>`;
}
function reminderHTML() {
  const r = S.reminder || {};
  return `<section class="card">
    <h2>Recordatorio diario</h2>
    <p class="muted">Un aviso del Mac a tu hora si aún no has hecho la sesión del día. Con el recordatorio activo, cerrar la ventana deja Dev Coach en segundo plano; ⌘Q la cierra del todo.</p>
    <div class="row">
      <label class="row"><input type="checkbox" id="rem-on" ${r.on ? "checked" : ""}> Avisarme a las</label>
      <input type="time" id="rem-time" value="${esc(r.time || "19:00")}" style="width:auto">
    </div>
    <label class="row" style="margin-top:8px"><input type="checkbox" id="rem-login" ${r.atLogin ? "checked" : ""} ${r.on ? "" : "disabled"}> Abrir Dev Coach en segundo plano al encender el Mac (para que el aviso llegue aunque no la abras)</label>
    <p class="status" id="rem-st" role="status"></p>
  </section>`;
}

// ---------- Hoy: la sesión del día con el paso actual ya montado ----------
const STEP_SUB = { theory: "Preguntas de la semana", code: "Ejercicio con tests", interview: "Con Alex, por voz", review: "Tarjetas pendientes", project: "Hito de la semana" };
const activeOffer = () => (S.job ? S.offers?.find((o) => o.id === S.job.id) : null);
const daysTo = (d) => (d ? Math.round((Date.parse(d) - Date.parse(new Date().toLocaleDateString("sv"))) / 864e5) : null); // día local, como el de la fecha elegida
function hoyStrip() {
  const o = activeOffer(), fit = o ? offerFit(o) : null, n = streak(), left = daysTo(o?.interviewDate);
  if (!S.job) return `<header class="hoy-strip"><span>Aún no tienes una oferta activa: sigues el plan estándar.</span>
    <span class="dim end">Racha ${n} ${n === 1 ? "día" : "días"}</span><button class="hoy-pill" data-go-jobs>Añade una oferta</button></header>`;
  return `<header class="hoy-strip"><span>${esc(S.job.title)}</span>${fit?.known ? `<span class="dim">Preparación ${fit.pct}%</span>` : ""}
    <span class="dim end">Racha ${n} ${n === 1 ? "día" : "días"}</span>
    ${left != null && left >= 0 ? `<span class="hoy-pill">${left === 0 ? "Entrevista hoy" : `Entrevista en ${left} ${left === 1 ? "día" : "días"}`}</span>`
      : `<button class="hoy-pill" data-go-jobs>Pon la fecha de la entrevista</button>`}</header>`;
}
function hoySide(cur) {
  const done = S.days[dayKey()] || {}, tasks = daily(), min = tasks.reduce((a, t) => a + t.min, 0), doneMin = tasks.filter((t) => done[t.id]).reduce((a, t) => a + t.min, 0);
  const W = weights(S), focus = weekFocus().map((a) => a.id);
  const rows = AREAS.filter((a) => a.id !== "english" && W[a.id] > 0).map((a) => ({ a, r: readiness(S, a.id) }))
    .sort((x, y) => (focus.includes(y.a.id) - focus.includes(x.a.id)) || ((x.r?.pct ?? 101) - (y.r?.pct ?? 101))).slice(0, 4);
  return `<div class="hoy-side-h"><strong>Hoy</strong><span class="muted small">${doneMin} de ${min}′</span></div>
    <ol class="hoy-steps">${tasks.map((t, i) => `<li class="${done[t.id] ? "done" : t.id === cur ? "now" : ""}"><button data-step="${t.id}" ${t.id === cur ? 'aria-current="step"' : ""}>
      <span class="n" aria-hidden="true">${done[t.id] ? "✓" : i + 1}</span><span class="b"><strong>${t.label}</strong><span>${STEP_SUB[t.id] || ""}</span></span><span class="m">${t.min}′</span></button></li>`).join("")}</ol>
    <div class="hoy-ready"><strong class="small">${S.job ? "Preparación para la oferta" : "Preparación para el puesto"}</strong>
      <ul>${rows.map(({ a, r }) => `<li><span>${esc(a.label.split(" ")[0])}${focus.includes(a.id) ? ` <span class="hoy-tag">hoy</span>` : ""}</span>
        <span class="hoy-bar" role="img" aria-label="${esc(a.label)}: ${r ? `${r.pct} de 100` : "sin datos"}"><i style="width:${r?.pct ?? 0}%"></i></span><b>${r ? r.pct : "—"}</b></li>`).join("")}</ul>
      <span class="muted small">Después, en B2 Coach: «${esc(WEEKS[currentWeek()].theme)}» en inglés.</span></div>`;
}
function hoy(el, pick) {
  const done = S.days[dayKey()] || {}, tasks = daily(), cur = pick || tasks.find((t) => !done[t.id])?.id;
  el.innerHTML = `<div class="hoy">${hoyStrip()}<div class="hoy-grid"><section class="hoy-side" aria-label="Sesión de hoy" id="hoy-side">${hoySide(cur)}</section>
    <div class="hoy-main" id="today-step"></div></div></div>`;
  const wire = () => {
    el.querySelectorAll("[data-step]").forEach((b) => b.onclick = () => hoy(el, b.dataset.step));
    el.querySelectorAll("[data-go-jobs]").forEach((b) => b.onclick = () => cvGo("offers"));
  };
  wire();
  onTaskDone = () => { $("#hoy-side").innerHTML = hoySide(cur); wire(); };
  const box = $("#today-step");
  if (cur) views[cur](box, { auto: true });
  else box.innerHTML = `<section class="card"><h2>Sesión de hoy completa</h2><p>Racha de ${streak()} ${streak() === 1 ? "día" : "días"}. Mañana sigue con la semana ${currentWeek() + 1}: ${esc(WEEKS[currentWeek()].theme)}.</p>
    <p class="muted">Si te quedan ganas: un simulacro de entrevista en Practicar, o el inglés del día en B2 Coach.</p>
    <div class="row"><button class="secondary" id="hoy-more">Ir a Practicar</button></div></section>`;
  $("#hoy-more")?.addEventListener("click", () => go("practice"));
}
const HUB = [["plan", "Plan y progreso", "Las semanas, tu preparación y el resumen semanal"], ["theory", "Teoría", "Preguntas como las de un test técnico"],
  ["code", "Código", "Ejercicios con tests y code review"], ["interview", "Entrevista", "Simulacro por voz con Alex"],
  ["project", "Proyecto", "El hito de la semana de tu portafolio"], ["review", "Repaso", "Tus fallos y lecciones, espaciados"]];
function practiceView(el) {
  el.innerHTML = `<section class="card"><h2>Practicar</h2><p class="muted">Todo lo de la sesión, por separado y cuando quieras. Lo que hagas aquí también cuenta para «Hoy».</p>
    <div class="hub">${HUB.map(([id, t, d]) => `<button data-hub="${id}"><strong>${t}</strong><span>${d}</span></button>`).join("")}</div></section>`;
  el.querySelectorAll("[data-hub]").forEach((b) => b.onclick = () => go(b.dataset.hub));
}

let planTab = "weeks"; // pestaña abierta en Plan: weeks | progress | week
function plan(el) {
  const w = WEEKS[selWeek];
  const TABS = [["weeks", `Plan de ${WEEKS.length} semanas`], ["progress", "Progreso"], ["week", `Semana ${selWeek + 1}`]];
  const panel = (id) => `role="tabpanel" id="tp-${id}" aria-labelledby="tab-${id}" tabindex="0" ${planTab === id ? "" : "hidden"}`;
  el.innerHTML = `
    <div class="tabs" role="tablist" aria-label="Plan">${TABS.map(([id, label]) =>
      `<button role="tab" id="tab-${id}" aria-controls="tp-${id}" aria-selected="${planTab === id}" tabindex="${planTab === id ? 0 : -1}" data-tab="${id}">${esc(label)}</button>`).join("")}</div>
    <section class="card" ${panel("weeks")}>
      <h2>${S.plan ? esc(S.plan.title) : "Tu plan de 8 semanas"}</h2>
      <p class="muted">Semana ${currentWeek() + 1} de ${WEEKS.length} · unos 75 minutos al día: ${daily().map((t) => `${t.label} ${t.min}′`).join(" · ")}.
        Objetivo: ${S.job ? `la oferta «${esc(S.job.title)}»` : "la oferta de Junior React Developer de referencia"} (<a href="#cv" data-go-jobs>tus ofertas</a>).</p>
      <div class="row">${S.plans?.length ? `<label for="plan-sel">Plan activo</label><select id="plan-sel" style="flex:1;min-width:200px">${planOptions()}</select>` : ""}
        <button class="secondary" data-go-jobs>Crear un plan para una oferta</button></div>
      ${S.placement ? `<p>Test inicial (${esc(S.placement.date)}): <strong>${esc(S.placement.level)}</strong> → empezaste en la semana ${off() + 1}.</p>`
        : `<p><button class="primary" id="gotest">Haz el test inicial (25 min)</button> <span class="muted">para empezar en la semana que te corresponde.</span></p>`}
      <div class="weeks">${WEEKS.map((wk, i) => `
        <button class="week" data-w="${i}" aria-pressed="${i === selWeek}">
          <strong>Semana ${i + 1}</strong><br><span class="muted">${esc(wk.theme)}</span>
          <div class="bar" aria-hidden="true"><span style="width:${weekProgress(i)}%"></span></div>
          <span class="visually-hidden" style="position:absolute;left:-9999px">${weekProgress(i)}% hecho</span>
        </button>`).join("")}</div>
      <p class="muted" style="margin-top:12px">Pulsa una semana para ver su contenido, su hito del proyecto y su registro diario.</p>
    </section>
    <div ${panel("progress")}>${readyHTML()}${summaryHTML()}</div>
    <section class="card" ${panel("week")}>
      <h2>Semana ${selWeek + 1}: ${esc(w.theme)}</h2>
      <p><strong>Áreas:</strong> ${w.focus.map((id) => esc(AREA[id].label)).join(" · ")}</p>
      <p><strong>Temas:</strong> ${esc(w.topics)}</p>
      <p><strong>Preguntas de entrevista:</strong></p><ul class="clean">${w.interview.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      <p><strong>Proyecto · ${esc(w.milestone.title)}:</strong></p><ul class="clean">${w.milestone.tasks.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      <h3>Registro diario</h3>
      <div class="table-wrap"><table><thead><tr><th scope="col">Tarea</th>${[1, 2, 3, 4, 5, 6, 7].map((d) => `<th scope="col">D${d}</th>`).join("")}</tr></thead><tbody>
      ${DAILY.map((t) => `<tr><th scope="row">${t.label}</th>${[0, 1, 2, 3, 4, 5, 6].map((d) => {
        const k = `d${(selWeek - off()) * 7 + d}`;
        return `<td><input type="checkbox" data-k="${k}" data-t="${t.id}" ${S.days[k]?.[t.id] ? "checked" : ""} aria-label="${t.label}, día ${d + 1}"></td>`;
      }).join("")}</tr>`).join("")}
      </tbody></table></div>
    </section>`;
  $("#gotest")?.addEventListener("click", () => go("test"));
  el.querySelectorAll("[data-go-test]").forEach((a) => a.onclick = (e) => { e.preventDefault(); go("test"); });
  el.querySelectorAll("[data-go-jobs]").forEach((a) => a.onclick = (e) => { e.preventDefault(); cvGo("offers"); });
  $("#plan-sel", el)?.addEventListener("change", (e) => {
    const id = e.target.value, name = e.target.selectedOptions[0].textContent;
    if (confirm(`¿Cambiar a «${name}»? Vuelves a la semana en la que lo dejaste; tus resultados y tarjetas valen para todos los planes.`)) switchPlan(id);
    else e.target.value = activePlanId();
  });
  const wireToday = () => {
    el.querySelectorAll("#today [data-go]").forEach((b) => b.onclick = () => go(b.dataset.go));
    el.querySelector("#today [data-go-test]")?.addEventListener("click", (e) => { e.preventDefault(); go("test"); });
    el.querySelector("#today [data-go-mock]")?.addEventListener("click", (e) => { e.preventDefault(); interviewMode = "mock"; go("interview"); });
    el.querySelector("#today [data-go-sum]")?.addEventListener("click", (e) => { e.preventDefault(); planTab = "progress"; plan(el); $("#tab-progress").focus(); });
  };
  wireToday();
  el.querySelectorAll(".week").forEach((b) => b.onclick = () => { selWeek = +b.dataset.w; planTab = "week"; plan(el); $("#tab-week").focus(); });
  // pestañas accesibles: clic o flechas ← →
  const tabs = [...el.querySelectorAll("[role=tab]")];
  const pick = (t) => {
    planTab = t.dataset.tab;
    tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; $("#tp-" + x.dataset.tab).hidden = !on; });
    t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => pick(t);
    t.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length]); }
      else if (e.key === "Home") { e.preventDefault(); pick(tabs[0]); } else if (e.key === "End") { e.preventDefault(); pick(tabs.at(-1)); }
    };
  });
  el.querySelectorAll("input[type=checkbox]").forEach((c) => c.onchange = () => {
    S.days[c.dataset.k] = { ...(S.days[c.dataset.k] || {}) };
    if (c.checked) S.days[c.dataset.k][c.dataset.t] = true; else delete S.days[c.dataset.k][c.dataset.t];
    save();
  });
}

// ---------- progreso: preparación por requisito del puesto y veredicto ----------
function readyHTML() {
  const W = weights(S), v = verdict(S);
  const rows = AREAS.filter((a) => W[a.id] > 0).sort((a, b) => W[b.id] - W[a.id]);
  return `<section class="card" id="ready">
    <h2>¿Listo para postular?</h2>
    <div class="ready${v.ready ? " yes" : ""}" role="status">${v.ready
      ? `<strong>Sí: cumples lo que pide el puesto.</strong> Postula ya y sigue con un simulacro por semana.`
      : `<strong>Aún no: ${v.done} de ${v.of} requisitos importantes listos.</strong> Para estar listo: cada área ★★ o ★★★ en 70 o más (con 2 resultados como mínimo), media de tus 2 últimas entrevistas en 70 o más${v.interview != null ? ` (ahora ${v.interview})` : ""} y la última revisión del proyecto en 70 o más${v.project != null ? ` (ahora ${v.project})` : ""}.`}</div>
    <h3>Preparación por requisito</h3>
    <p class="muted">De 0 a 100, a partir de tus últimos resultados en teoría, código, entrevistas, proyecto y test. ★ indica cuánto pesa en ${S.job ? `«${esc(S.job.title)}»` : "la oferta de referencia"}.</p>
    <ul class="amap">${rows.map((a) => { const r = readiness(S, a.id), p = r?.pct ?? 0;
      return `<li><span class="w${W[a.id]}">${esc(a.label)}</span>
        <span class="crit-bar ${r ? (p >= 70 ? "ok" : p < 50 ? "low" : "") : ""}" role="img" aria-label="${esc(a.label)}: ${r ? `${p} de 100` : "sin datos"}"><i style="width:${p}%"></i></span>
        <b>${r ? p : "—"}</b></li>`; }).join("")}</ul>
    ${S.job?.extras?.length ? `<p class="muted">La oferta también pide (fuera del plan): ${S.job.extras.map(esc).join(" · ")}.</p>` : ""}
  </section>`;
}
// ---------- resumen semanal: últimos 7 días frente a los 7 anteriores ----------
function summaryHTML() {
  const sum = weekSummary(S);
  const change = (k) => (k.cur == null || k.prev == null ? `<span class="muted">—</span>`
    : k.cur === k.prev ? `<span class="muted">= igual</span>`
    : `<span class="${k.cur > k.prev ? "good" : "error"}">${k.cur > k.prev ? "▲" : "▼"}${summaryDelta(k).replace(/[()]/g, "")}</span>`);
  return `<section class="card" id="week-sum"><h2>Tu semana</h2>
    <p class="muted">Últimos 7 días comparados con los 7 anteriores.</p>
    <div class="sum-grid">
      <div class="sum-tile"><b>${sum.full} de ${sum.days || 7}</b><span>días con la sesión completa</span></div>
      <div class="sum-tile"><b>${sum.practiced}</b><span>días con algo de práctica</span></div>
    </div>
    <div class="table-wrap"><table><thead><tr><th scope="col">Práctica</th><th scope="col">Esta semana</th><th scope="col">Anterior</th><th scope="col">Cambio</th></tr></thead><tbody>
      ${sum.skills.map((k) => `<tr><th scope="row">${k.label}</th><td>${k.cur ?? "—"}${k.n ? ` <span class="muted">(${k.n})</span>` : ""}</td><td>${k.prev ?? "—"}</td><td>${change(k)}</td></tr>`).join("")}
    </tbody></table></div>
    ${sum.focus ? `<p class="adapt">${ICON.target} <span>Enfoque para los próximos días: <strong>${esc(sum.focus.label)}</strong>, porque ${esc(sum.focus.why)}.</span></p>` : ""}
  </section>`;
}

// ---------- cuestionario (Teoría y test inicial) ----------
// muestra las preguntas, corrige (opción múltiple aquí, respuestas cortas con la IA) y devuelve cada resultado con su nota 0-100
function quizUI(box, questions, { title, submitText = "Corregir", onDone }) {
  const picked = {};
  box.innerHTML = `<section class="card"><h2>${esc(title)}</h2>
    <p class="muted">${questions.length} preguntas. Las de respuesta corta, contéstalas como en una entrevista (1-3 frases); se valora la idea, no la redacción.</p>
    <ol class="clean" id="qs">${questions.map((q, i) => `<li style="margin:18px 0">
      <p class="q-en"><strong>${esc(q.question)}</strong> <span class="muted">· ${esc(AREA[q.area]?.label || q.area)}</span></p>
      ${q.code ? pre(q.code) : ""}
      ${q.kind === "mc" ? `<div role="group" aria-label="Opciones de la pregunta ${i + 1}">${q.options.map((o, j) => `<button class="secondary opt" data-q="${i}" data-o="${j}" aria-pressed="false">${esc(o)}</button>`).join("")}</div>`
        : `<label class="muted" for="sa${i}">Tu respuesta</label><textarea id="sa${i}" rows="3"></textarea>`}
      <div class="q-fb" id="fb${i}"></div></li>`).join("")}</ol>
    <button class="primary" id="grade">${submitText}</button><div id="q-st"></div></section>`;
  box.querySelectorAll(".opt").forEach((b) => b.onclick = () => {
    picked[b.dataset.q] = +b.dataset.o;
    box.querySelectorAll(`.opt[data-q="${b.dataset.q}"]`).forEach((x) => x.setAttribute("aria-pressed", x === b));
  });
  $("#grade", box).onclick = async () => {
    const blank = questions.findIndex((q, i) => (q.kind === "mc" ? picked[i] == null : !$(`#sa${i}`, box).value.trim()));
    if (blank >= 0 && !confirm(`La pregunta ${blank + 1} (y quizá otras) está sin responder; contará como fallo. ¿Corregir igualmente?`)) return;
    const btn = $("#grade", box); btn.disabled = true;
    const st = $("#q-st", box); st.innerHTML = spin("Corrigiendo…");
    const shorts = questions.map((q, i) => ({ q, i })).filter((x) => x.q.kind !== "mc");
    let graded = [];
    try {
      if (shorts.length) graded = (await api("/api/theory/grade", { items: shorts.map(({ q, i }) => ({ question: q.question, code: q.code, model_answer: q.model_answer, answer: $(`#sa${i}`, box).value })) })).results;
    } catch (e) { st.innerHTML = `<p class="status error">${esc(e.message)}</p>`; btn.disabled = false; return; }
    const out = questions.map((q, i) => {
      if (q.kind === "mc") return { q, score: picked[i] === q.answer_index ? 100 : 0, answer: q.options[picked[i]] ?? "" };
      const g = graded[shorts.findIndex((x) => x.i === i)] || { score: 0, feedback_es: "" };
      return { q, score: g.score, feedback: g.feedback_es, answer: $(`#sa${i}`, box).value };
    });
    out.forEach((r, i) => {
      box.querySelectorAll(`.opt[data-q="${i}"]`).forEach((b) => {
        b.disabled = true;
        if (+b.dataset.o === r.q.answer_index) b.classList.add("correct"); else if (+b.dataset.o === picked[i]) b.classList.add("wrong");
      });
      const ta = $(`#sa${i}`, box); if (ta) ta.readOnly = true;
      $(`#fb${i}`, box).innerHTML = `<p class="${r.score >= 70 ? "good" : "error"}"><strong>${r.q.kind === "mc" ? (r.score ? "Correcta" : "Incorrecta") : `${r.score}/100`}</strong>${r.feedback ? ` · ${esc(r.feedback)}` : ""}</p>
        <p>${esc(r.q.explanation_es)}</p>${r.q.kind !== "mc" ? `<p class="muted">Respuesta modelo: <span>${esc(r.q.model_answer)}</span></p>` : ""}`;
      // lo que fallas vuelve en Repaso
      if (r.score < 70) addCard(`${r.q.question}${r.q.code ? `\n\n${r.q.code}` : ""}`, r.q.model_answer, r.q.explanation_es);
    });
    S.seenQ = [...(S.seenQ || []), ...questions.map((q) => q.question)].slice(-80); save();
    btn.hidden = true; st.innerHTML = "";
    onDone(out, st);
  };
}
// nota media por área de un cuestionario corregido
function byArea(out) {
  const m = {};
  out.forEach((r) => { (m[r.q.area] ||= { sum: 0, of: 0, ok: 0 }); m[r.q.area].sum += r.score; m[r.q.area].of++; if (r.score >= 70) m[r.q.area].ok++; });
  return Object.entries(m).map(([id, v]) => ({ id, label: AREA[id]?.label || id, pct: Math.round(v.sum / v.of), ok: v.ok, of: v.of }));
}

// ---------- Teoría ----------
function theory(el, { auto } = {}) {
  const focus = weekFocus(), W = weights(S);
  const all = AREAS.filter((a) => a.id !== "english" && W[a.id] > 0);
  el.innerHTML = `<section class="card"><h2>Teoría · semana ${currentWeek() + 1}</h2>
    <p class="muted">Preguntas como las de un test técnico o una primera entrevista: predecir qué imprime un código, encontrar el bug, elegir el enfoque correcto o explicar un concepto. Lo que falles pasa a Repaso.</p>
    <label for="t-area">Áreas</label>
    <select id="t-area"><option value="">Las de esta semana (${focus.map((a) => esc(a.label)).join(", ")}) + tu área más floja</option>${areaOptions(all, "")}</select>
    <div class="row" style="margin-top:12px"><button class="primary" id="t-go">${S.cur?.theory ? "Nuevas preguntas" : "Generar 6 preguntas"}</button>
      ${S.cur?.theory ? `<button class="secondary" id="t-resume">Seguir con las preguntas pendientes</button>` : ""}</div>
    <div id="t-st"></div></section><div id="t-quiz"></div>`;
  const show = (questions) => quizUI($("#t-quiz"), questions, {
    title: "Preguntas",
    onDone: (out, st) => {
      delete S.cur.theory;
      byArea(out).forEach((a) => addResult({ kind: "theory", area: a.id, score: a.pct }));
      markDone("theory");
      const pct = Math.round(out.reduce((t, r) => t + r.score, 0) / out.length);
      st.innerHTML = `<div class="ring-row" style="margin-top:16px">${ring(pct, "Teoría")}<div><p>${byArea(out).map((a) => `${esc(a.label)}: <strong>${a.pct}</strong>`).join(" · ")}</p>
        <p class="muted">${out.filter((r) => r.score < 70).length} preguntas pasaron a Repaso.</p>
        <div class="row"><button class="primary" id="t-more">Otra tanda</button><button class="secondary" id="t-plan">Volver a Hoy</button></div></div></div>`;
      $("#t-more").onclick = () => { theory(el); $("#t-go").click(); };
      $("#t-plan").onclick = () => go("today");
      announce(`Teoría: ${pct} de 100`);
    },
  });
  $("#t-resume")?.addEventListener("click", () => show(S.cur.theory));
  $("#t-go").onclick = async () => {
    const id = $("#t-area").value, st = $("#t-st"), b = $("#t-go");
    const areas = id ? [id] : [...new Set([...focus.map((a) => a.id), weakest(all).id])];
    const weakNotes = S.deck.filter((c) => c.box === 0).slice(-5).map((c) => c.front.split("\n")[0]).join(" | ");
    b.disabled = true; st.innerHTML = spin("Preparando preguntas…");
    try {
      const { questions } = await api("/api/quiz", { areas: areas.map(areaDef), n: 6, topics: id ? "" : WEEKS[currentWeek()].topics, level: S.placement?.level || "junior", weak: weakNotes, avoid: S.seenQ || [] });
      S.cur = { ...(S.cur || {}), theory: questions }; save();
      st.innerHTML = ""; show(questions); $("#t-quiz h2").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { st.innerHTML = `<p class="status error">${esc(e.message)}</p>`; }
    b.disabled = false;
  };
  if (auto) ($("#t-resume") || $("#t-go")).click();
}

// ---------- ejercicio de código (Código y test inicial) ----------
// x: { title, area, prompt_en, prompt_es, starter, tests, solution, hints_es }. onDone({ passed, total, score, code, gaveUp, review })
function exerciseUI(box, x, { draft, onDraft, review = true, onDone }) {
  let hints = 0, gaveUp = false, last = null;
  box.innerHTML = `<section class="card"><h2>${esc(x.title)}</h2><p class="muted">${esc(AREA[x.area]?.label || "")}</p>
    <div class="prose">${md(x.prompt_es || x.prompt_en)}</div>
    <details><summary>Ver los tests</summary>${pre(x.tests)}</details>
    <div id="ed" style="margin:12px 0"></div>
    <div class="row"><button class="primary" id="run">Ejecutar tests</button><span class="muted">⌘/Ctrl + Enter</span>
      <button class="secondary" id="hint">Pista (${x.hints_es.length})</button><button class="secondary" id="giveup">Ver la solución</button></div>
    <div id="hints"></div><div id="out" aria-live="polite"></div><div id="rv"></div></section>`;
  const ed = createEditor($("#ed", box), draft ?? x.starter, { label: `Código: ${x.title}`, onRun: () => $("#run", box).click(), onChange: onDraft, ts: AREA[x.area]?.kind === "ts" });
  $("#hint", box).onclick = () => {
    if (hints >= x.hints_es.length) return;
    $("#hints", box).insertAdjacentHTML("beforeend", `<p class="adapt">${ICON.target} <span>Pista ${hints + 1}: ${md(x.hints_es[hints]).replace(/^<p>|<\/p>$/g, "")}</span></p>`);
    hints++; $("#hint", box).textContent = `Pista (${x.hints_es.length - hints})`; $("#hint", box).disabled = hints >= x.hints_es.length;
  };
  $("#giveup", box).onclick = () => {
    if (!confirm("¿Ver la solución? El ejercicio contará como no resuelto (máximo 40 puntos). Antes de mirarla, prueba una pista.")) return;
    gaveUp = true;
    $("#hints", box).insertAdjacentHTML("beforeend", `<h3>Solución de referencia</h3>${pre(x.solution)}<p class="muted">Léela, cierra y escríbela tú de memoria: ejecuta los tests hasta que pasen.</p>`);
    $("#giveup", box).disabled = true;
  };
  $("#run", box).onclick = async () => {
    const b = $("#run", box); b.disabled = true;
    $("#out", box).innerHTML = spin("Ejecutando tests…");
    const code = ed.get(), r = await runSandbox(code, x.tests, AREA[x.area]?.kind === "ts"), t = tally(r);
    b.disabled = false; last = { ...t, code };
    $("#out", box).innerHTML = testsHTML(r);
    if (t.total && t.passed === t.total) {
      $("#out", box).insertAdjacentHTML("beforeend", review
        ? `<div class="row"><button class="primary" id="cr">Pedir code review</button><span class="muted">Revisión como en un pull request: calidad, buenas prácticas y rendimiento.</span></div>`
        : `<div class="row"><button class="primary" id="cr">Continuar</button></div>`);
      $("#cr", box).onclick = () => (review ? doReview() : finish());
    } else if (!review) {
      $("#out", box).insertAdjacentHTML("beforeend", `<p><button class="secondary" id="cr">Entregar así</button></p>`);
      $("#cr", box).onclick = () => finish();
    }
  };
  const base = () => Math.max(0, 100 - hints * 5);
  function finish(rv) {
    const t = last || { passed: 0, total: 0, code: ed.get() };
    const pct = t.total ? (100 * t.passed) / t.total : 0;
    const score = Math.round(Math.min(gaveUp ? 40 : 100, rv ? Math.min(rv.score, base()) : pct * base() / 100));
    onDone({ ...t, score, gaveUp, review: rv, prompt: x.prompt_es || x.prompt_en });
  }
  async function doReview() {
    const box2 = $("#rv", box), b = $("#cr", box); b.disabled = true;
    box2.innerHTML = spin("Revisando tu código…");
    try {
      const r = await api("/api/code/review", { prompt: x.prompt_es || x.prompt_en, tests: x.tests, code: last.code });
      addCard(`Lección de «${x.title}»`, r.lesson_es, "Code review");
      r.issues.filter((i) => ["blocker", "major"].includes(i.severity)).slice(0, 2).forEach((i) => addCard(i.code, i.suggestion, i.comment_es));
      box2.innerHTML = `<h3>Code review</h3>
        <div class="ring-row">${ring(r.score, "Calidad")}<div><p><strong>${r.verdict === "approve" ? "✓ Aprobado" : "Cambios solicitados"}</strong></p><p>${esc(r.summary_es)}</p></div></div>
        ${r.good_es.length ? `<h3>Bien hecho</h3><ul class="clean">${r.good_es.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}
        ${r.issues.length ? `<h3>Comentarios</h3><ul class="clean">${r.issues.map((i) => `<li><span class="sev sev-${i.severity}">${i.severity}</span> ${esc(i.comment_es)}${i.code ? pre(i.code) : ""}${i.suggestion ? `<p class="muted">Sugerencia:</p>${pre(i.suggestion)}` : ""}</li>`).join("")}</ul>` : ""}
        <p><strong>Para recordar:</strong> ${esc(r.lesson_es)}</p>
        <p class="muted">${r.verdict === "approve" ? "" : "Puedes aplicar los cambios, ejecutar los tests y pedir otra revisión. "}La lección y los comentarios importantes pasaron a Repaso.</p>
        <div class="row"><button class="primary" id="cr-done">Terminar ejercicio</button>${r.verdict === "approve" ? "" : `<button class="secondary" id="cr-fix">Aplicar cambios</button>`}</div>`;
      $("#cr-done", box).onclick = () => finish(r);
      $("#cr-fix", box)?.addEventListener("click", () => { box2.innerHTML = ""; ed.focus(); });
      box2.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { box2.innerHTML = `<p class="status error">${esc(e.message)}</p>`; b.disabled = false; }
  }
  return ed;
}

// ---------- Código ----------
function code(el) {
  const focus = weekFocus().filter((a) => CODABLE.includes(a));
  const def = weakest(focus.length ? focus : CODABLE.filter((a) => weights(S)[a.id] > 0));
  const cur = S.cur?.code;
  el.innerHTML = `<section class="card"><h2>Código · semana ${currentWeek() + 1}</h2>
    <p class="muted">Un ejercicio como los de una prueba técnica. Tu código se ejecuta aquí mismo con tests automáticos (sin internet); cuando pasan todos, la IA te hace una code review. Cada pista resta 5 puntos.</p>
    <label for="c-area">Área</label><select id="c-area">${areaOptions(CODABLE, def.id)}</select>
    <div class="row" style="margin-top:12px"><button class="primary" id="c-go">Nuevo ejercicio</button></div>
    <div id="c-st"></div></section><div id="c-ex"></div>`;
  let draftTimer;
  const show = (x, draft) => exerciseUI($("#c-ex"), x, {
    draft,
    onDraft: (t) => { clearTimeout(draftTimer); draftTimer = setTimeout(() => { if (S.cur?.code) { S.cur.code.draft = t; save(); } }, 800); },
    onDone: (r) => {
      clearTimeout(draftTimer); delete S.cur.code;
      addResult({ kind: "code", area: x.area, score: r.score, title: x.title });
      markDone("code");
      $("#c-ex").innerHTML = `<section class="card"><h2>Ejercicio terminado</h2><div class="ring-row">${ring(r.score, "Código")}<div>
        <p>${esc(x.title)} · ${r.passed}/${r.total} tests${r.gaveUp ? " · viste la solución" : ""}</p>
        <div class="row"><button class="primary" id="c-more">Otro ejercicio</button><button class="secondary" id="c-plan">Volver a Hoy</button></div></div></div></section>`;
      $("#c-more").onclick = () => { code(el); $("#c-go").click(); };
      $("#c-plan").onclick = () => go("today");
      $("#c-more").focus();
    },
  });
  if (cur) { show(cur.x, cur.draft); $("#c-st").innerHTML = `<p class="muted">Tienes este ejercicio a medias; tu código se guarda solo.</p>`; }
  $("#c-go").onclick = async () => {
    if (S.cur?.code && !confirm("¿Dejar el ejercicio actual y empezar otro?")) return;
    const area = AREA[$("#c-area").value], st = $("#c-st"), b = $("#c-go");
    b.disabled = true; $("#c-ex").innerHTML = "";
    try {
      const x = await makeExercise({ area: area.id, kind: area.kind, topics: WEEKS[currentWeek()].focus.includes(area.id) ? WEEKS[currentWeek()].topics : "", level: S.placement?.level || "junior" },
        (i) => (st.innerHTML = spin(i === 1 ? "Generando el ejercicio y comprobando que sus tests funcionan…" : `Ese no pasó la comprobación; generando otro (intento ${i} de 3)…`)));
      S.cur = { ...(S.cur || {}), code: { x } }; save();
      st.innerHTML = ""; show(x); $("#c-ex h2").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { st.innerHTML = `<p class="status error">${esc(e.message)}</p>`; }
    b.disabled = false;
  };
}

// ---------- Entrevista técnica (voz) ----------
let interviewMode = "week";
function interview(el) {
  const w = WEEKS[currentWeek()];
  let history = [], topics = "", mock = false;
  el.innerHTML = `
    <section class="card">
      <h2>Entrevista · semana ${currentWeek() + 1}</h2>
      <p class="muted">Un entrevistador te hace preguntas técnicas y de experiencia, como en una primera entrevista para Junior React Developer. Al terminar, te evalúa lo técnico y la comunicación, con respuestas modelo.</p>
      <label for="iv-mode">Tipo</label>
      <select id="iv-mode">
        <option value="week">Práctica de la semana (10-15 min): ${esc(w.interview.join(" · "))}</option>
        <option value="mock" ${interviewMode === "mock" ? "selected" : ""}>Simulacro completo (30 min)${currentWeek() >= 5 ? " · recomendado" : ""}</option>
        <option value="custom">Otro tema (escríbelo)…</option>
      </select>
      <input type="text" id="iv-custom" placeholder="Por ejemplo: Redux Toolkit y asincronía, o mi proyecto" hidden>
      <div class="row" style="margin-top:8px"><button class="primary" id="begin">Empezar</button>
      <label class="row"><input type="checkbox" id="autoplay" checked> Leer en voz alta las preguntas</label></div>
      <p class="muted">Consejo: pulsa <strong>Entrevista por voz</strong> para hablar sin tocar nada, como en una videollamada. Responde con ejemplos concretos de tus proyectos.</p>
    </section>
    <section class="card" id="room" hidden>
      <div class="chat" id="chat" role="log" aria-label="Entrevista"></div>
      <div class="row" style="margin:8px 0">
        <button class="primary" id="hands" aria-pressed="false">${ICON.headphones} Entrevista por voz</button>
        <button class="secondary" id="done" hidden>Ya terminé de hablar</button>
        <div class="meter" id="meter" hidden aria-hidden="true"><span></span></div>
      </div>
      <p class="status muted" id="st" role="status"></p>
      <div class="row" id="manual">
        <button class="mic" id="mic" aria-pressed="false" aria-label="Grabar respuesta">${ICON.mic}</button>
        <div style="flex:1;min-width:200px"><label for="say" class="muted">Tu respuesta (dicta o escribe)</label><textarea id="say" rows="3"></textarea></div>
      </div>
      <div class="row" style="margin-top:8px">
        <button class="primary" id="send">Enviar</button>
        <button class="secondary" id="end">Terminar y evaluar</button>
      </div>
    </section>
    <section class="card" id="fb" hidden></section>`;
  const st = $("#st"), chat = $("#chat"), say = $("#say");
  $("#iv-mode").onchange = (e) => { interviewMode = e.target.value === "mock" ? "mock" : "week"; $("#iv-custom").hidden = e.target.value !== "custom"; };
  const render = () => {
    chat.innerHTML = history.map((m, i) => `<div class="msg ${m.role}">${esc(m.content)}${m.role === "assistant" ? ` <button class="secondary" data-i="${i}" aria-label="Escuchar este mensaje" style="min-height:32px;padding:2px 8px">▶</button>` : ""}</div>`).join("");
    chat.querySelectorAll("button[data-i]").forEach((b) => b.onclick = () => speak(history[b.dataset.i].content));
    chat.scrollTop = chat.scrollHeight;
  };
  let thinking = false, handsFree = false;
  async function turn(forceVoice) {
    thinking = true;
    st.className = "status muted"; st.innerHTML = `<span class="spinner" aria-hidden="true"></span>Pensando…`;
    $("#send").disabled = true;
    let ok = true;
    try {
      const { reply } = await api("/api/chat", { topics, mock, history });
      history.push({ role: "assistant", content: reply }); render();
      st.textContent = forceVoice ? "Hablando…" : "";
      if (forceVoice || $("#autoplay").checked) await speak(reply);
    } catch (e) { ok = false; st.className = "status error"; st.textContent = e.message; }
    $("#send").disabled = false;
    thinking = false;
    return ok;
  }
  // manos libres: escucha → detecta la pausa → transcribe → responde en voz alta → vuelve a escuchar
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const meter = $("#meter"), hands = $("#hands"), done = $("#done");
  function setHands(on) {
    handsFree = on;
    hands.setAttribute("aria-pressed", String(on));
    hands.innerHTML = on ? "■ Salir de la entrevista por voz" : `${ICON.headphones} Entrevista por voz`;
    hands.className = on ? "secondary" : "primary";
    $("#manual").hidden = on; $("#send").hidden = on;
    if (!on) { done.hidden = true; meter.hidden = true; listenOnce.cancel?.(); stopAudio(); }
  }
  async function handsLoop() {
    if (!SR && !CFG.transcribe) { st.className = "status error"; st.textContent = "La entrevista por voz necesita la clave de Gemini o de Groq (Ajustes → Proveedores de IA)."; return setHands(false); }
    let misses = 0;
    while (handsFree) {
      while (thinking && handsFree) await sleep(200);
      if (!handsFree) break;
      st.className = "status muted";
      st.innerHTML = `<span class="rec-dot" aria-hidden="true"></span>Te escucho… responde y haz una pausa de 3 segundos al terminar`;
      done.hidden = false; meter.hidden = false;
      const processing = (ph) => {
        if (ph !== "processing") return;
        done.hidden = true; meter.hidden = true;
        st.innerHTML = `<span class="spinner" aria-hidden="true"></span>Transcribiendo…`;
      };
      let text;
      try {
        // en una entrevista se piensa en voz alta: la pausa para cortar es más larga que en una charla
        text = SR ? await listenOnce((x) => (say.value = x), processing, { auto: true })
          : await recordAndTranscribe(processing, { autoStop: true, pause: 3000, onLevel: (v) => (meter.firstElementChild.style.width = `${Math.round(v * 100)}%`) });
      } catch (e) {
        done.hidden = true; meter.hidden = true;
        if (!handsFree || e.cancelled) break;
        if ((e.silent || /No se oyó/.test(e.message)) && ++misses < 2) { st.textContent = "No te oí. Te escucho otra vez…"; await sleep(800); continue; }
        st.className = "status error"; st.textContent = e.silent ? "No te oí. Pulsa «Entrevista por voz» cuando quieras seguir." : e.message;
        setHands(false); break;
      }
      done.hidden = true; meter.hidden = true;
      if (!handsFree) break;
      misses = 0;
      if (!text?.trim()) continue;
      history.push({ role: "user", content: text.trim() }); say.value = ""; render();
      if (!(await turn(true))) { setHands(false); break; }
    }
  }
  hands.onclick = () => { if (handsFree) return setHands(false); setHands(true); handsLoop(); };
  done.onclick = () => listenOnce.stop?.();
  $("#begin").onclick = () => {
    const m = $("#iv-mode").value;
    mock = m === "mock";
    topics = m === "custom" ? $("#iv-custom").value.trim() : m === "week" ? `${w.theme}. Questions like: ${w.interview.join("; ")}` : "";
    if (m === "custom" && !topics) return $("#iv-custom").focus();
    history = []; render(); $("#room").hidden = false; $("#fb").hidden = true; turn();
  };
  $("#send").onclick = () => {
    const t = say.value.trim(); if (!t) return say.focus();
    history.push({ role: "user", content: t }); say.value = ""; render(); turn();
  };
  $("#mic").onclick = async (e) => {
    const t = await micFlow(e.currentTarget, st, { onInterim: (x) => (say.value = x), lock: [$("#send"), $("#end")] });
    if (t) { say.value = t; st.className = "status good"; st.textContent = "Listo. Revisa el texto y pulsa Enviar."; say.focus(); }
  };
  $("#end").onclick = async () => {
    if (handsFree) setHands(false);
    if (history.filter((m) => m.role === "user").length < 2) { st.className = "status error"; st.textContent = "Responde al menos dos preguntas antes de evaluar."; return; }
    const fb = $("#fb"); fb.hidden = false; fb.innerHTML = spin("Evaluando tu entrevista…");
    $("#end").disabled = true; fb.scrollIntoView({ behavior: "smooth", block: "start" });
    try {
      const r = await api("/api/interview/grade", { topics: mock ? "" : topics, history, areas: AREAS.map((a) => areaDef(a.id)) });
      r.questions.filter((q) => /falt|incomplet|incorrect|vag|no respond/i.test(q.verdict_es)).slice(0, 3).forEach((q) => addCard(q.question, q.model_answer, "Respuesta modelo de entrevista"));
      addResult({ kind: "interview", area: "english", score: r.score, technical: r.technical, communication: r.communication, areas: r.areas, mock });
      markDone("interview");
      fb.innerHTML = `
        <h2>Evaluación</h2>
        <div class="ring-row">${ring(r.score, "Global")}${ring(r.technical, "Técnica")}${ring(r.communication, "Comunicación")}
          <div><p>¿Pasaría? <strong>${esc({ no: "No", "leaning no": "Probablemente no", "leaning yes": "Probablemente sí", yes: "Sí" }[r.hire_signal])}</strong></p></div></div>
        <p>${esc(r.summary_es)}</p>
        <h3>Pregunta por pregunta</h3>
        <ul class="clean">${r.questions.map((q, i) => `<li><strong>${esc(q.question)}</strong><br>${esc(q.verdict_es)}<br>
          <span class="muted">Respuesta modelo:</span> <span>${esc(q.model_answer)}</span> <button class="secondary" data-ma="${i}" aria-label="Escuchar la respuesta modelo" style="min-height:32px;padding:2px 8px">▶</button></li>`).join("")}</ul>
        <h3>Próximo foco</h3><p>${esc(r.next_focus_es)}</p>
        <p class="muted">Las respuestas modelo de lo que te costó pasaron a Repaso. Practica las respuestas modelo en voz alta.</p>
        <div class="row"><button class="primary" id="again">Seguir la entrevista</button><button class="secondary" id="fresh">Empezar otra</button></div>`;
      fb.querySelectorAll("[data-ma]").forEach((b) => b.onclick = () => speak(r.questions[b.dataset.ma].model_answer));
      $("#again").onclick = () => { $("#room").scrollIntoView({ behavior: "smooth", block: "end" }); say.focus(); };
      $("#fresh").onclick = () => { fb.hidden = true; $("#room").hidden = true; history = []; el.scrollIntoView({ behavior: "smooth" }); $("#iv-mode").focus(); };
      announce("Evaluación lista");
      fb.querySelector("h2").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { fb.innerHTML = `<p class="status error">${esc(e.message)}</p>`; }
    $("#end").disabled = false;
  };
}

// ---------- Proyecto de portafolio: hitos semanales y revisión del repo de GitHub ----------
// lee el repo público con la API de GitHub: árbol completo y los archivos que importan para revisar el hito
async function readRepo(url) {
  const m = String(url).trim().match(/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/|$)/);
  if (!m) throw new Error("Pega la URL del repo, por ejemplo https://github.com/tu-usuario/monthly-requests");
  const [, owner, repo] = m, gh = (p) => fetch(`https://api.github.com/repos/${owner}/${repo}${p}`, { headers: { accept: "application/vnd.github+json" } })
    .then(async (r) => { if (r.ok) return r.json(); throw new Error(r.status === 404 ? "No encuentro ese repo. ¿Es público?" : r.status === 403 ? "GitHub limita las consultas sin cuenta (60 por hora). Prueba en un rato." : `GitHub: error ${r.status}`); });
  const info = await gh(""), branch = info.default_branch;
  const tree = (await gh(`/git/trees/${encodeURIComponent(branch)}?recursive=1`)).tree.filter((t) => t.type === "blob");
  const skip = /(^|\/)(node_modules|dist|build|coverage|\.next|public\/assets)\/|package-lock\.json|yarn\.lock|pnpm-lock|\.(png|jpe?g|gif|svg|ico|webp|woff2?|ttf|map|lock)$/i;
  const prio = (p) => (/^(package\.json|README\.md|vite\.config\.\w+|\.github\/workflows\/)/i.test(p) ? 0 : /^src\/(main|App|store)/.test(p) ? 1 : /^src\//.test(p) ? 2 : /test|spec/i.test(p) ? 2 : 3);
  const want = tree.filter((t) => !skip.test(t.path) && t.size < 40000 && prio(t.path) < 3).sort((a, b) => prio(a.path) - prio(b.path) || a.path.localeCompare(b.path));
  const files = []; let total = 0;
  for (const t of want.slice(0, 45)) {
    if (total > 80000) break;
    const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${t.path.split("/").map(encodeURIComponent).join("/")}`);
    if (!r.ok) continue;
    const content = (await r.text()).slice(0, 12000); total += content.length;
    files.push({ path: t.path, content });
  }
  return { tree: tree.filter((t) => !skip.test(t.path)).map((t) => t.path).join("\n"), files, name: `${owner}/${repo}` };
}
function project(el) {
  const wk = selWeek, w = WEEKS[wk], P = (S.project ||= { repo: "", done: {}, reviews: {} }), done = P.done[wk] || [];
  const rv = P.reviews[wk], todayDone = S.days[dayKey()]?.project;
  el.innerHTML = `<section class="card"><h2>Proyecto de portafolio</h2>
    <p class="muted">${S.plan ? `<strong>${esc(S.plan.project.name)}</strong>: ${esc(S.plan.project.pitch_es)}` : "<strong>Monthly requests platform</strong>: una app para gestionar solicitudes mensuales (crear, filtrar, ver totales por mes) con React, Redux Toolkit y tests."} Cubre lo que pide la oferta y es lo que enseñarás en las entrevistas. Cada semana tiene un hito.</p>
    <label for="pj-w">Hito</label><select id="pj-w">${WEEKS.map((x, i) => `<option value="${i}" ${i === wk ? "selected" : ""}>Semana ${i + 1}: ${esc(x.milestone.title)}${P.reviews[i]?.approve ? " ✓" : ""}</option>`).join("")}</select>
    <h3>${esc(w.milestone.title)}</h3>
    <ul class="clean" style="list-style:none;padding:0">${w.milestone.tasks.map((t, i) => `<li><label class="row"><input type="checkbox" data-i="${i}" ${done[i] ? "checked" : ""}> ${esc(t)}</label></li>`).join("")}</ul>
    <p><button class="${todayDone ? "secondary" : "primary"}" id="pj-today" ${todayDone ? "disabled" : ""}>${todayDone ? "Hoy ya avanzaste el proyecto ✓" : "Hoy avancé el proyecto (10 min o más)"}</button></p>
  </section>
  <section class="card"><h2>Revisión del hito</h2>
    <p class="muted">Pega la URL de tu repo <strong>público</strong> de GitHub: la app lee los archivos principales (package.json, README y src/) y la IA revisa el hito como un pull request. Si el repo es privado, pega el código abajo.</p>
    <label for="pj-repo">Repositorio</label><input type="text" id="pj-repo" value="${esc(P.repo)}" placeholder="https://github.com/tu-usuario/monthly-requests" spellcheck="false">
    <details style="margin-top:8px"><summary>O pegar el código a mano</summary><textarea id="pj-paste" rows="8" spellcheck="false" placeholder="// src/App.jsx&#10;..."></textarea></details>
    <div class="row" style="margin-top:12px"><button class="primary" id="pj-go">Revisar el hito</button></div>
    <div id="pj-st"></div><div id="pj-rv">${rv ? reviewHTML(rv) : ""}</div></section>`;
  $("#pj-w").onchange = (e) => { selWeek = +e.target.value; project(el); $("#pj-w").focus(); };
  el.querySelectorAll("input[data-i]").forEach((c) => c.onchange = () => { (P.done[wk] ||= [])[+c.dataset.i] = c.checked; save(); });
  $("#pj-today").onclick = () => { markDone("project"); project(el); toast("Anotado. ¡Sigue así!"); };
  $("#pj-go").onclick = async () => {
    const st = $("#pj-st"), b = $("#pj-go"), paste = $("#pj-paste").value.trim();
    P.repo = $("#pj-repo").value.trim(); save();
    b.disabled = true;
    try {
      st.innerHTML = spin(paste ? "Revisando…" : "Leyendo el repo en GitHub…");
      const repo = paste ? { tree: "", files: [{ path: "(pegado)", content: paste.slice(0, 90000) }] } : await readRepo(P.repo);
      if (!repo.files.length) throw new Error("No encontré archivos de código en el repo (¿está vacío?).");
      st.innerHTML = spin(`Revisando ${repo.files.length} archivos…`);
      const r = await api("/api/project/review", { milestone: w.milestone, tree: repo.tree, files: repo.files, project: S.plan && { name: S.plan.project.name, pitch: S.plan.project.pitch_es } });
      P.reviews[wk] = { ...r, date: today() };
      P.done[wk] = r.checklist.map((c) => c.done);
      r.issues.filter((i) => ["blocker", "major"].includes(i.severity)).slice(0, 2).forEach((i) => addCard(`${i.file}: ${i.comment_es}`, i.suggestion || i.comment_es, "Revisión del proyecto"));
      addResult({ kind: "project", area: "react", score: r.score, milestone: wk + 1 });
      markDone("project");
      st.innerHTML = ""; project(el); $("#pj-rv").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { st.innerHTML = `<p class="status error">${esc(e.message)}</p>`; b.disabled = false; }
  };
}
function reviewHTML(r) {
  return `<h3>${r.approve ? "✓ Hito aprobado" : "Cambios solicitados"} <span class="muted">· ${esc(r.date || "")}</span></h3>
    <div class="ring-row">${ring(r.score, "Hito")}<p style="flex:1">${esc(r.summary_es)}</p></div>
    <ul class="tests">${r.checklist.map((c) => `<li class="${c.done ? "t-ok" : "t-bad"}">${esc(c.task)}<br><span class="muted">${esc(c.note_es)}</span></li>`).join("")}</ul>
    ${r.issues.length ? `<h3>Comentarios</h3><ul class="clean">${r.issues.map((i) => `<li><span class="sev sev-${i.severity}">${i.severity}</span> <code>${esc(i.file)}</code> ${esc(i.comment_es)}${i.suggestion ? pre(i.suggestion) : ""}</li>`).join("")}</ul>` : ""}
    ${r.next_es.length ? `<h3>Siguientes pasos</h3><ul class="clean">${r.next_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
}

// ---------- Repaso (Leitner) ----------
function review(el) {
  const due = dueCards();
  if (!due.length) {
    el.innerHTML = `<section class="card"><h2>Repaso</h2><p>No hay tarjetas pendientes hoy. ${S.deck.length ? `Tienes ${S.deck.length} en total.` : "Se crean solas con tus fallos de teoría, las lecciones de las code reviews y las correcciones de las entrevistas."}</p></section>`;
    if (S.deck.length) markDone("review");
    return;
  }
  const c = due[0], multi = (t) => (/\n/.test(t) ? pre(t) : `<p style="font-size:20px">${esc(t)}</p>`);
  el.innerHTML = `
    <section class="card">
      <h2>Repaso · ${due.length} pendientes</h2>
      <p class="muted">${esc(c.note)}</p>
      ${multi(c.front)}
      <p class="muted">Respóndete en voz alta antes de mirar.</p>
      <button class="primary" id="show">Mostrar respuesta</button>
      <div id="back" hidden>
        <div class="prose"><strong>${/\n/.test(c.back) ? pre(c.back) : esc(c.back)}</strong></div>
        <div class="row" style="margin-top:12px">${/\n|[{};]/.test(c.back) ? "" : `<button class="secondary" id="play" aria-label="Escuchar la respuesta">▶</button>`}
        <button class="secondary" id="no">No la sabía</button><button class="primary" id="yes">La sabía</button></div>
      </div>
    </section>`;
  $("#show").onclick = () => { $("#back").hidden = false; $("#show").hidden = true; $("#yes").focus(); };
  $("#play")?.addEventListener("click", () => speak(c.back));
  const grade = (ok) => {
    c.box = ok ? Math.min(c.box + 1, BOX_DAYS.length - 1) : 0;
    const d = new Date(); d.setDate(d.getDate() + (ok ? BOX_DAYS[c.box] : 0));
    c.due = ok ? d.toISOString().slice(0, 10) : today();
    if (!ok) S.deck.push(S.deck.splice(S.deck.indexOf(c), 1)[0]); // al final de la cola de hoy
    save(); review(el);
  };
  $("#yes").onclick = () => grade(true);
  $("#no").onclick = () => grade(false);
}

// ---------- Test inicial y análisis de ofertas ----------
const SPOKEN_Q = "Háblame de un proyecto con React que hayas hecho o en el que hayas trabajado: qué hacía, cómo manejabas el estado y una decisión técnica que tomaste.";
// ---------- Ajustes → Proveedores de IA: se usan en cadena; si uno está saturado o sin cupo, contesta el siguiente ----------
// las claves nunca vuelven a la app: el servidor (o el teléfono) solo dice si están puestas
async function aiCard(box) {
  let r;
  try { r = await post("/api/keys", {}); } catch (e) { box.innerHTML = `<h2>Proveedores de IA</h2><p class="status error">${esc(e.message)}</p>`; return; }
  const free = { gemini: "también dicta tu voz en el teléfono", groq: "muy rápido; también dicta tu voz en el teléfono", cerebras: "muy rápido", openrouter: "modelos «:free»; último respaldo" };
  box.innerHTML = `<h2>Proveedores de IA</h2>
    <p class="muted">Generan las preguntas, los ejercicios, las entrevistas y las revisiones. Se usan en este orden y, si uno está saturado o sin cupo, contesta el siguiente. Tu código lo corrigen siempre los tests del sandbox, no la IA.</p>
    ${window.MOBILE ? "" : `<h3>Con tu cuenta (sin claves)</h3>
    <p class="muted">Como lpm: Dev Coach usa los programas oficiales con la sesión que inicias una vez. Claude gasta el cupo de tu plan Pro o Max; Gemini, el de tu cuenta de Google. No cobran por API.</p>
    <fieldset class="acc"><legend>Conexión principal (la otra queda de respaldo)</legend>
    ${r.accounts.map((a) => { const v = a.id === "claude" ? "claude" : "gemini"; return `<div class="prov">
      <label class="radio"><input type="radio" name="ai-first" value="${v}" ${r.first === v ? "checked" : ""} ${a.found ? "" : "disabled"}> <strong>${esc(a.label)}</strong></label>
      <span class="muted">${a.found ? (a.on ? "instalado" : "desactivado en el .env") : "no instalado"}</span>
      <div class="row"><button class="secondary" data-login="${a.id}">${a.found ? "Iniciar sesión…" : "Instalar e iniciar sesión…"}</button>${a.on ? `<button class="secondary" data-test="${a.id}">Probar</button>` : ""}</div>
      <p class="status" id="k-${a.id}" role="status"></p></div>`; }).join("")}
    </fieldset>
    <p class="muted">«Iniciar sesión» abre Terminal: en Claude se abre el inicio de sesión; en Gemini se abre Antigravity: inicia sesión con tu cuenta de Google. Luego vuelve y pulsa «Probar».</p>
    <h3>Claves gratis (respaldo)</h3>`}
    <p class="muted">Cada servicio da una clave gratis al crear una cuenta (sin tarjeta). Se guardan solo en este ${window.MOBILE ? "teléfono" : "Mac"}.</p>
    ${r.providers.map((p) => `<div class="prov">
      <p><strong>${esc(p.label)}</strong> · ${p.set ? "clave guardada" : "sin clave"} <span class="muted">(${esc(free[p.id] || "")})</span> · <a href="${esc(p.url)}" target="_blank" rel="noopener">Conseguir una clave</a></p>
      <div class="row"><label class="sr-only" for="k-in-${p.id}">Clave de ${esc(p.label)}</label><input type="password" id="k-in-${p.id}" autocomplete="off" spellcheck="false" placeholder="${p.set ? "Pega otra para cambiarla" : "Pega tu clave"}">
        <button class="primary" data-save="${p.id}">Probar y guardar</button>${p.set ? `<button class="secondary" data-test="${p.id}">Probar</button><button class="secondary" data-del="${p.id}">Quitar</button>` : ""}</div>
      <p class="status" id="k-${p.id}" role="status"></p></div>`).join("")}`;
  const st = (id, cls, html) => { const e = $(`#k-${id}`, box); e.className = `status ${cls}`; e.innerHTML = html; };
  const busy = (id) => st(id, "muted", `<span class="spinner" aria-hidden="true"></span>Probando…`);
  box.querySelectorAll("[data-test]").forEach((b) => (b.onclick = async () => {
    const id = b.dataset.test; busy(id);
    try { await post("/api/keys", { test: id }); st(id, "good", "Funciona."); } catch (e) { st(id, "error", esc(e.message)); }
  }));
  box.querySelectorAll("[data-save]").forEach((b) => (b.onclick = async () => {
    const id = b.dataset.save, key = $(`#k-in-${id}`, box).value.trim();
    if (!key) return $(`#k-in-${id}`, box).focus();
    busy(id);
    try {
      await post("/api/keys", { test: id, key }); // primero se prueba: una clave que no sirve no se guarda
      await post("/api/keys", { set: { [id]: key } });
      CFG = await (await fetch("/api/config")).json();
      toast("Clave guardada."); aiCard(box);
    } catch (e) { st(id, "error", `La clave no funciona: ${esc(e.message)}`); }
  }));
  box.querySelectorAll('input[name="ai-first"]').forEach((i) => (i.onchange = async () => {
    await post("/api/keys", { first: i.value }); toast(`Conexión principal: ${i.value === "claude" ? "Claude" : "Gemini"}.`);
  }));
  box.querySelectorAll("[data-login]").forEach((b) => (b.onclick = async () => {
    const id = b.dataset.login;
    try { await post("/api/keys", { login: id }); st(id, "muted", "Terminal abierto: inicia sesión ahí y luego pulsa «Probar» (o vuelve a abrir Ajustes si lo acabas de instalar)."); }
    catch (e) { st(id, "error", esc(e.message)); }
  }));
  box.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm("¿Quitar esta clave?")) return;
    await post("/api/keys", { set: { [b.dataset.del]: "" } }); aiCard(box);
  }));
}

// ---------- plan a medida: la IA rehace las semanas para la oferta y lo que te falta; se revisa y edita antes de usarlo ----------
// crea un plan para una oferta de la lista (Empleo → Ofertas); se añade a S.plans y se puede activar
function planCard(box, offer) {
  const cur = 8;
  box.innerHTML = `<section class="card"><h2>Plan a medida</h2>
    <p>La IA rehace las semanas para <strong>${esc(offer.title)}</strong> según lo que pide y lo que te falta (tus resultados${S.placement ? " y tu test de nivel" : ""}). Si la oferta pide algo que no está en el plan (TypeScript, Next.js…), lo añade como área nueva. Antes de usarlo puedes revisarlo y editarlo.</p>
    <p class="muted">Tus resultados, tarjetas y CV valen para todos tus planes: cada plan solo cambia el orden y el foco de las semanas.</p>
    <div class="row"><label for="pl-n">Semanas que tienes</label>
      <select id="pl-n">${Array.from({ length: 12 }, (_, i) => i + 1).map((n) => `<option value="${n}" ${n === cur ? "selected" : ""}>${n}${n < 4 ? " (sprint para la entrevista)" : ""}</option>`).join("")}</select>
      <button class="primary" id="pl-go">Crear plan</button></div>
    <p class="muted small" id="pl-short" ${cur < 4 ? "" : "hidden"}>Con menos de 4 semanas no da para aprenderlo todo: el plan se centra en las bases que más pide la oferta y en llegar preparado a la entrevista, con un proyecto pequeño que puedas terminar.</p>
    <div id="pl-out" aria-live="polite"></div></section>`;
  const out = $("#pl-out", box);
  $("#pl-n", box).onchange = (e) => ($("#pl-short", box).hidden = Number(e.target.value) >= 4);
  const gen = async () => {
    const b = $("#pl-go", box), n = Number($("#pl-n", box).value);
    b.disabled = true; out.innerHTML = spin(`Diseñando tu plan de ${n} semanas… (puede tardar un minuto)`);
    try {
      const p = await api("/api/plan", {
        weeks: n, placement: S.placement,
        job: { title: offer.title, weights: offer.weights, extras: offer.extras, text: offer.text },
        readiness: STANDARD.areas.map((a) => ({ id: a.id, pct: readiness(S, a.id)?.pct ?? null })),
      });
      preview(p, n);
    } catch (e) { out.innerHTML = `<p class="status error">${esc(e.message)}</p>`; }
    b.disabled = false;
  };
  $("#pl-go", box).onclick = gen;
  function preview(p, n) {
    const label = (id) => p.extraAreas.find((a) => a.id === id)?.label || AREA[id]?.label || STANDARD.areas.find((a) => a.id === id)?.label || id;
    out.innerHTML = `<h3>${esc(p.title)}</h3>
      <p><strong>Proyecto:</strong> ${esc(p.project.name)}. ${esc(p.project.pitch_es)}</p>
      ${p.extraAreas.length ? `<p><strong>Áreas nuevas:</strong> ${p.extraAreas.map((a) => `${esc(a.label)} ${"★".repeat(a.weight)}`).join(" · ")}</p>` : ""}
      <p class="muted">Revisa cada semana y cambia lo que quieras: tema, temas e hito.</p>
      ${p.weeks.map((w, i) => `<details ${i === 0 ? "open" : ""}><summary><strong>Semana ${i + 1}</strong> · ${esc(w.theme)} <span class="muted">(${w.focus.map((id) => esc(label(id))).join(", ")})</span></summary>
        <label for="pl-t${i}">Tema</label><input id="pl-t${i}" value="${esc(w.theme)}">
        <label for="pl-p${i}">Temas</label><textarea id="pl-p${i}" rows="2">${esc(w.topics)}</textarea>
        <label for="pl-m${i}">Hito del proyecto</label><input id="pl-m${i}" value="${esc(w.milestone.title)}">
        <label for="pl-k${i}">Tareas del hito (una por línea)</label><textarea id="pl-k${i}" rows="4">${esc(w.milestone.tasks.join("\n"))}</textarea>
        <p class="muted">Entrevista: ${w.interview.map(esc).join(" · ")}</p></details>`).join("")}
      <div class="row" style="margin-top:12px"><button class="primary" id="pl-use">Guardar este plan</button><button class="secondary" id="pl-again">Regenerar</button></div>`;
    $("#pl-again", out).onclick = gen;
    $("#pl-use", out).onclick = () => {
      const weeks = p.weeks.map((w, i) => ({ ...w,
        theme: $(`#pl-t${i}`, out).value.trim() || w.theme, topics: $(`#pl-p${i}`, out).value.trim() || w.topics,
        milestone: { title: $(`#pl-m${i}`, out).value.trim() || w.milestone.title, tasks: $(`#pl-k${i}`, out).value.split("\n").map((t) => t.trim()).filter(Boolean) } }));
      const plan = { id: uid(), offerId: offer.id, title: p.title, project: p.project, extraAreas: p.extraAreas, weeks, created: today() };
      (S.plans ||= []).push(plan); save(); offerPlan = null;
      if (confirm(`Plan «${p.title}» guardado. ¿Empezar con él ahora? Empieza hoy en la semana 1 de ${n}. Tus resultados y tarjetas se conservan, y tu plan actual queda guardado tal cual.`)) return switchPlan(plan.id);
      cvGo("offers"); toast("Plan guardado: actívalo cuando quieras desde la oferta o desde Plan.");
    };
    $("#pl-use", out).focus();
  }
}
function test(el) {
  const W = weights(S);
  let step = 0, quizOut = [], codeRes = null, spoken = "", exP;
  const areas = AREAS.filter((a) => a.id !== "english" && W[a.id] > 0);
  function intro() {
    {
      const welcome = !S.placement;
      el.innerHTML = `<section class="card"><h2>${welcome ? `Hola, ${esc(ME.name)}: primero, tu punto de partida` : "Test inicial"}</h2>
        ${welcome ? `<p>Antes de empezar el plan, unos 25 minutos para saber qué dominas y qué te falta para el puesto. Así empiezas en la semana que te corresponde.</p>` : ""}
        <p>Tres partes: <strong>teoría</strong> (2 preguntas de cada requisito: ${areas.length * 2} en total), <strong>un ejercicio de React</strong> con tests y <strong>una pregunta de entrevista</strong> (habla 1-2 minutos).</p>
        <p class="muted">Responde sin buscar nada: el objetivo es medir, no acertar.${S.placement ? ` Último resultado: <strong>${esc(S.placement.level)}</strong> (${esc(S.placement.date)}). Repetirlo vuelve a fijar tu semana de inicio.` : ""}</p>
        <div class="row"><button class="primary" id="go">Empezar el test</button>${welcome ? `<button class="secondary" id="skip">Ahora no, ir al plan</button>` : ""}</div><div id="st0"></div></section>
        <section class="card"><h2>Ofertas y planes</h2>
        <p>Tus ofertas, un plan de estudio para cada una y tu CV adaptado están en <strong>Empleo</strong>.</p>
        <p class="muted">Oferta activa: <strong>${S.job ? esc(S.job.title) : "oferta de Junior React Developer de referencia"}</strong>.</p>
        <button class="secondary" id="to-jobs">Ir a Empleo → Ofertas</button></section>`;
      $("#to-jobs").onclick = () => cvGo("offers");
      $("#go").onclick = async () => {
        const b = $("#go"); b.disabled = true; $("#st0").innerHTML = spin(`Preparando las ${areas.length * 2} preguntas…`);
        // el ejercicio se prepara mientras respondes la teoría
        exP = makeExercise({ area: "react", kind: "react", level: "junior" });
        exP.catch(() => {});
        try {
          const { questions } = await api("/api/quiz", { areas: areas.map((a) => areaDef(a.id)), perArea: 2, n: areas.length * 2, level: "mixed: from basic to solid junior, to measure the level" });
          step = 1; render(questions);
        } catch (e) { $("#st0").innerHTML = `<p class="status error">${esc(e.message)}</p>`; b.disabled = false; }
      };
      $("#skip")?.addEventListener("click", () => go("today"));
    }
    $("#view").focus();
  }
  function render(questions) {
    if (step === 0) return intro();
    if (step === 1) return quizUI(el, questions, { title: "Parte 1 de 3 · Teoría", submitText: "Corregir y seguir", onDone: (out, st) => {
      quizOut = out;
      st.innerHTML = `<p class="good">Teoría corregida. Revisa las explicaciones si quieres y sigue.</p><button class="primary" id="next">Parte 2: ejercicio de React</button>`;
      $("#next").onclick = () => { step = 2; render(); };
      $("#next").focus();
    } });
    if (step === 2) {
      el.innerHTML = `<section class="card"><h2>Parte 2 de 3 · Ejercicio de React</h2><div id="ex">${spin("Preparando el ejercicio…")}</div></section>`;
      exP.then((x) => exerciseUI($("#ex"), x, { review: false, onDone: (r) => { codeRes = r; step = 3; render(); } }))
        .catch((e) => { $("#ex").innerHTML = `<p class="status error">${esc(e.message)}</p><button class="secondary" id="skipx">Saltar esta parte</button>`; $("#skipx").onclick = () => { step = 3; render(); }; });
      return;
    }
    if (step === 3) {
      el.innerHTML = `<section class="card"><h2>Parte 3 de 3 · Entrevista</h2>
        <p style="font-size:20px">${esc(SPOKEN_Q)}</p>
        <div class="row"><button class="secondary" id="hear" aria-label="Escuchar la pregunta">▶</button>
        <button class="mic" id="mic" aria-pressed="false" aria-label="Grabar respuesta">${ICON.mic}</button></div>
        <p class="status muted" id="st" role="status"></p>
        <label for="ans" class="muted">Tu respuesta (dicta o escribe; 1-2 minutos)</label><textarea id="ans" rows="6">${esc(spoken)}</textarea>
        <div class="row" style="margin-top:8px"><button class="primary" id="next">Ver mi resultado</button></div></section>`;
      $("#hear").onclick = () => speak(SPOKEN_Q);
      $("#mic").onclick = async (e) => {
        const ans = $("#ans"), before = ans.value.trim();
        const x = await micFlow(e.currentTarget, $("#st"), { onInterim: (y) => (ans.value = `${before} ${y}`.trim()), lock: [$("#next")] });
        if (x) { ans.value = `${before} ${x}`.trim(); $("#st").className = "status good"; $("#st").textContent = "Listo. Puedes grabar más o ver tu resultado."; }
      };
      $("#next").onclick = () => { spoken = $("#ans").value.trim(); step = 4; render(); };
      return;
    }
    el.innerHTML = `<section class="card"><h2>Calculando tu punto de partida…</h2><div id="st">${spin("Evaluando tus respuestas.")}</div></section>`;
    const A = byArea(quizOut);
    api("/api/diagnose", { areas: A, code: codeRes && { passed: codeRes.passed, total: codeRes.total, gaveUp: codeRes.gaveUp, prompt: codeRes.prompt, code: codeRes.code }, spoken: { question: SPOKEN_Q, text: spoken } }).then((r) => {
      const startWeek = Math.max(1, Math.min(6, Math.round(r.start_week)));
      S.placement = { level: r.level, start_week: startWeek, date: today(), summary_es: r.summary_es };
      A.forEach((a) => addResult({ kind: "test", area: a.id, score: a.pct }));
      if (codeRes) addResult({ kind: "test", area: "react", score: codeRes.score });
      if (!S.plan) { S.start = today(); S.weekOffset = startWeek - 1; selWeek = currentWeek(); }
      save();
      el.innerHTML = `<section class="card"><h2>Tu nivel para el puesto: ${esc(r.level)}</h2>
        ${codeRes ? `<p>Ejercicio: <strong>${codeRes.passed}/${codeRes.total} tests</strong></p>` : ""}
        <p>${esc(r.summary_es)}</p>
        <ul class="amap">${A.map((a) => `<li><span>${esc(a.label)}</span><span class="crit-bar ${a.pct >= 70 ? "ok" : a.pct < 50 ? "low" : ""}" role="img" aria-label="${esc(a.label)}: ${a.pct} de 100"><i style="width:${a.pct}%"></i></span><b>${a.pct}</b></li>`).join("")}</ul>
        <h3>Puntos fuertes</h3><ul class="clean">${r.strengths_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <h3>A reforzar</h3><ul class="clean">${r.weaknesses_es.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        ${S.plan ? `<p>Sigues con tu plan a medida (<strong>${esc(S.plan.title)}</strong>). Si estos resultados cambian mucho lo que te falta, rehazlo para que reparta las semanas de nuevo.</p>
        <div class="row"><button class="primary" id="toplan">Ir al plan</button><button class="secondary" id="replan">Rehacer el plan con estos resultados</button></div></section>`
        : `<p>Empiezas hoy en la <strong>semana ${startWeek}: ${esc(WEEKS[startWeek - 1].theme)}</strong>. Lo que falles de las semanas anteriores te seguirá apareciendo en Teoría y Repaso.</p>
        <button class="primary" id="toplan">Ir al plan</button></section>`}`;
      $("#toplan").onclick = () => go("today");
      $("#replan")?.addEventListener("click", () => { step = 0; render(); $("#pl-go")?.scrollIntoView({ block: "center" }); $("#pl-go")?.focus(); });
      announce(`Nivel ${r.level}`);
    }).catch((e) => {
      $("#st").innerHTML = `<p class="status error">${esc(e.message)}</p><button class="primary" id="retry">Reintentar</button>`;
      $("#retry").onclick = () => render();
    });
  }
  intro();
}

// ---------- Ajustes: perfil, inicio, voz, recordatorio, copias y nube ----------
// ---------- Ajustes en pestañas: General · IA · Consumo de IA · Datos ----------
let setTab = "general";
const SET_TABS = [["general", "General"], ["ai", "IA"], ["usage", "Consumo de IA"], ["data", "Datos"]];
// reparte las tarjetas ya pintadas por su título (así cada tarjeta sigue siendo la misma, con sus eventos)
function settingsTabs(el) {
  const tabOf = (h) => (/Proveedores|Conexión|Clave de Gemini/.test(h) ? "ai" : /Copia|Reiniciar/.test(h) ? "data" : "general");
  const cards = [...el.children];
  el.innerHTML = `<div class="tabs" role="tablist" aria-label="Ajustes">${SET_TABS.map(([id, label]) =>
    `<button role="tab" id="tab-s-${id}" aria-controls="tp-s-${id}" aria-selected="${setTab === id}" tabindex="${setTab === id ? 0 : -1}" data-tab="${id}">${label}</button>`).join("")}</div>
    ${SET_TABS.map(([id]) => `<div role="tabpanel" id="tp-s-${id}" aria-labelledby="tab-s-${id}" tabindex="0" ${setTab === id ? "" : "hidden"}></div>`).join("")}`;
  cards.forEach((c) => $(`#tp-s-${tabOf(c.querySelector("h2")?.textContent || "")}`, el).append(c));
  $("#tp-s-usage", el).innerHTML = `<section class="card" id="usage-card"><h2>Consumo de IA</h2><p class="muted">Cargando…</p></section>`;
  const tabs = [...el.querySelectorAll("[role=tab]")];
  const pick = (t) => {
    setTab = t.dataset.tab;
    tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; $(`#tp-s-${x.dataset.tab}`, el).hidden = !on; });
    if (setTab === "usage") usageCard($("#usage-card", el));
    t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => pick(t);
    t.onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d) { e.preventDefault(); pick(tabs[(i + d + tabs.length) % tabs.length]); }
      else if (e.key === "Home") { e.preventDefault(); pick(tabs[0]); } else if (e.key === "End") { e.preventDefault(); pick(tabs.at(-1)); }
    };
  });
  if (setTab === "usage") usageCard($("#usage-card", el));
}

// ---------- Consumo de IA: qué proveedor y modelo contestó, tokens, tiempo y fallos (para decidir mejoras) ----------
const USE_FN = {
  "/api/quiz": "Preguntas de teoría", "/api/theory/grade": "Corrección de teoría", "/api/exercise": "Ejercicio de código", "/api/code/review": "Code review",
  "/api/interview/grade": "Nota de la entrevista", "/api/diagnose": "Diagnóstico", "/api/job": "Análisis de oferta", "/api/cv/parse": "Leer CV o proyectos", "/api/cv/skills": "Skills del CV", "/api/cv/tailor": "CV adaptado a oferta", "/api/cv/review": "Diagnóstico del CV", "/api/cv/coach": "Consultor de CV", "/api/cv/linkedin": "Perfil de LinkedIn", "/api/cv/market": "Lo que piden tus ofertas", "/api/project/review": "Revisión del proyecto",
  "/api/plan": "Plan a medida", "/api/transcribe": "Dictado", "/api/chat": "Conversación / entrevista", "/api/feedback": "Corrección de la conversación",
  "/api/listening": "Escuchar", "/api/placement": "Test de nivel", "/api/reading": "Lectura", "/api/writing": "Escritura", "/api/exam": "Simulacro",
  "/api/exam/grade": "Nota del simulacro", "/api/pronounce": "Pronunciación", app: "Otras",
};
let useDays = 7;
const num = (x) => Math.round(x || 0).toLocaleString("es");
const secs = (ms) => (ms >= 10000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1).replace(".", ",")} s`);
async function usageCard(box) {
  let r;
  try { r = await post("/api/usage", { days: useDays }); }
  catch (e) { box.innerHTML = `<h2>Consumo de IA</h2><p class="status error">${esc(e.message)}</p>`; return; }
  const T = r.total, ok = T.calls ? Math.round((T.ok / T.calls) * 100) : 0;
  const table = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  box.innerHTML = `<h2>Consumo de IA</h2>
    <p class="muted">Cada llamada a la IA ${window.MOBILE || window.B2_MOBILE ? "de este teléfono" : "de este Mac (todos los perfiles)"}: quién contestó, con qué modelo, cuántos tokens, cuánto tardó y si falló.
      Sirve para ver qué proveedor rinde mejor y qué partes de la app gastan más.${r.first ? ` Registro desde el ${esc(new Date(r.first).toLocaleDateString("es"))}.` : ""}</p>
    <div class="row" role="group" aria-label="Periodo">${[[1, "Hoy"], [7, "7 días"], [30, "30 días"], [0, "Todo"]].map(([d, l]) =>
      `<button class="secondary${d === useDays ? " t-sel" : ""}" data-days="${d}" aria-pressed="${d === useDays}">${l}</button>`).join("")}</div>
    ${T.calls ? `<div class="sum-grid">
      <div class="sum-tile"><b>${num(T.calls)}</b><span>llamadas · ${ok}% bien</span></div>
      <div class="sum-tile"><b>${num(T.input)}</b><span>tokens de entrada</span></div>
      <div class="sum-tile"><b>${num(T.output)}</b><span>tokens de salida</span></div>
      <div class="sum-tile"><b>${secs(T.avgMs)}</b><span>tiempo medio</span></div>
      ${T.cost_usd > 0 ? `<div class="sum-tile"><b>$${T.cost_usd.toFixed(2)}</b><span>coste equivalente en la API de Claude (con la suscripción no se cobra)</span></div>` : ""}
    </div>
    <h3>Por proveedor y modelo</h3>
    ${table(["Proveedor", "Modelo", "Llamadas", "Fallos", "Entrada", "Salida", "Tiempo medio"], r.byModel.map((g) =>
      `<tr><th scope="row">${esc(g.label)}</th><td>${esc(g.model)}</td><td>${num(g.calls)}</td><td>${g.fail ? `<span class="error">${num(g.fail)}</span>` : "0"}</td><td>${num(g.input)}</td><td>${num(g.output)}</td><td>${secs(g.avgMs)}</td></tr>`))}
    <h3>Por función</h3>
    ${table(["Función", "Llamadas", "Tokens", "Tiempo medio"], r.byRoute.map((g) =>
      `<tr><th scope="row">${esc(USE_FN[g.key] || g.key)}</th><td>${num(g.calls)}</td><td>${num(g.input + g.output)}</td><td>${secs(g.avgMs)}</td></tr>`))}
    <h3>Últimas llamadas</h3>
    ${table(["Cuándo", "Función", "Proveedor · modelo", "Tokens", "Tiempo", "Resultado"], r.recent.map((x) =>
      `<tr><td>${esc(new Date(x.t).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</td><td>${esc(USE_FN[x.route] || x.route || "—")}</td>
        <td>${esc(x.label)}${x.model ? ` · ${esc(x.model)}` : ""}</td><td>${num((x.input || 0) + (x.output || 0))}</td><td>${secs(x.ms || 0)}</td>
        <td>${x.ok ? `<span class="good">Bien</span>` : `<span class="error">Falló</span><br><small class="muted">${esc((x.error || "").slice(0, 90))}</small>`}</td></tr>`))}`
    : `<p class="muted" style="margin-top:12px">Aún no hay llamadas en este periodo.</p>`}
    <div class="row" style="margin-top:16px"><button class="secondary" id="use-clear">Borrar el registro</button></div>`;
  box.querySelectorAll("[data-days]").forEach((b) => (b.onclick = () => { useDays = +b.dataset.days; usageCard(box); }));
  $("#use-clear", box).onclick = async () => {
    if (!confirm("¿Borrar todo el registro de consumo de IA? No afecta a tu progreso.")) return;
    await post("/api/usage", { clear: true }); usageCard(box);
  };
}
function settings(el) {
  el.innerHTML = `
    <section class="card">
      <h2>Perfil</h2>
      <p class="muted">Cada persona que use este Mac tiene su propio plan, progreso y copias. Se cambia desde la barra lateral.</p>
      <form id="prof" class="stack">
        <label>Nombre <input type="text" id="p-name" maxlength="30" value="${esc(ME.name)}" required></label>
        <label>${ME.hasPin ? "Nuevo PIN (déjalo vacío para no cambiarlo)" : "PIN (opcional, 4 a 8 números)"}
          <input type="password" id="p-pin" inputmode="numeric" pattern="\\d{4,8}" maxlength="8" autocomplete="new-password"></label>
        ${ME.hasPin ? `<label class="row"><input type="checkbox" id="p-nopin"> Quitar el PIN</label>` : ""}
        <div class="row"><button class="primary" type="submit">Guardar perfil</button><button class="secondary" type="button" id="p-out">Cerrar sesión</button></div>
        <p class="status" id="p-st" role="status"></p>
      </form>
    </section>
    <section class="card">
      <h2>Ajustes</h2>
      <p class="muted">Fecha de inicio del plan y voz del entrevistador.</p>
      <label>Fecha de inicio <input type="date" id="start" value="${S.start}"></label>
      <p><label>Voz del entrevistador <select id="voice">${CFG.tts
        ? CFG.voices.map((v) => `<option value="${v}" ${v === S.voice ? "selected" : ""}>${VOICE_INFO[v] || v} (americana)</option>`).join("")
        : `<option value="">Automática</option>${spanishVoices().map((v) => `<option ${v.name === S.voice ? "selected" : ""}>${esc(v.name)}</option>`).join("")}`}</select></label></p>
      <button class="secondary" id="vtest">Probar voz</button>
      <p style="margin-top:16px"><label class="row"><input type="checkbox" id="adapt" ${S.adapt === false ? "" : "checked"}>
        Ajustar los minutos del día a mis resultados (más tiempo a lo más flojo: teoría, código o entrevista)</label></p>
    </section>
    ${reminderHTML()}
    <section class="card">
      <h2>Copia de seguridad</h2>
      <p class="muted">Tu progreso se guarda solo en una base de datos de tu Mac, con una copia automática por día (90 días). Exporta un archivo de vez en cuando para guardarlo fuera, por ejemplo en iCloud Drive.</p>
      <div class="row">
        <button class="secondary" id="export">Exportar progreso</button>
        <button class="secondary" id="import">Importar progreso…</button>
        <input type="file" id="import-file" accept="application/json,.json" hidden>
      </div>
      <p style="margin-top:12px"><label for="bk">Volver a una copia automática</label></p>
      <div class="row"><select id="bk" style="flex:1;min-width:200px"><option value="">Cargando…</option></select>
        <button class="secondary" id="restore">Restaurar</button></div>
      <p class="status" id="bk-st" role="status"></p>
    </section>
    <section class="card danger">
      <h2>Reiniciar mi plan</h2>
      <p class="muted">Empieza de cero: se borran tu progreso, resultados, tarjetas y nivel, y vuelves a hacer el test inicial. Se mantienen tu perfil, voz, recordatorio, copia en la nube, la oferta objetivo y la URL de tu proyecto.
        Tu progreso actual queda guardado en las copias como «antes de reemplazar», por si te arrepientes.</p>
      <button class="secondary" id="reset">Reiniciar mi plan…</button>
    </section>
    <section class="card" id="ai-card"><h2>Proveedores de IA</h2>${spin("Comprobando…")}</section>
    <section class="card">
      <h2>Copia en la nube</h2>
      ${window.MOBILE ? "" : `<p class="muted">Elige una carpeta que se sincronice: la de <strong>Google Drive para escritorio</strong> (en Finder aparece como «Google Drive»), iCloud Drive o Dropbox.
        Dev Coach solo escribe dentro de <strong>«Dev Coach/${esc(ME.name)}»</strong> en esa carpeta: tu progreso actual (progreso.json) y una copia por día de los últimos 30.
        Quién más puede verla lo decides tú al compartir esa carpeta en Drive; si no la compartes, solo la ves tú.</p>`}
      ${window.desk ? `<p>Carpeta: <strong id="cl-dir">${S.cloud?.dir ? esc(S.cloud.dir) : "ninguna"}</strong></p>
      <div class="row"><button class="secondary" id="cl-pick">${S.cloud?.dir ? "Cambiar carpeta…" : "Elegir carpeta…"}</button>
        ${S.cloud?.dir ? `<button class="secondary" id="cl-now">Copiar ahora</button><button class="secondary" id="cl-off">Dejar de copiar</button>` : ""}</div>
      <p class="status" id="cl-st" role="status"></p>
      <p class="muted">Para recuperar el progreso en otro Mac: instala Dev Coach, crea tu perfil y usa «Importar progreso…» con el archivo progreso.json de esa carpeta.</p>`
      : window.MOBILE ? `<p>Comparte tu progreso con el Mac: en el Mac elige la carpeta de Google Drive aquí mismo; luego, en el móvil, pulsa «Vincular» y elige el archivo <strong>Dev Coach/${esc(ME.name)}/progreso.json</strong> en Drive. La app solo tendrá permiso sobre ese archivo.</p>
      <p class="muted">Gana el progreso guardado más tarde; el otro queda en Copias de seguridad.</p>
      <div class="row"><button class="secondary" id="dr-link">Vincular progreso.json de Drive…</button><button class="secondary" id="dr-now" hidden>Sincronizar ahora</button><button class="secondary" id="dr-off" hidden>Desvincular</button></div>
      <p class="status" id="cl-st" role="status"></p>`
      : `<p class="muted">Disponible en la app de escritorio.</p>`}
    </section>`;
  el.insertAdjacentHTML("afterbegin", `<section class="card"><h2>Test de nivel</h2>
      <p class="muted">Opcional: 25 minutos para empezar el plan en la semana que te corresponde.${S.placement ? ` Último: ${esc(S.placement.level)} (${esc(S.placement.date)}).` : ""}</p>
      <button class="secondary" id="go-test">${S.placement ? "Repetir el test" : "Hacer el test de nivel"}</button></section>
    <section class="card"><h2>Conexión con B2 Coach</h2>
      <p class="muted">${window.MOBILE ? "En el móvil, B2 Coach usa sus temas de trabajo tech por defecto." : "Dev Coach deja en este Mac tu semana actual, sus temas y la oferta activa con su fecha de entrevista. B2 Coach lo lee para preparar el inglés del día. No comparte tu CV ni tus resultados."}</p>
      <p class="small">Ahora: semana ${currentWeek() + 1} · ${esc(WEEKS[currentWeek()].theme)}${S.job ? ` · ${esc(S.job.title)}` : ""}</p></section>`);
  $("#go-test", el).onclick = () => go("test");
  settingsTabs(el);
  $("#p-out").onclick = logout;
  $("#reset").onclick = async () => {
    if (!confirm(`¿Reiniciar el plan de ${ME.name}? Empezarás hoy desde el test inicial. Tu progreso actual queda en «Volver a una copia automática» como «antes de reemplazar».`)) return;
    const keep = Object.fromEntries(["voice", "rate", "reminder", "cloud", "adapt", "job"].filter((k) => k in S).map((k) => [k, S[k]]));
    if (S.project?.repo) keep.project = { repo: S.project.repo, done: {}, reviews: {} };
    history.replaceState(null, "", "#test"); // tras recargar, directo al test
    await replaceState({ ...DEFAULTS(), ...keep });
  };
  $("#prof").onsubmit = async (e) => {
    e.preventDefault();
    const st = $("#p-st"), pin = $("#p-pin").value, body = { name: $("#p-name").value };
    if ($("#p-nopin")?.checked) body.pin = ""; else if (pin) body.pin = pin;
    try {
      const P = await post("/api/profiles/update", body);
      Object.assign(ME, P.profiles.find((p) => p.id === ME.id)); sideStats();
      st.className = "status good"; st.textContent = "Perfil guardado.";
      $("#p-pin").value = "";
    } catch (err) { st.className = "status error"; st.textContent = err.message; }
  };
  $("#start").onchange = (e) => { S.start = e.target.value || today(); save(); selWeek = currentWeek(); };
  $("#voice").onchange = (e) => { S.voice = e.target.value; save(); };
  $("#adapt").onchange = (e) => { S.adapt = e.target.checked; save(); };
  $("#vtest").onclick = () => speak("¡Hola! Gracias por venir hoy. ¿Puedes empezar contándome un poco sobre ti?");
  const remSave = (msg) => {
    S.reminder = { on: $("#rem-on").checked, time: $("#rem-time").value || "19:00", atLogin: $("#rem-on").checked && $("#rem-login").checked };
    $("#rem-login").disabled = !S.reminder.on; save();
    const st = $("#rem-st"); st.className = "status good";
    st.textContent = S.reminder.on ? `Listo: te aviso cada día a las ${S.reminder.time} si no has terminado.${msg || ""}` : "Recordatorio desactivado.";
  };
  $("#rem-on").onchange = () => {
    // la primera vez macOS pide permiso para notificaciones
    if ($("#rem-on").checked && "Notification" in window && Notification.permission === "default") Notification.requestPermission();
    remSave(" Si no llega, actívalo en Ajustes del Sistema → Notificaciones → Dev Coach.");
  };
  $("#rem-time").onchange = () => remSave();
  $("#rem-login").onchange = () => remSave();
  const bkSt = $("#bk-st"), sel = $("#bk");
  const clSt = $("#cl-st"), clShow = (c) => {
    if (!clSt || !c) return;
    clSt.className = c.error ? "status error" : "status good";
    clSt.textContent = c.error || `Última copia: ${new Date(c.at).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })} en ${c.folder}`;
  };
  const clNow = async () => { clSt.className = "status"; clSt.textContent = "Copiando…"; clShow((await post("/api/cloud/now", {})).cloud); };
  $("#cl-pick")?.addEventListener("click", async () => {
    const dir = await window.desk.pickFolder(); if (!dir) return;
    S.cloud = { dir }; clearTimeout(saveTimer);
    await post("/api/state/save", { state: S }); await clNow();
    settings(el);
    clShow((await post("/api/backups", {})).cloud);
  });
  $("#cl-now")?.addEventListener("click", clNow);
  aiCard($("#ai-card"));
  if (window.MOBILE) {
    const M = window.MOBILE;
    M.linked().then((on) => { $("#dr-now").hidden = $("#dr-off").hidden = !on; if (on) $("#dr-link").textContent = "Cambiar archivo…"; });
    $("#dr-link").onclick = async () => {
      try {
        clearTimeout(saveTimer); await post("/api/state/save", { state: S });
        const r = await M.linkDrive();
        if (r.changed) { replacing = true; return location.reload(); } // había un progreso más nuevo en Drive
        settings(el); toast(`Vinculado: ${r.name}`);
      } catch (e) { clSt.className = "status error"; clSt.textContent = /cancel/i.test(e.message) ? "" : e.message; }
    };
    $("#dr-now").onclick = async () => {
      const { changed } = await post("/api/cloud/pull", {});
      if (changed) { replacing = true; return location.reload(); }
      clNow();
    };
    $("#dr-off").onclick = async () => { await M.unlinkDrive(); settings(el); };
  }
  $("#cl-off")?.addEventListener("click", () => { delete S.cloud; save(); settings(el); });
  post("/api/backups", {}).then(({ backups, cloud }) => {
    clShow(cloud);
    sel.innerHTML = backups.length ? backups.map((b) => `<option value="${esc(b.day)}">${esc(b.day)} · ${new Date(b.updated_at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}</option>`).join("") : `<option value="">Aún no hay copias</option>`;
  }).catch(() => { sel.innerHTML = `<option value="">No disponible</option>`; });
  $("#export").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: "devcoach", version: 1, exported_at: new Date().toISOString(), state: S }, null, 2)], { type: "application/json" }));
    a.download = `devcoach-progreso-${today()}.json`; a.click(); URL.revokeObjectURL(a.href);
    bkSt.className = "status good"; bkSt.textContent = "Archivo exportado.";
  };
  $("#import").onclick = () => $("#import-file").click();
  $("#import-file").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text()), next = d.state || d;
      if (!next.days || !Array.isArray(next.deck) || !Array.isArray(next.results) || typeof next.start !== "string") throw new Error("Ese archivo no es un progreso de Dev Coach.");
      if (!confirm(`Esto reemplaza tu progreso actual por el del archivo (${Object.keys(next.days).length} días, ${next.deck.length} tarjetas). Tu progreso actual queda guardado en las copias como «antes de reemplazar». ¿Continuar?`)) return;
      await replaceState(next);
    } catch (err) { bkSt.className = "status error"; bkSt.textContent = err.message; }
    e.target.value = "";
  };
  $("#restore").onclick = async () => {
    if (!sel.value) return;
    if (!confirm(`¿Volver al progreso de ${sel.value}? Tu progreso actual queda guardado en las copias como «antes de reemplazar».`)) return;
    try { await replaceState((await post("/api/backups/restore", { day: sel.value })).state); }
    catch (err) { bkSt.className = "status error"; bkSt.textContent = err.message; }
  };
}

speechSynthesis.onvoiceschanged = () => { if (location.hash === "#today" || !location.hash) go("today"); };
// un perfil recién creado empieza por el test inicial: así el plan arranca en la semana que le toca
go(PROFILES.created ? "test" : views[location.hash.slice(1)] ? location.hash.slice(1) : "today");
