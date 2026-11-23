// Lógica de IA de Dev Coach, común a la app de escritorio (server.mjs) y a la de Android (mobile/api.js):
// llamadas a Gemini, schemas y prompts. Solo usa fetch y zod, nada de Node.
import { z } from "zod";
import { AREAS } from "../public/plan.js";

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
  async function gemini({ system, messages, schema }) {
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
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!text) throw Object.assign(new Error(`Gemini no devolvió texto (${data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || "sin motivo"}).`), { status: 422 });
    return schema ? schema.parse(JSON.parse(text)) : text;
  }
  return gemini;
}

// transcripción de un WAV en base64 con Gemini (respaldo en el Mac; la única en Android)
export const TRANSCRIBE_PROMPT = "Transcribe exactly what this English learner says in a technical job interview, keeping their grammar mistakes. Spell technical terms correctly (React, useEffect, Redux, JavaScript, API...). Output only the transcript, no quotes or comments. If there is no speech, output nothing.";
export const geminiTranscribe = (gemini, audio, prompt = TRANSCRIBE_PROMPT) =>
  gemini({ messages: [{ role: "user", content: [{ inlineData: { mimeType: "audio/wav", data: String(audio || "") } }, { text: prompt }] }] })
    .catch((e) => (/no devolvió texto/.test(e.message) ? "" : Promise.reject(e)));

// "A: hola B: qué tal" → una línea por turno
export const splitDialogue = (t) => (/^\s*A:/.test(t) ? t.replace(/\s+(?=[AB]:)/g, "\n").trim() : t);


// ---------- schemas ----------
const AreaId = z.enum(AREAS.map((a) => a.id));
const areaList = (ids) => AREAS.filter((a) => !ids?.length || ids.includes(a.id)).map((a) => `- ${a.id}: ${a.label} (${a.desc})`).join("\n");
const COACH = "You are a senior front-end engineer who mentors Spanish-speaking developers to get hired as Junior React Developers at international companies (remote, English-speaking teams). Technical content and code are in English, as at work; explanations for the learner are in Spanish.";

const Question = z.object({
  area: AreaId,
  kind: z.enum(["mc", "short"]).describe("mc = multiple choice; short = the learner writes a 1-3 sentence answer"),
  question: z.string().describe("In English, as an interviewer or a technical test would ask it"),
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
  prompt_es: z.string().describe("The task in Spanish: what to build, the exact function/component names and signature, inputs/outputs and edge cases. Short paragraphs; code names in backticks"),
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
  return `You are a friendly but rigorous interviewer at an international software company, hiring a Junior React Developer for a remote, English-speaking team. The candidate is a Spanish speaker (English about ${level || "B1"}).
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
Areas (distribute the questions evenly${b.perArea ? `, exactly ${b.perArea} per area` : ""}):\n${areaList(b.areas)}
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
      const kind = { react: "a small React component (with hooks) tested with React Testing Library", redux: "a Redux Toolkit slice and/or selectors (optionally a component connected with react-redux), tested", js: "a pure JavaScript function (or a small class/module object)", theory: "a pure JavaScript function" }[b.kind] || "a pure JavaScript function";
      return json({ schema: Exercise, effort: "medium", system: `${COACH}\n\n${SANDBOX}`, messages: [{ role: "user", content:
        `Create one coding exercise: ${kind}.
Area: ${areaList([b.area])}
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
      return { reply: await chatReply({ system: interviewerSystem(b), messages: history }) };
    },
    async interviewGrade(b) {
      return json({ schema: InterviewGrade, effort: "medium", system: `${COACH} You assess a practice interview. The CANDIDATE lines come from speech recognition: ignore punctuation and treat obvious mis-transcriptions of technical words charitably. Be honest: a junior interview is passed with correct fundamentals, clear examples and understandable English.`, messages: [{ role: "user", content: `Interview focus: ${b.topics || "full mock interview"}\n\n${lines(b.history)}` }] });
    },
    async diagnose(b) {
      const areas = (b.areas || []).map((a) => `${a.label}: ${a.pct}% (${a.ok}/${a.of})`).join("\n");
      return json({ schema: Diagnosis, effort: "medium", system: COACH, messages: [{ role: "user", content:
        `Placement test for the 8-week Junior React Developer plan.\nTheory results by area:\n${areas}\n\nCoding exercise: ${b.code ? `${b.code.passed}/${b.code.total} tests passed${b.code.gaveUp ? " (gave up)" : ""}.\nTask: ${String(b.code.prompt || "").slice(0, 1200)}\nCode:\n${String(b.code.code || "").slice(0, 4000)}` : "not done"}\n\nSpoken interview answer in English to "${b.spoken?.question || ""}":\n${String(b.spoken?.text || "(no answer)").slice(0, 3000)}` }] });
    },
    async job(b) {
      return json({ schema: JobFit, effort: "low", system: COACH, messages: [{ role: "user", content: `Map this job ad to the areas.\nAreas:\n${areaList()}\n\nJOB AD:\n${String(b.text || "").slice(0, 8000)}` }] });
    },
    async projectReview(b) {
      const files = (b.files || []).map((f) => `--- ${f.path}\n${f.content}`).join("\n\n").slice(0, 90000);
      return json({ schema: ProjectReview, effort: "medium", system: `${COACH} You review a portfolio project milestone like a pull request. Base every checklist item only on evidence in the files shown; if a file you would need is not included, say so in note_es.`, messages: [{ role: "user", content:
        `Project: "Monthly requests platform" (React + Redux Toolkit + tests), built by a learner to show in job applications.\nMilestone: ${b.milestone?.title}\nTasks:\n${(b.milestone?.tasks || []).map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\nREPOSITORY TREE (partial):\n${String(b.tree || "").slice(0, 6000)}\n\nFILES:\n${files}` }] });
    },
  };
}
