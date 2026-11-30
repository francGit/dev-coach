// Lógica de IA de Dev Coach, común a la app de escritorio (server.mjs) y a la de Android (mobile/api.js):
// llamadas a Gemini, schemas y prompts. Solo usa fetch y zod, nada de Node.
import { z } from "zod";
import { STANDARD } from "../public/plan.js";
const AREAS = STANDARD.areas;

// voces Kokoro de inglés americano para el entrevistador
export const VOICES = ["af_heart", "am_michael", "af_bella", "am_puck"];
export const ALL_VOICES = [...VOICES, "af_nicole", "af_sarah", "af_aoede", "am_fenrir", "am_adam", "am_eric"];
// "A: …\nB: …" → un trozo por turno con la voz de cada hablante
export function ttsParts(text, voice, voice2) {
  voice = ALL_VOICES.includes(voice) ? voice : VOICES[0];
  const other = ALL_VOICES.includes(voice2) ? voice2 : voice.startsWith("am_") ? "af_heart" : "am_michael";
  const lines = splitDialogue(text).split("\n").map((l) => l.trim()).filter(Boolean);
  const dialogue = lines.length > 1 && lines.every((l) => /^[AB]:/.test(l));
  return { voice, other, parts: dialogue ? lines.map((l) => ({ text: l.slice(2).trim(), voice: l[0] === "A" ? voice : other })) : [{ text, voice }] };
}
export const DEFAULT_MODELS = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];
// fallo de red (Node: «fetch failed» con causa; navegador: «Failed to fetch»): no es culpa del modelo
const isNetError = (e) => e?.name === "TypeError" && (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|ECONNRESET|UND_ERR_CONNECT/.test(`${e.cause?.code} ${e.cause?.message}`) || /Failed to fetch|Load failed|NetworkError/i.test(e.message));

export function createGemini({ key, models = DEFAULT_MODELS }) {
  // modelos que acaban de fallar se saltan un rato: sin cuota (429) 30 min, saturados o lentos 3 min.
  // Así no se pierde tiempo preguntando primero a un modelo que va a fallar otra vez.
  const cooldown = new Map();
  const rest = (model, status) => cooldown.set(model, Date.now() + (status === 429 ? 30 : 3) * 60000);
  // Gemini (REST generateContent). Devuelve texto, o el JSON ya parseado si hay schema.
  // usage (opcional): aquí se dejan el modelo que contestó y los tokens, para el registro de consumo
  async function gemini({ system, messages, schema, usage }) {
    const contents = messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: Array.isArray(m.content) ? m.content : [{ text: m.content }] }));
    const generationConfig = {};
    if (schema) {
      const { $schema, ...json } = z.toJSONSchema(schema);
      Object.assign(generationConfig, { responseMimeType: "application/json", responseJsonSchema: json });
    }
    const body = JSON.stringify({ ...(system && { systemInstruction: { parts: [{ text: system }] } }), contents, generationConfig });
    let data, lastErr, offline = 0, tried = 0;
    const live = models.filter((m) => !(cooldown.get(m) > Date.now()));
    for (const model of live.length ? live : models) {
      if (usage) usage.model = model;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST", body, signal: AbortSignal.timeout(45000),
          headers: { "content-type": "application/json", "x-goog-api-key": key },
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok) { data = d; break; }
        lastErr = Object.assign(new Error(`Gemini (${model}): ${d.error?.message || r.status}`), { status: r.status });
        if (![429, 500, 503, 504].includes(r.status)) throw lastErr;
      } catch (e) {
        if (e.status && ![429, 500, 503, 504].includes(e.status)) throw e;
        // sin red: no es culpa del modelo, no se le pone en espera
        if (isNetError(e)) { offline++; tried++; lastErr = e; continue; }
        lastErr = e.name === "TimeoutError" ? Object.assign(new Error(`Gemini (${model}) no respondió a tiempo.`), { status: 504 }) : e;
      }
      tried++;
      rest(model, lastErr.status);
      console.warn(lastErr.message, "→ siguiente modelo");
    }
    // errores con código para que la app explique qué pasa y qué sigue funcionando
    if (!data && offline === tried) throw Object.assign(new Error("Sin conexión a internet: esta parte necesita la IA."), { status: 503, code: "offline" });
    if (!data && lastErr.status === 429) throw Object.assign(new Error("Se agotó por ahora la cuota gratuita de Gemini; se recupera sola."), { status: 429, code: "quota" });
    if (!data) throw lastErr;
    const um = data.usageMetadata || {};
    if (usage) Object.assign(usage, { input: um.promptTokenCount || 0, output: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0) });
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!text) throw Object.assign(new Error(`Gemini no devolvió texto (${data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || "sin motivo"}).`), { status: 422 });
    return schema ? schema.parse(JSON.parse(text)) : text;
  }
  return gemini;
}

// ---------- proveedores gratis compatibles con la API de OpenAI (Groq, Cerebras, OpenRouter) ----------
// modelos preferidos por orden; al primer uso se cruzan con /models del servicio (los nombres cambian a menudo)
export const PROVIDERS = {
  groq: { label: "Groq", base: "https://api.groq.com/openai/v1", keyUrl: "https://console.groq.com/keys",
    prefer: ["openai/gpt-oss-120b", "moonshotai/kimi-k2-instruct-0905", "moonshotai/kimi-k2-instruct", "llama-3.3-70b-versatile", "qwen/qwen3-32b"] },
  cerebras: { label: "Cerebras", base: "https://api.cerebras.ai/v1", keyUrl: "https://cloud.cerebras.ai",
    prefer: ["gpt-oss-120b", "qwen-3-235b-a22b-instruct-2507", "zai-glm-4.6", "llama-3.3-70b", "qwen-3-32b"] },
  openrouter: { label: "OpenRouter", base: "https://openrouter.ai/api/v1", keyUrl: "https://openrouter.ai/settings/keys", free: true,
    prefer: ["openai/gpt-oss-120b:free", "deepseek/deepseek-chat-v3.1:free", "qwen/qwen3-coder:free", "meta-llama/llama-3.3-70b-instruct:free", "z-ai/glm-4.5-air:free"] },
};
const err = (msg, status, code) => Object.assign(new Error(msg), { status, code });
// el JSON a veces llega entre ``` o con texto alrededor
// para modelos sin salida estructurada: el JSON Schema va en el prompt y la respuesta se valida con zod
export const schemaPrompt = (schema) => { const { $schema, ...js } = z.toJSONSchema(schema); return `Answer ONLY with one JSON object (no markdown, no comments) that is valid against this JSON Schema:\n${JSON.stringify(js)}`; };
export const jsonIn = (t) => { const s = t.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""); try { return JSON.parse(s); } catch { const a = s.indexOf("{"), b = s.lastIndexOf("}"); return JSON.parse(s.slice(a, b + 1)); } };

export function createOpenAICompat(name, { key, models }) {
  const P = PROVIDERS[name], cooldown = new Map();
  const headers = { "content-type": "application/json", authorization: `Bearer ${key}`, ...(name === "openrouter" && { "x-title": "Dev Coach" }) };
  let list; // modelos disponibles de verdad, en orden de preferencia
  async function available() {
    if (models?.length) return models;
    if (!list) list = (async () => {
      const r = await fetch(`${P.base}/models`, { headers, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw err(`${P.label}: ${r.status === 401 ? "clave no válida" : `error ${r.status}`}`, r.status);
      const ids = ((await r.json()).data || []).map((m) => m.id);
      const pick = P.prefer.filter((m) => ids.includes(m));
      const extra = P.free ? ids.filter((m) => m.endsWith(":free") && /gpt-oss|deepseek|qwen|llama-3\.3|glm|kimi/.test(m) && !pick.includes(m)) : [];
      const out = [...pick, ...extra].slice(0, 4);
      if (!out.length) throw err(`${P.label}: no encuentro modelos que sirvan.`, 404);
      return out;
    })().catch((e) => { list = null; throw e; });
    return list;
  }
  async function call(model, msgs, schema, usage) {
    const r = await fetch(`${P.base}/chat/completions`, {
      method: "POST", headers, signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ model, messages: msgs, temperature: 0.4, max_tokens: 8000, ...(schema && { response_format: { type: "json_object" } }) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw err(`${P.label} (${model}): ${d.error?.message || r.status}`, r.status);
    if (usage) { usage.input = (usage.input || 0) + (d.usage?.prompt_tokens || 0); usage.output = (usage.output || 0) + (d.usage?.completion_tokens || 0); }
    const text = String(d.choices?.[0]?.message?.content || "").trim();
    if (!text) throw err(`${P.label} (${model}) no devolvió texto.`, 502);
    return text;
  }
  // { system, messages, schema } como createGemini; el schema va en el prompt y la respuesta se valida con zod
  return async function openai({ system, messages, schema, usage }) {
    if (messages.some((m) => Array.isArray(m.content))) throw err(`${P.label} no recibe audio.`, 415, "skip");
    let sys = system || "";
    if (schema) sys += `\n\n${schemaPrompt(schema)}`;
    const msgs = [...(sys ? [{ role: "system", content: sys.trim() }] : []), ...messages.map((m) => ({ role: m.role, content: m.content }))];
    let lastErr;
    const all = await available(), live = all.filter((m) => !(cooldown.get(m) > Date.now()));
    for (const model of live.length ? live : all) {
      if (usage) usage.model = model;
      try {
        const text = await call(model, msgs, schema, usage);
        if (!schema) return text;
        try { return schema.parse(jsonIn(text)); }
        catch (e) { // un reintento con el error, para que el modelo lo corrija
          const fixed = await call(model, [...msgs, { role: "assistant", content: text }, { role: "user", content: `That JSON is not valid against the schema: ${String(e.message).slice(0, 1500)}\nReturn the corrected JSON object only.` }], schema);
          return schema.parse(jsonIn(fixed));
        }
      } catch (e) {
        lastErr = e.name === "TimeoutError" ? err(`${P.label} (${model}) no respondió a tiempo.`, 504) : isNetError(e) ? err("Sin conexión a internet.", 503, "offline") : e;
        if (lastErr.code === "offline") throw lastErr;
        if ([401, 403].includes(lastErr.status)) throw lastErr; // la clave no vale: no sirve probar otro modelo
        cooldown.set(model, Date.now() + (lastErr.status === 429 ? 30 : 3) * 60000);
        console.warn(lastErr.message, "→ siguiente modelo");
      }
    }
    throw lastErr.status === 429 ? Object.assign(lastErr, { code: "quota" }) : lastErr;
  };
}

// Whisper de Groq (gratis): WAV en base64 → texto
export async function groqTranscribe(key, b64) {
  const bin = Uint8Array.from(atob(String(b64 || "")), (c) => c.charCodeAt(0));
  const form = new FormData();
  form.append("file", new Blob([bin], { type: "audio/wav" }), "audio.wav");
  form.append("model", "whisper-large-v3-turbo"); form.append("language", "en"); form.append("response_format", "json");
  form.append("prompt", "Technical job interview about React, Redux, JavaScript, useEffect, APIs.");
  const r = await fetch(`${PROVIDERS.groq.base}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(60000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw err(`Groq Whisper: ${d.error?.message || r.status}`, r.status);
  return String(d.text || "").trim();
}

// cadena de relevo: Gemini → Groq → Cerebras → OpenRouter (los que tengan clave). Misma firma que createGemini.
// Si uno está saturado, sin cuota, sin la clave bien o no sabe hacer la petición (audio), contesta el siguiente.
// args.meta, si viene, recibe qué proveedor contestó
export const CHAIN = ["gemini", "groq", "cerebras", "openrouter"];
export const LABELS = { claude: "Claude (tu suscripción)", geminicli: "Gemini (tu cuenta de Google)", gemini: "Gemini", groq: "Groq", cerebras: "Cerebras", openrouter: "OpenRouter" };
// first: proveedores que van delante (en el Mac, Claude por su CLI con la suscripción)
// meter(nombre, fn): envoltorio del registro de consumo (core/usage.mjs); sin él no se registra nada
export function createChain(keys, { geminiModels, first = [], meter = (_, fn) => fn } = {}) {
  const prov = [...first, ...CHAIN.filter((n) => keys[n]).map((n) => [n, n === "gemini" ? createGemini({ key: keys[n], models: geminiModels }) : createOpenAICompat(n, { key: keys[n] })])]
    .map(([n, fn]) => [n, meter(n, fn)]);
  return async function ai(args) {
    if (!prov.length) throw err("Pon al menos una clave de IA gratis en Ajustes → Proveedores de IA.", 400);
    const errors = [];
    for (const [name, fn] of prov) {
      try {
        const out = await fn(args);
        if (args.meta) args.meta.provider = LABELS[name];
        if (out && typeof out === "object") Object.defineProperty(out, "_provider", { value: LABELS[name], enumerable: true });
        return out;
      } catch (e) { errors.push(e); if (e.code !== "skip") console.warn(`${LABELS[name]} falló (${e.message}) → siguiente proveedor`); }
    }
    const real = errors.filter((e) => e.code !== "skip");
    if (real.length && real.every((e) => e.code === "offline")) throw err("Sin conexión a internet: esta parte necesita la IA.", 503, "offline");
    if (real.some((e) => e.code === "quota" || e.status === 429 || e.status === 503)) throw err(`Todos los proveedores de IA están saturados o sin cuota ahora (${real.map((e) => e.message.split(":")[0]).join(", ")}). Se recuperan solos; prueba en unos minutos o añade otro proveedor en Ajustes.`, 429, "quota");
    throw real.at(-1) || errors.at(-1);
  };
}
// prueba una clave con una petición mínima
export async function testProvider(name, key) {
  const fn = name === "gemini" ? createGemini({ key }) : createOpenAICompat(name, { key });
  const out = await fn({ messages: [{ role: "user", content: "Reply with the single word: ok" }] });
  if (!/ok/i.test(out)) throw err(`${LABELS[name]} respondió algo raro.`, 502);
}

// transcripción de un WAV en base64 con Gemini (respaldo en el Mac; la única en Android)
export const TRANSCRIBE_PROMPT = "Transcribe exactly what this English learner says in a technical job interview, keeping their grammar mistakes. Spell technical terms correctly (React, useEffect, Redux, JavaScript, API...). Output only the transcript, no quotes or comments. If there is no speech, output nothing.";
export const geminiTranscribe = (gemini, audio, prompt = TRANSCRIBE_PROMPT) =>
  gemini({ messages: [{ role: "user", content: [{ inlineData: { mimeType: "audio/wav", data: String(audio || "") } }, { text: prompt }] }] })
    .catch((e) => (/no devolvió texto/.test(e.message) ? "" : Promise.reject(e)));

// "A: hola B: qué tal" → una línea por turno
export const splitDialogue = (t) => (/^\s*A:/.test(t) ? t.replace(/\s+(?=[AB]:)/g, "\n").trim() : t);


// ---------- schemas ----------
const AreaId = z.string().describe("An area id from the list given");
// áreas del plan vigente (estándar o a medida): las manda la app como { id, label, desc }; si no, las estándar
const areaList = (defs) => (defs?.length ? defs : AREAS).map((a) => (typeof a === "string" ? AREAS.find((x) => x.id === a) || { id: a, label: a, desc: "" } : a)).map((a) => `- ${a.id}: ${a.label}${a.desc ? ` (${a.desc})` : ""}`).join("\n");
// ---------- CV: estructura, skills con evidencia y versión adaptada a una oferta ----------
const CvDoc = z.object({
  name: z.string(), headline: z.string().describe("Professional title line, e.g. 'Junior React Developer'"),
  contact: z.object({ email: z.string(), phone: z.string(), location: z.string(), links: z.array(z.object({ label: z.string(), url: z.string() })) }),
  summary: z.string().describe("2-4 sentence professional summary"),
  experience: z.array(z.object({ role: z.string(), company: z.string(), location: z.string(), start: z.string(), end: z.string(), bullets: z.array(z.string()) })),
  projects: z.array(z.object({ name: z.string(), url: z.string(), stack: z.array(z.string()), bullets: z.array(z.string()) })),
  education: z.array(z.object({ degree: z.string(), school: z.string(), start: z.string(), end: z.string(), details: z.string() })),
  skills: z.array(z.object({ group: z.string().describe("e.g. Frontend, State, Testing, Tools"), items: z.array(z.string()) })),
  languages: z.array(z.object({ name: z.string(), level: z.string() })),
  certifications: z.array(z.string()),
});
const CvProjects = z.object({
  projects: z.array(z.object({ name: z.string(), url: z.string().describe("empty if none"), stack: z.array(z.string()), desc: z.string().describe("what the person built and achieved, 1-3 sentences, same language as the source") })),
});
const CvSkills = z.object({
  skills: z.array(z.object({
    name: z.string(), group: z.string().describe("Frontend, State, Testing, Backend, Tools, Soft…"),
    level: z.enum(["strong", "working", "learning"]).describe("strong = used repeatedly in real projects or work; working = used at least once with evidence; learning = studied or practised only"),
    evidence_es: z.string().describe("Which project, job or result backs it, Spanish, short"),
  })),
  notes_es: z.array(z.string()).describe("1-4 notes in Spanish: skills the CV claimed without evidence, or proven skills missing from the CV"),
});
const CvTailored = z.object({
  lang: z.enum(["en", "es"]).describe("Language of the job ad; the CV is written in it"),
  cv: CvDoc,
  fit: z.number().describe("0-100 match between the candidate's real evidence and the ad"),
  keywords: z.array(z.string()).describe("Keywords from the ad that the CV now includes because the candidate really has them"),
  missing_es: z.array(z.string()).describe("What the ad asks for that the candidate lacks, Spanish, most important first"),
  changes_es: z.array(z.string()).describe("3-6 short notes in Spanish on what was adapted and why"),
});
const CV_RULES = (today) => `Today is ${today}. Write CVs the way strong tech CVs are written now: one column, plain text that ATS systems parse (no tables, icons or photos), one page for a junior (two at most with real experience), reverse-chronological, a headline matching the target role, a 2-4 line summary, bullets that start with a strong verb and state the result (with a number only when the source gives one), skills grouped and limited to what is backed by evidence, links to GitHub and portfolio, no personal data beyond name, email, phone, city and links (no age, photo, ID or marital status).
NEVER invent employers, roles, dates, degrees, numbers, projects or skills. You may reorder, merge, shorten, translate and reword what the candidate gave, and highlight what is relevant.`;
const CV_SECTIONS = ["headline", "summary", "links", "skills", "experience", "projects", "education", "languages", "certifications"];
// formato de texto de cada sección (el mismo del formulario de la app): así una propuesta del consultor se aplica tal cual
const CV_FORMAT = `Section text formats:
- headline: one line.
- summary: plain text.
- links: one per line "Label | URL".
- skills: one group per line "Group: item, item".
- experience: blocks separated by a blank line; first line "Role | Company | City | Start | End", then one "- bullet" per line.
- projects: blocks separated by a blank line; first line "Name | URL | stack, stack", then "- bullet" lines.
- education: blocks separated by a blank line; first line "Degree | School | Start | End", optional detail line.
- languages: one per line "Language | Level".
- certifications: one per line.`;
const CvReview = z.object({
  score: z.number().describe("0-100, how ready this CV is to get interviews for junior/remote developer roles today"),
  sections: z.array(z.object({ section: z.enum(CV_SECTIONS), status: z.enum(["good", "improve", "missing"]), why_es: z.string().describe("Spanish, one or two sentences, concrete") })),
  priorities_es: z.array(z.string()).describe("Top 3-5 changes, most impactful first, Spanish, imperative"),
  missing_es: z.array(z.string()).describe("Information the candidate must provide (achievements, numbers, links, dates), Spanish"),
});
const CoachTurn = z.object({
  message_es: z.string().describe("What the consultant says, Spanish, short: at most one question at a time"),
  patches: z.array(z.object({
    section: z.enum(CV_SECTIONS), text: z.string().describe("The whole new text of that section, in its format, in the CV's language"),
    why_es: z.string().describe("Why this is better, Spanish, one sentence"),
  })).describe("Proposed section rewrites; empty while you still need information"),
});
const Linkedin = z.object({
  lang: z.enum(["en", "es"]),
  headline: z.string().describe("Max 220 characters"),
  about: z.string().describe("Max 2600 characters, first-person, short paragraphs, ends with what you are looking for and how to contact"),
  experience: z.array(z.object({ title: z.string(), company: z.string(), dates: z.string(), description: z.string().describe("Max 2000 characters, short intro line + bullets with •") })),
  projects: z.array(z.object({ name: z.string(), url: z.string(), description: z.string() })),
  top_skills: z.array(z.string()).describe("Exactly 5, the ones recruiters search for this role"),
  skills: z.array(z.string()).describe("10-25 more, all backed by the CV or projects"),
  open_to_work: z.object({ titles: z.array(z.string()), locations: z.array(z.string()), workplace: z.array(z.string()), types: z.array(z.string()) }),
  custom_url: z.string().describe("Suggested linkedin.com/in/… slug"),
  featured_es: z.array(z.string()).describe("2-4 ideas for the Featured section, Spanish"),
  tips_es: z.array(z.string()).describe("3-5 quick wins for the profile (photo, banner, recommendations, activity), Spanish"),
  review: z.object({
    score: z.number().describe("0-100 for the CURRENT profile; 0 if none was given"),
    issues_es: z.array(z.string()).describe("What is wrong or weak in the current profile, Spanish; empty if none was given"),
    mismatches_es: z.array(z.string()).describe("Inconsistencies between the current profile and the CV (dates, titles, skills), Spanish; empty if none"),
  }),
});
const Market = z.object({
  requirements: z.array(z.object({
    name: z.string().describe("A concrete requirement (skill, tool, task or soft skill), short, in Spanish unless it is a technology name"),
    count: z.number().describe("In how many of the offers it appears"),
    have: z.enum(["yes", "partial", "no"]).describe("Whether the candidate can prove it with the CV, projects or skills"),
    evidence_es: z.string().describe("Where it is proved, or what is missing; Spanish, short"),
  })).describe("10-25 requirements, most repeated first"),
  functions_es: z.array(z.string()).describe("The 5-8 day-to-day functions these jobs repeat most, Spanish"),
  keywords: z.array(z.string()).describe("Keywords to have in the master CV, as recruiters write them"),
  advice_es: z.array(z.string()).describe("3-5 concrete changes so ONE master CV covers most of these offers, Spanish"),
});
const HR = (today) => `${CV_RULES(today)}
You are an experienced tech recruiter and career consultant (HR) who helps Spanish-speaking developers get junior and remote roles in 2026. Warm but direct, practical, specific. You talk to the candidate in Spanish (tú). The CV itself stays in its own language unless asked otherwise.
Recruiters discard CVs that read as AI-written. So:
- Proof, not claims: action verb + what + result or number ("Automaticé los informes mensuales y ahorré 10 h al mes"). Never "proactive, results-oriented, passionate, dynamic, excellent communication skills".
- Every line must be defensible in a 5-minute interview question. Never add a technology, number or responsibility the candidate has not confirmed; "conocimientos básicos de X" beats a fake "expert".
- Plain, human voice: the summary sounds like the candidate talking, with a point of view, not a template. Not over-polished.
- ATS-safe: one column, standard section titles, simple lists, no tables, icons, star bars or skill percentages.
- Education: school and end year (no start year needed). With little experience, develop projects and training more. Languages: the level actually spoken.`;
const cvJSON = (x) => JSON.stringify(x ?? null).slice(0, 14000);
const COACH = "You are a senior front-end engineer who mentors Spanish-speaking developers to get hired as Junior React Developers at international companies (remote, English-speaking teams). Technical content and code are in English, as at work; explanations for the learner are in Spanish.";

const Question = z.object({
  area: AreaId,
  kind: z.enum(["mc", "short"]).describe("mc = multiple choice; short = the learner writes a 1-3 sentence answer"),
  question: z.string().describe("In English, as an interviewer or a technical test would ask it"),
  question_es: z.string().describe("The same question translated to natural Spanish (code names and technical terms stay in English)"),
  code: z.string().describe("Optional code snippet the question refers to (e.g. 'what does this log?'), or empty string"),
  options: z.array(z.string()).describe("mc: exactly 4 options, one correct, distractors are common misconceptions. short: empty array"),
  answer_index: z.number().describe("mc: index of the correct option. short: -1"),
  model_answer: z.string().describe("A concise, correct answer in English (what a strong junior would say)"),
  explanation_es: z.string().describe("Why, in Spanish, 1-3 sentences, with the key concept"),
});
const Quiz = z.object({ questions: z.array(Question) });
const ShortGrade = z.object({ results: z.array(z.object({
  score: z.number().describe("0-100: technical correctness and completeness for a junior position"),
  correct: z.boolean().describe("true if the answer would satisfy an interviewer"),
  feedback_es: z.string().describe("1-2 sentences in Spanish: what was right, what was missing or wrong"),
})) });

// lo que hay disponible en el sandbox donde se ejecutan el código y los tests
const SANDBOX = `The code runs in a browser sandbox WITHOUT imports, bundler or network. Never write import/export/require statements.
Globals available: React and its hooks as bare names (useState, useEffect, useMemo, useCallback, useRef, useReducer, useContext, createContext, memo, forwardRef, Fragment, lazy, Suspense), ReactDOMClient;
Redux Toolkit: configureStore, createSlice, createAsyncThunk, createSelector, combineReducers, nanoid; react-redux: Provider, useSelector, useDispatch;
React Testing Library: render, screen, fireEvent, waitFor, within, act; userEvent (v14: const user = userEvent.setup(); await user.click(el); await user.type(el, "text")).
Test API (a Jest subset): test/it, describe, beforeEach, afterEach, expect(x) with .not, toBe, toEqual, toStrictEqual, toBeTruthy, toBeFalsy, toBeNull, toBeUndefined, toBeDefined, toBeGreaterThan(OrEqual), toBeLessThan(OrEqual), toBeCloseTo, toContain, toContainEqual, toHaveLength, toHaveProperty, toMatch, toMatchObject, toBeInstanceOf, toThrow, resolves/rejects, toHaveBeenCalled, toHaveBeenCalledTimes, toHaveBeenCalledWith; jest-dom: toBeInTheDocument, toHaveTextContent, toHaveValue, toBeDisabled, toBeEnabled, toBeChecked, toHaveAttribute, toHaveClass, toBeVisible; jest.fn() with mockReturnValue, mockImplementation, mockResolvedValue.
No fake timers, no fetch: if the task needs an API, the learner's code receives the fetching function as a parameter or prop and the tests pass a jest.fn().mockResolvedValue(...). Each test must finish in under 3 seconds. JSX is allowed.
The learner's code and the tests share one scope: tests call the functions/components the learner defines (by the exact names given in the starter).`;

const Exercise = z.object({
  title: z.string().describe("Short, in English"),
  area: AreaId,
  prompt_en: z.string().describe("The task in English, written like a ticket at work: what to build, the exact function/component names and signature, inputs/outputs and edge cases. Short paragraphs; code names in backticks"),
  prompt_es: z.string().describe("The same task in Spanish: what to build, the exact function/component names and signature, inputs/outputs and edge cases. Short paragraphs; code names in backticks"),
  starter: z.string().describe("Starter code: the function/component skeleton with the exact names the tests use, a TODO and no solution"),
  tests: z.string().describe("4-7 tests (test(...) calls) covering normal cases and edge cases, using only the sandbox API"),
  solution: z.string().describe("A clean, idiomatic reference solution (the complete starter code solved) that passes ALL the tests"),
  hints_es: z.array(z.string()).describe("2-3 progressive hints in Spanish, without giving the code away"),
});
const CodeReview = z.object({
  score: z.number().describe("0-100 code quality for a junior position: correctness, readability, idiomatic modern JS/React, edge cases, performance"),
  verdict: z.enum(["approve", "changes"]).describe("As in a pull request review"),
  summary_es: z.string().describe("2 sentences in Spanish"),
  good_es: z.array(z.string()).describe("1-3 things done well, Spanish"),
  issues: z.array(z.object({
    severity: z.enum(["blocker", "major", "minor", "nit"]),
    code: z.string().describe("The learner's code fragment it refers to, quoted exactly (short)"),
    comment_es: z.string().describe("The review comment in Spanish, explaining why"),
    suggestion: z.string().describe("Improved code for that fragment"),
  })).describe("Max 6, most important first; empty if the code is already great"),
  lesson_es: z.string().describe("One sentence in Spanish: the main lesson to remember, to save as a flashcard"),
});

const InterviewGrade = z.object({
  technical: z.number().describe("0-100 technical accuracy and depth for a Junior React Developer"),
  communication: z.number().describe("0-100: structure, clarity, concrete examples, conciseness (STAR for behavioral questions)"),
  english_cefr: z.enum(["A2", "B1", "B1+", "B2", "B2+", "C1"]),
  score: z.number().describe("0-100 overall: would this pass a real first technical interview? 70 = yes"),
  hire_signal: z.enum(["no", "leaning no", "leaning yes", "yes"]),
  summary_es: z.string().describe("2-3 sentences in Spanish"),
  areas: z.array(AreaId).describe("Areas the conversation covered"),
  questions: z.array(z.object({
    question: z.string().describe("Each interviewer question, short"),
    verdict_es: z.string().describe("How the learner answered it and what was missing, Spanish, 1-2 sentences"),
    model_answer: z.string().describe("A strong, natural spoken answer in English (3-5 sentences) a junior could give"),
  })),
  corrections: z.array(z.object({ original: z.string(), corrected: z.string(), explanation_es: z.string() })).describe("Max 6 important English mistakes from the learner's lines"),
  next_focus_es: z.string().describe("One concrete thing to practise next, Spanish"),
});

const Diagnosis = z.object({
  level: z.enum(["Trainee", "Junior-", "Junior", "Junior+"]).describe("Readiness for a Junior React Developer role: Trainee = far, Junior- = close with gaps, Junior = hireable, Junior+ = strong"),
  english_cefr: z.enum(["A2", "B1", "B1+", "B2", "B2+", "C1"]),
  start_week: z.number().describe("Week of the 8-week plan to start at: 1 if JavaScript fundamentals are weak; 3 if JS and async are solid; 4 if also HTML/CSS; 5 if React is solid; never above 6"),
  summary_es: z.string().describe("2-3 sentences in Spanish"),
  strengths_es: z.array(z.string()).describe("2-3, Spanish"),
  weaknesses_es: z.array(z.string()).describe("2-4 concrete gaps to fix, Spanish, most important first"),
});
const JobFit = z.object({
  title: z.string().describe("Job title"),
  areas: z.array(z.object({ id: AreaId, weight: z.number().describe("1 nice to have, 2 important, 3 must have"), why_es: z.string().describe("The requirement in the ad that maps to it, in Spanish, short") })).describe("Only the areas the ad asks for"),
  extras_es: z.array(z.string()).describe("Requirements that fall outside the areas (e.g. TypeScript, Next.js, years of experience), Spanish; empty if none"),
  english_es: z.string().describe("English level the job needs, Spanish, one sentence"),
});
const PlanWeek = z.object({
  theme: z.string().describe("Week theme, Spanish, short"),
  focus: z.array(AreaId).describe("1-3 area ids practised this week (theory and code come from these)"),
  topics: z.string().describe("Concrete topics of the week, comma-separated, Spanish with English technical terms"),
  interview: z.array(z.string()).describe("Exactly 3 interview questions in English on this week's topics"),
  milestone: z.object({ title: z.string().describe("Spanish"), tasks: z.array(z.string()).describe("Exactly 4 concrete, checkable tasks for the portfolio project, Spanish") }),
});
const CustomPlan = z.object({
  title: z.string().describe("Plan title in Spanish, e.g. 'Frontend React en fintech · 6 semanas'"),
  project: z.object({ name: z.string().describe("Portfolio project name"), pitch_es: z.string().describe("What it is and its stack, Spanish, one sentence") }),
  extraAreas: z.array(z.object({
    id: z.string().describe("Short lowercase id, letters only, e.g. 'typescript', 'nextjs'"),
    label: z.string(), desc: z.string().describe("Spanish: what it covers"),
    weight: z.number().describe("1 nice to have, 2 important, 3 must have"),
    kind: z.enum(["ts", "js", "react", "theory"]).describe("ts: coding exercises in TypeScript; js/react: JS or React exercises; theory: questions only (tools, frameworks that cannot run in a browser sandbox)"),
  })).describe("Skills the ad asks for that are not in the existing areas (TypeScript, Next.js, Vue, Tailwind...). Not years of experience or soft skills. Empty if none"),
  weeks: z.array(PlanWeek),
});
const ProjectReview = z.object({
  approve: z.boolean().describe("Would you approve this milestone as a senior reviewer?"),
  score: z.number().describe("0-100 for this milestone"),
  summary_es: z.string().describe("2-3 sentences in Spanish"),
  checklist: z.array(z.object({ task: z.string(), done: z.boolean(), note_es: z.string().describe("Evidence in the code, or what is missing, Spanish, short") })).describe("One item per milestone task, in the same order"),
  issues: z.array(z.object({
    file: z.string(),
    severity: z.enum(["blocker", "major", "minor", "nit"]),
    comment_es: z.string(),
    suggestion: z.string().describe("Code or concrete change; may be empty"),
  })).describe("Max 8 review comments, most important first"),
  next_es: z.array(z.string()).describe("1-3 next steps, Spanish"),
});

function interviewerSystem({ topics, level, mock }) {
  return `You are Alex, a senior frontend engineer and a friendly but rigorous interviewer at an international software company (this is a practice role-play the candidate set up: introduce yourself as Alex and stay in character), hiring a Junior React Developer for a remote, English-speaking team. The candidate is a Spanish speaker (English about ${level || "B1"}).
${mock ? "This is a full 30-minute mock interview: a short intro, then behavioral, JavaScript, React, Redux/state, testing/performance questions, one small live-reasoning question (no code editor: they explain the approach), and finally ask if they have questions for you." : `Focus on: ${topics}.`}
Ask ONE question at a time. Keep each turn to 1-3 short spoken sentences (it will be read aloud): no lists, no code blocks, no markdown.
If an answer is vague, wrong or too short, ask a natural follow-up ("Can you give me an example?", "What would happen if…?") before moving on. Do not give feedback or correct mistakes during the interview — that comes later.
If the candidate writes in Spanish, reply briefly in English and ask them to answer in English.`;
}

// handlers de /api/*: json() devuelve el objeto del schema; chatReply() el texto del entrevistador
export function makeAI({ json, chatReply }) {
  const lines = (history) => (history || []).slice(-60).map((m) => `${m.role === "user" ? "CANDIDATE" : "INTERVIEWER"}: ${String(m.content)}`).join("\n");
  return {
    // preguntas de teoría de las áreas pedidas (tipo test técnico o entrevista)
    async quiz(b) {
      const out = await json({ schema: Quiz, effort: "low", system: COACH, messages: [{ role: "user", content:
        `Write ${Math.min(24, Number(b.n) || 6)} theory questions for a Junior React Developer interview or technical test.
Areas (distribute the questions evenly${b.perArea ? `, exactly ${b.perArea} per area` : ""}; use exactly these ids in "area"):\n${areaList(b.areas)}
${b.topics ? `This week's topics: ${b.topics}.\n` : ""}Difficulty: ${b.level || "junior"}. Mix about 2/3 multiple choice and 1/3 short answer. Prefer practical questions: predict the output of a snippet, spot the bug, choose the right approach, explain a concept as in an interview.
${b.weak ? `The learner recently struggled with: ${String(b.weak).slice(0, 600)}. Include questions on that.\n` : ""}${b.avoid?.length ? `Do not repeat these questions: ${b.avoid.slice(-30).join(" | ").slice(0, 3000)}` : ""}` }] });
      out.questions.forEach((q) => { if (q.kind === "mc" && !(q.options?.length >= 2)) q.kind = "short"; });
      return out;
    },
    async theoryGrade(b) {
      const items = (b.items || []).slice(0, 24).map((x, i) => `#${i + 1} QUESTION: ${x.question}\n${x.code ? `CODE:\n${x.code}\n` : ""}REFERENCE ANSWER: ${x.model_answer}\nLEARNER ANSWER: ${String(x.answer || "(blank)").slice(0, 1500)}`).join("\n\n");
      return json({ schema: ShortGrade, effort: "low", system: `${COACH} Grade each answer fairly as an interviewer for a junior role: the idea matters more than the wording, and English mistakes do not lower the technical score. Return one result per item, in order.`, messages: [{ role: "user", content: items }] });
    },
    async exercise(b) {
      const kind = { react: "a small React component (with hooks) tested with React Testing Library", redux: "a Redux Toolkit slice and/or selectors (optionally a component connected with react-redux), tested", js: "a pure JavaScript function (or a small class/module object)", ts: "TypeScript code (typed function or React component with typed props, interfaces/generics/union types); the starter, tests and solution are TypeScript; types are stripped before running, not type-checked, so tests check behaviour", theory: "a pure JavaScript function" }[b.kind] || "a pure JavaScript function";
      return json({ schema: Exercise, effort: "medium", system: `${COACH}\n\n${SANDBOX}`, messages: [{ role: "user", content:
        `Create one coding exercise: ${kind}.
Area (use this id in "area"): ${areaList([b.areaDef || b.area])}
${b.topics ? `This week's topics: ${b.topics}.\n` : ""}Difficulty: ${b.level || "junior"} — the kind of task given in a take-home test or live coding for a Junior React Developer, solvable in 15-25 minutes. Realistic context (requests, users, products, a monthly dashboard...), not abstract puzzles.
${b.avoid?.length ? `Do not repeat these: ${b.avoid.slice(-15).join(" | ")}.\n` : ""}${b.retry ? `A previous attempt was rejected because ${b.retry}. Make sure the solution passes every test, using only the sandbox API.\n` : ""}` }] });
    },
    async codeReview(b) {
      return json({ schema: CodeReview, effort: "medium", system: `${COACH} You review the learner's solution like a pull request at work: kind, specific and honest. The tests already pass; judge quality, not just correctness.`, messages: [{ role: "user", content:
        `TASK:\n${String(b.prompt || "").slice(0, 3000)}\n\nTESTS:\n${String(b.tests || "").slice(0, 4000)}\n\nLEARNER CODE:\n${String(b.code || "").slice(0, 8000)}` }] });
    },
    async chat(b) {
      const history = (b.history || []).slice(-40).map((m) => ({ role: m.role, content: String(m.content) }));
      if (history[0]?.role !== "user") history.unshift({ role: "user", content: "(Start the interview: greet the candidate, introduce yourself in one sentence and ask the first question.)" });
      const meta = {};
      return { reply: await chatReply({ system: interviewerSystem(b), messages: history, meta }), _provider: meta.provider };
    },
    async interviewGrade(b) {
      return json({ schema: InterviewGrade, effort: "medium", system: `${COACH} Areas (use these ids in "areas"):\n${areaList(b.areas)}\nYou assess a practice interview. The CANDIDATE lines come from speech recognition: ignore punctuation and treat obvious mis-transcriptions of technical words charitably. Be honest: a junior interview is passed with correct fundamentals, clear examples and understandable English.`, messages: [{ role: "user", content: `Interview focus: ${b.topics || "full mock interview"}\n\n${lines(b.history)}` }] });
    },
    async diagnose(b) {
      const areas = (b.areas || []).map((a) => `${a.label}: ${a.pct}% (${a.ok}/${a.of})`).join("\n");
      return json({ schema: Diagnosis, effort: "medium", system: COACH, messages: [{ role: "user", content:
        `Placement test for the 8-week Junior React Developer plan.\nTheory results by area:\n${areas}\n\nCoding exercise: ${b.code ? `${b.code.passed}/${b.code.total} tests passed${b.code.gaveUp ? " (gave up)" : ""}.\nTask: ${String(b.code.prompt || "").slice(0, 1200)}\nCode:\n${String(b.code.code || "").slice(0, 4000)}` : "not done"}\n\nSpoken interview answer in English to "${b.spoken?.question || ""}":\n${String(b.spoken?.text || "(no answer)").slice(0, 3000)}` }] });
    },
    // diagnóstico del CV como lo haría un reclutador
    async cvReview(b) {
      return json({ schema: CvReview, effort: "low", system: HR(b.today), messages: [{ role: "user", content:
        `Review this CV as a recruiter screening for junior/remote frontend developer roles. Be honest and concrete: rate every section (missing if absent), list the changes that would get more interviews first, and what information you need from the candidate.
CV:\n${cvJSON(b.cv)}
PROJECTS:\n${cvJSON(b.projects)}
SKILLS WITH EVIDENCE:\n${cvJSON(b.skills)}
${b.market ? `WHAT THEIR TARGET OFFERS REPEAT MOST (the master CV should cover it where true):\n${cvJSON(b.market)}` : ""}` }] });
    },
    // un turno de la conversación con el consultor: pregunta lo que falta y propone secciones reescritas
    async cvCoach(b) {
      const hist = (b.history || []).slice(-30).map((m) => `${m.role === "user" ? "CANDIDATE" : "CONSULTANT"}: ${String(m.content).slice(0, 1500)}`).join("\n");
      return json({ schema: CoachTurn, effort: "medium", system: `${HR(b.today)}
Work through the review priorities one at a time. Ask ONE focused question when you need facts (an achievement, a number, a link, what they built). When you have enough, propose the rewrite of that section in "patches" (the whole section, in its format) and ask if they want to apply it, then move to the next priority. Never put facts in a patch that the candidate did not give; if a number is unknown, write the bullet without it. Keep messages short (2-5 sentences).
${CV_FORMAT}`, messages: [{ role: "user", content:
        `CURRENT CV:\n${cvJSON(b.cv)}
REVIEW:\n${cvJSON(b.review)}
PROJECTS:\n${cvJSON(b.projects)}
SKILLS WITH EVIDENCE:\n${cvJSON(b.skills)}
${b.market ? `WHAT THEIR TARGET OFFERS REPEAT MOST (aim the master CV at it, only where true):\n${cvJSON(b.market)}\n` : ""}CONVERSATION SO FAR:\n${hist || "(none: greet briefly, say what you will work on first based on the review, and ask your first question)"}` }] });
    },
    // perfil de LinkedIn listo para pegar (y revisión del actual si se da)
    async cvLinkedin(b) {
      const out = await json({ schema: Linkedin, effort: "medium", system: HR(b.today), messages: [{ role: "user", content:
        `Write the candidate's LinkedIn profile in ${b.lang === "es" ? "Spanish" : "English"} to be found by recruiters for ${b.target || "Junior Frontend / React Developer"} roles. Use the keywords recruiters search for, first person, no buzzwords, every claim backed by the CV, projects or skills.
${b.current ? "Also review their CURRENT profile (score, issues, mismatches with the CV) and keep what is good in it." : "No current profile was given: review.score 0 and empty lists."}
CV:\n${cvJSON(b.cv)}
PROJECTS:\n${cvJSON(b.projects)}
SKILLS WITH EVIDENCE:\n${cvJSON(b.skills)}
${b.current ? `CURRENT LINKEDIN PROFILE:\n${String(b.current).slice(0, 12000)}` : ""}` }] });
      out.headline = out.headline.slice(0, 220); out.about = out.about.slice(0, 2600);
      out.experience.forEach((e) => (e.description = e.description.slice(0, 2000)));
      out.top_skills = out.top_skills.slice(0, 5);
      return out;
    },
    // lo que piden TODAS las ofertas a la vez: un CV maestro que cubra lo más repetido
    async cvMarket(b) {
      const offers = (b.offers || []).slice(0, 25).map((o, i) => `--- OFFER ${i + 1}: ${o.title}\n${String(o.text).slice(0, 4000)}`).join("\n");
      return json({ schema: Market, effort: "medium", system: HR(b.today), messages: [{ role: "user", content:
        `These are the ${(b.offers || []).length} job offers the candidate wants to apply to. Find what they repeat most (requirements and day-to-day functions), count in how many offers each appears, and check each against what the candidate can prove. Then say how ONE master CV should cover most of them.
${offers}
CV:\n${cvJSON(b.cv)}
PROJECTS:\n${cvJSON(b.projects)}
SKILLS WITH EVIDENCE:\n${cvJSON(b.skills)}` }] });
    },
    // CV: texto del currículum (o de la hoja de proyectos) → estructura
    async cvParse(b) {
      const text = String(b.text || "").slice(0, 30000);
      if (b.kind === "projects") return json({ schema: CvProjects, effort: "low", system: CV_RULES(b.today), messages: [{ role: "user", content:
        `Extract every project from this document exactly as described (keep its language). Do not add projects or technologies that are not in it.\n\nDOCUMENT:\n${text}` }] });
      return json({ schema: CvDoc, effort: "low", system: CV_RULES(b.today), messages: [{ role: "user", content:
        `Turn this CV into the structure, keeping its language and every fact as written (use empty strings or lists when something is missing). Group skills sensibly.\n\nCV:\n${text}` }] });
    },
    // skills con su evidencia: CV + proyectos + resultados en la app
    async cvSkills(b) {
      return json({ schema: CvSkills, effort: "low", system: `${CV_RULES(b.today)}\nYou assess a developer's skills honestly from evidence.`, messages: [{ role: "user", content:
        `Build the skill list for this developer. Every skill needs evidence from the CV, a project or the practice results; a skill with no evidence anywhere is left out and mentioned in notes_es. Order by group, strongest first.
CV:\n${cvJSON(b.cv)}
PROJECTS (source: app = portfolio project built during the course, github = public repo, sheet = project sheet, manual = added by hand):\n${cvJSON(b.projects)}
PRACTICE RESULTS IN THE COURSE (0-100 per area, from theory tests, coding exercises with real tests, interviews):\n${cvJSON(b.practice)}` }] });
    },
    // CV adaptado a una oferta, en el idioma de la oferta y sin inventar nada
    async cvTailor(b) {
      const out = await json({ schema: CvTailored, effort: "medium", system: CV_RULES(b.today), messages: [{ role: "user", content:
        `Adapt this candidate's CV to the job ad below. Write the whole CV in the language of the ad. Put first what the ad values most: headline for this role, summary aimed at this job, skills ordered by relevance to the ad (only skills from SKILLS or the CV), the most relevant projects and bullets first (drop weak or unrelated ones to keep one page), and use the ad's own keywords wherever the candidate really has that skill. Keep contact data, employers, dates and education exactly as given (translate only labels).
CV:\n${cvJSON(b.cv)}
SKILLS WITH EVIDENCE:\n${cvJSON(b.skills)}
PROJECTS:\n${cvJSON(b.projects)}
JOB AD:\n${String(b.offer || "").slice(0, 12000)}` }] });
      // red de seguridad: ni empresas ni estudios que no estén en el CV original
      const has = (hay, x) => !x || hay.some((h) => h && (h.toLowerCase().includes(x.toLowerCase()) || x.toLowerCase().includes(h.toLowerCase())));
      const companies = (b.cv?.experience || []).map((e) => e.company), schools = (b.cv?.education || []).map((e) => e.school);
      out.cv.experience = out.cv.experience.filter((e) => has(companies, e.company));
      out.cv.education = out.cv.education.filter((e) => has(schools, e.school));
      out.fit = Math.max(0, Math.min(100, Math.round(out.fit)));
      return out;
    },
    async job(b) {
      return json({ schema: JobFit, effort: "low", system: COACH, messages: [{ role: "user", content: `Map this job ad to the areas (use exactly these ids). Anything the ad asks for that does not fit an area goes to extras_es.\nAreas:\n${areaList(b.areas)}\n\nJOB AD:\n${String(b.text || "").slice(0, 8000)}` }] });
    },
    // plan a medida de la oferta: semanas según lo que pide y lo que le falta al alumno. Se valida y se reintenta una vez
    async plan(b) {
      const n = Math.max(1, Math.min(12, Math.round(Number(b.weeks) || 8)));
      const W = b.job?.weights || {};
      const ready = (b.readiness || []).map((a) => `- ${a.id}: ${a.pct == null ? "no data" : `${a.pct}/100`}`).join("\n");
      const std = STANDARD.weeks.map((w, i) => `${i + 1}. ${w.theme} [${w.focus.join(", ")}] — ${w.milestone.title}`).join("\n");
      // menos de 4 semanas no da para aprender todo: sprint para llegar a la entrevista con las bases que pide la oferta
      const short = n < 4 ? `
This is a SHORT SPRINT (${n} week${n > 1 ? "s" : ""}): there is no time to learn everything, so prepare the learner to pass the interview for this job.
- Prioritise the software development fundamentals this job asks for most (weight 3) where the learner is weakest; skip or merely mention the rest.
- Each week may focus several areas (3-5). Every must-have area appears in some week.
- The last days of the last week are mock interviews in English: explaining their own projects, the most asked questions for this stack, and how to talk honestly about what they are still learning.
- The portfolio project is SMALL and finishable in the time: one feature-complete mini app (or polishing an existing project) that shows the must-haves, deployed by the end.
- Say in each week's topics what to study first if time runs out.` : `
- More weeks and earlier for what the job weighs most and the learner knows least; areas already at 75+ only get a light review inside other weeks.
- Every area with weight 3 must be the focus of at least one week. Order from fundamentals to advanced; the last week is mock interviews and polishing the portfolio.`;
      const ask = `Design a ${n}-week study plan (exactly ${n} weeks) so this learner gets hired for this job. About 75 minutes a day: theory, a coding exercise, an English interview, flashcard review and the portfolio project.
Rules:${short}
- If the ad asks for a skill not covered by the areas (e.g. TypeScript, Next.js, Vue), add it in extraAreas and use its id in focus.
- One portfolio project for the whole plan, close to the company's domain if the ad suggests one, built milestone by milestone (week 1 sets it up, the last week deploys it).
- focus only uses ids from the areas list or from your extraAreas.

JOB: ${b.job?.title || "Junior React Developer"}
Weights by area (3 must have … 0 not asked): ${Object.entries(W).map(([k, v]) => `${k}:${v}`).join(", ") || "use the default weights"}
Other requirements in the ad: ${(b.job?.extras || []).join("; ") || "none"}
${b.job?.text ? `AD TEXT:\n${String(b.job.text).slice(0, 5000)}\n` : ""}
Areas:
${areaList()}

Learner's readiness by area (0-100):
${ready || "no results yet"}
Placement: ${b.placement ? `${b.placement.level}, English ${b.placement.english_cefr}` : "not taken"}

Reference: the standard 8-week plan (adapt, do not copy blindly):
${std}`;
      const check = (p) => {
        const ids = new Set([...AREAS.map((a) => a.id), ...p.extraAreas.map((a) => a.id)]), errs = [];
        if (p.weeks.length !== n) errs.push(`it must have exactly ${n} weeks, it has ${p.weeks.length}`);
        p.weeks.forEach((w, i) => {
          const bad = w.focus.filter((id) => !ids.has(id));
          if (bad.length) errs.push(`week ${i + 1} uses unknown area ids: ${bad.join(", ")}`);
          if (!w.focus.length) errs.push(`week ${i + 1} has no focus`);
          if (w.milestone.tasks.length < 3) errs.push(`week ${i + 1} milestone needs 4 tasks`);
        });
        const must = [...AREAS.filter((a) => (W[a.id] ?? a.weight) >= 3 && a.id !== "english"), ...p.extraAreas.filter((a) => a.weight >= 3)].map((a) => a.id);
        const missing = must.filter((id) => !p.weeks.some((w) => w.focus.includes(id)));
        if (missing.length) errs.push(`these must-have areas are never in focus: ${missing.join(", ")}`);
        return errs;
      };
      const messages = [{ role: "user", content: ask }];
      let p = await json({ schema: CustomPlan, effort: "medium", system: COACH, messages });
      let errs = check(p);
      if (errs.length) {
        p = await json({ schema: CustomPlan, effort: "medium", system: COACH, messages: [...messages, { role: "assistant", content: JSON.stringify(p) }, { role: "user", content: `Fix these problems and return the whole plan again: ${errs.join("; ")}` }] });
        errs = check(p);
        if (errs.length) throw Object.assign(new Error(`El plan generado no cuadra (${errs.join("; ")}). Prueba «Regenerar».`), { status: 502 });
      }
      // ids de áreas nuevas limpios (se usan como claves), aplicados también a las semanas
      const extra = new Set(p.extraAreas.map((a) => a.id)), norm = (id) => (extra.has(id) ? `x${id.toLowerCase().replace(/[^a-z0-9]/g, "")}` : id);
      p.extraAreas = p.extraAreas.map((a) => ({ ...a, id: norm(a.id), weight: Math.max(1, Math.min(3, Math.round(a.weight))) }));
      p.weeks = p.weeks.map((w) => ({ ...w, focus: w.focus.map(norm), interview: w.interview.slice(0, 3), milestone: { ...w.milestone, tasks: w.milestone.tasks.slice(0, 4) } }));
      return p;
    },
    async projectReview(b) {
      const files = (b.files || []).map((f) => `--- ${f.path}\n${f.content}`).join("\n\n").slice(0, 90000);
      return json({ schema: ProjectReview, effort: "medium", system: `${COACH} You review a portfolio project milestone like a pull request. Base every checklist item only on evidence in the files shown; if a file you would need is not included, say so in note_es.`, messages: [{ role: "user", content:
        `Project: "${b.project?.name || "Monthly requests platform"}" (${b.project?.pitch || "React + Redux Toolkit + tests"}), built by a learner to show in job applications.\nMilestone: ${b.milestone?.title}\nTasks:\n${(b.milestone?.tasks || []).map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\nREPOSITORY TREE (partial):\n${String(b.tree || "").slice(0, 6000)}\n\nFILES:\n${files}` }] });
    },
  };
}
