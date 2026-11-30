// Workana Radar: lee tus empleos guardados (GET <sitio>/api/jobs con tu token) para traerlos como ofertas.
// `get(url, headers)` → { status, data }: fetch en el Mac, CapacitorHttp en Android (el sitio no permite CORS)
const CLOSED = ["rechazada", "descartada"];
export async function radarJobs({ url, token }, get) {
  let origin;
  try { origin = new URL(url).origin; } catch { throw new Error("La dirección de Workana Radar no es válida."); }
  if (!/^https:/.test(origin)) throw new Error("La dirección de Workana Radar tiene que empezar por https://.");
  if (!token) throw new Error("Falta tu token de Workana Radar.");
  const { status, data } = await get(`${origin}/api/jobs`, { authorization: `Bearer ${token}` });
  if (status === 401 || status === 403) throw new Error("Workana Radar no acepta ese token.");
  if (status !== 200 || !Array.isArray(data)) throw new Error(`Workana Radar respondió ${status}.`);
  return data.filter((j) => j.title && !CLOSED.includes(j.status)).map((j) => ({
    id: String(j.id), title: [j.title, j.company].filter(Boolean).join(" — ").slice(0, 120), link: j.url || "",
    status: j.status || "", text: [j.title, j.company, j.location, j.modality, j.salary, j.description].filter(Boolean).join("\n").slice(0, 12000),
  }));
}
