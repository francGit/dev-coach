// Resumen semanal y preparación por requisito. Lo usan la app (Progreso) y Electron (aviso del domingo),
// por eso no toca el DOM. Todos los resultados viven en S.results: { date, week, kind, area, score, ... }
// kind: test (diagnóstico) | theory | code | interview | project
import { AREAS, DAILY } from "./plan.js";

const DAY = 864e5;
const SKILLS = [
  { label: "Teoría", kind: "theory", main: true },
  { label: "Código", kind: "code", main: true },
  { label: "Entrevista", kind: "interview", main: true },
  { label: "Proyecto", kind: "project" },
];
const avg = (v) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null);

// puntos de un área: sus resultados directos y la nota técnica de las entrevistas que la tocaron
export function areaPoints(S, id) {
  return (S.results || []).flatMap((e) => (e.area === id ? [{ date: e.date, kind: e.kind, score: e.score }]
    : e.kind === "interview" && e.areas?.includes(id) ? [{ date: e.date, kind: e.kind, score: e.technical }] : []));
}
// preparación 0-100: media de los 8 resultados más recientes del área (pesa más lo último)
export function readiness(S, id) {
  const pts = areaPoints(S, id).slice(-8);
  if (!pts.length) return null;
  let sum = 0, w = 0;
  pts.forEach((p, i) => { const k = 1 + i / pts.length; sum += p.score * k; w += k; });
  return { pct: Math.round(sum / w), n: areaPoints(S, id).length };
}
// pesos del puesto: los de la oferta analizada, o los de la oferta de referencia
export const weights = (S) => Object.fromEntries(AREAS.map((a) => [a.id, S.job?.weights?.[a.id] ?? a.weight]));
// «listo para postular»: todo lo importante (peso ≥ 2) en 70+, con 2+ resultados, y entrevistas y proyecto aprobados
export function verdict(S) {
  const W = weights(S), need = AREAS.filter((a) => W[a.id] >= 2);
  const rows = need.map((a) => ({ ...a, r: readiness(S, a.id) }));
  const gaps = rows.filter((a) => !a.r || a.r.pct < 70 || a.r.n < 2);
  const iv = avg((S.results || []).filter((e) => e.kind === "interview").slice(-2).map((e) => e.score));
  const proj = (S.results || []).filter((e) => e.kind === "project").at(-1)?.score ?? null;
  const ready = !gaps.length && iv >= 70 && proj >= 70;
  return { ready, gaps, interview: iv, project: proj, done: rows.length - gaps.length, of: rows.length };
}

// días como la app: fechas ISO (UTC) desde S.start
export function weekSummary(S, now = new Date()) {
  const end = Date.parse(now.toISOString().slice(0, 10)) + DAY; // mañana, exclusivo
  const inRange = (e, from, to) => { const t = Date.parse(e.date); return t >= from && t < to; };
  const log = S.results || [];
  const skills = SKILLS.map((k) => {
    const mine = log.filter((e) => e.kind === k.kind);
    const cur = mine.filter((e) => inRange(e, end - 7 * DAY, end)).map((e) => e.score);
    const prev = mine.filter((e) => inRange(e, end - 14 * DAY, end - 7 * DAY)).map((e) => e.score);
    return { label: k.label, main: k.main, n: cur.length, cur: avg(cur), prev: avg(prev) };
  }).filter((k) => k.main || k.n || k.prev != null);
  const start = Date.parse(S.start);
  let full = 0, practiced = 0, days = 0;
  for (let t = end - 7 * DAY; t < end; t += DAY) {
    const i = Math.floor((t - start) / DAY);
    if (i < 0) continue;
    days++;
    const d = S.days?.[`d${i}`] || {};
    if (DAILY.every((x) => d[x.id])) full++;
    if (Object.keys(d).length) practiced++;
  }
  // enfoque: el área importante con menos preparación (o sin datos)
  const W = weights(S);
  const weakest = AREAS.filter((a) => W[a.id] >= 2).map((a) => ({ ...a, r: readiness(S, a.id) }))
    .sort((a, b) => (a.r?.pct ?? -1) - (b.r?.pct ?? -1))[0];
  const focus = weakest ? { label: weakest.label, why: weakest.r ? `es tu área importante más floja (${weakest.r.pct})` : "aún no tiene resultados" } : null;
  return { days, full, practiced, skills, focus };
}

const delta = (k) => (k.cur == null || k.prev == null ? "" : k.cur === k.prev ? " (=)" : ` (${k.cur > k.prev ? "+" : "−"}${Math.abs(k.cur - k.prev)})`);
// una línea para la notificación
export function summaryText(sum) {
  const sk = sum.skills.filter((k) => k.cur != null).map((k) => `${k.label} ${k.cur}${delta(k)}`).join(" · ");
  return `${sum.full} de ${sum.days || 7} días completos${sk ? ` · ${sk}` : ""}${sum.focus ? `. Enfoque: ${sum.focus.label}.` : ""}`;
}
export { delta as summaryDelta };
