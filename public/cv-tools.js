// CV: leer (PDF, DOCX, TXT) y escribir (PDF, DOCX) en el navegador, igual en el Mac y en Android.
// Las librerías (copiadas en public/cv/ por `npm run build`) se cargan solo al usarlas.
const lib = (f) => new URL(`./cv/${f}`, import.meta.url).href;
const script = (f) => new Promise((ok, ko) => {
  const src = lib(f);
  if (document.querySelector(`script[src="${src}"]`)) return ok();
  document.head.append(Object.assign(document.createElement("script"), { src, onload: ok, onerror: () => ko(new Error(`No pude cargar ${f}.`)) }));
});

// ---------- leer ----------
export async function readFileText(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    const pdfjs = await import(lib("pdf.min.mjs"));
    pdfjs.GlobalWorkerOptions.workerSrc = lib("pdf.worker.min.mjs");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const { items } = await (await doc.getPage(i)).getTextContent();
      pages.push(items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join(""));
    }
    const text = pages.join("\n\n").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
    if (text.replace(/\s/g, "").length < 80) throw new Error("Este PDF no tiene texto (parece escaneado). Sube el DOCX o pega el texto.");
    return text;
  }
  if (name.endsWith(".docx")) {
    await script("mammoth.browser.min.js");
    return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.trim();
  }
  if (name.endsWith(".doc")) throw new Error("El formato .doc antiguo no se puede leer: guárdalo como .docx o PDF.");
  return (await file.text()).trim();
}

// ---------- escribir ----------
const T = {
  en: { summary: "Summary", skills: "Skills", experience: "Experience", projects: "Projects", education: "Education", languages: "Languages", certifications: "Certifications" },
  es: { summary: "Perfil", skills: "Habilidades", experience: "Experiencia", projects: "Proyectos", education: "Formación", languages: "Idiomas", certifications: "Certificaciones" },
};
const dates = (a, b) => [a, b].filter(Boolean).join(" – ");
const contact = (cv) => [cv.contact?.email, cv.contact?.phone, cv.contact?.location, ...(cv.contact?.links || []).map((l) => l.url)].filter(Boolean).join("  ·  ");
const filled = (list) => (list || []).filter(Boolean);

// recorre el CV en el orden de una plantilla de una columna (la que leen bien los ATS)
function walk(cv, lang, w) {
  const t = T[lang] || T.en;
  w.title(cv.name, cv.headline, contact(cv));
  if (cv.summary) { w.h(t.summary); w.p(cv.summary); }
  if (cv.skills?.length) { w.h(t.skills); cv.skills.forEach((g) => g.items?.length && w.kv(g.group, g.items.join(", "))); }
  if (cv.experience?.length) {
    w.h(t.experience);
    cv.experience.forEach((e) => { w.item([e.role, e.company, e.location].filter(Boolean).join(" · "), dates(e.start, e.end)); w.ul(filled(e.bullets)); });
  }
  if (cv.projects?.length) {
    w.h(t.projects);
    cv.projects.forEach((p) => { w.item([p.name, filled(p.stack).join(", ")].filter(Boolean).join(" · "), p.url); w.ul(filled(p.bullets)); });
  }
  if (cv.education?.length) {
    w.h(t.education);
    cv.education.forEach((e) => { w.item([e.degree, e.school].filter(Boolean).join(" · "), dates(e.start, e.end)); if (e.details) w.p(e.details); });
  }
  if (cv.languages?.length) { w.h(t.languages); w.p(cv.languages.map((l) => [l.name, l.level].filter(Boolean).join(" — ")).join("  ·  ")); }
  if (filled(cv.certifications).length) { w.h(t.certifications); w.ul(filled(cv.certifications)); }
}

export async function cvPdf(cv, lang) {
  await script("pdfmake.min.js"); await script("vfs_fonts.js");
  const c = [];
  walk(cv, lang, {
    title: (name, headline, line) => c.push({ text: name, style: "name" }, headline ? { text: headline, style: "headline" } : "", { text: line, style: "contact" }),
    h: (x) => c.push({ text: x.toUpperCase(), style: "h" }, { canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.6, lineColor: "#9a9a9a" }], margin: [0, 0, 0, 4] }),
    p: (x) => c.push({ text: x, margin: [0, 0, 0, 3] }),
    kv: (k, v) => c.push({ text: [{ text: `${k}: `, bold: true }, v], margin: [0, 0, 0, 2] }),
    item: (left, right) => c.push({ columns: [{ text: left, bold: true }, { text: right || "", width: "auto", style: "muted" }], columnGap: 10, margin: [0, 5, 0, 2] }),
    ul: (xs) => xs.length && c.push({ ul: xs, margin: [8, 0, 0, 2] }),
  });
  const doc = {
    content: c, pageSize: "A4", pageMargins: [40, 36, 40, 36], info: { title: `${cv.name} — CV` },
    defaultStyle: { fontSize: 10, lineHeight: 1.18 },
    styles: { name: { fontSize: 20, bold: true }, headline: { fontSize: 12, margin: [0, 2, 0, 2] }, contact: { fontSize: 9, color: "#444444", margin: [0, 0, 0, 4] },
      h: { fontSize: 10.5, bold: true, characterSpacing: 0.6, margin: [0, 10, 0, 2] }, muted: { fontSize: 9, color: "#555555" } },
  };
  return window.pdfMake.createPdf(doc).getBlob();
}

export async function cvDocx(cv, lang) {
  await script("docx.iife.js");
  const { Document, Packer, Paragraph, TextRun, TabStopType, BorderStyle } = window.docx;
  const kids = [], RIGHT = 10200; // A4 menos márgenes, en twips
  walk(cv, lang, {
    title: (name, headline, line) => {
      kids.push(new Paragraph({ children: [new TextRun({ text: name, bold: true, size: 40 })] }));
      if (headline) kids.push(new Paragraph({ children: [new TextRun({ text: headline, size: 24 })] }));
      kids.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: line, size: 18, color: "444444" })] }));
    },
    h: (x) => kids.push(new Paragraph({ spacing: { before: 200, after: 60 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "9A9A9A", space: 1 } },
      children: [new TextRun({ text: x.toUpperCase(), bold: true, size: 21 })] })),
    p: (x) => kids.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun(x)] })),
    kv: (k, v) => kids.push(new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun(v)] })),
    item: (left, right) => kids.push(new Paragraph({ spacing: { before: 100, after: 40 }, tabStops: [{ type: TabStopType.RIGHT, position: RIGHT }],
      children: [new TextRun({ text: left, bold: true }), ...(right ? [new TextRun({ text: `\t${right}`, size: 18, color: "555555" })] : [])] })),
    ul: (xs) => xs.forEach((x) => kids.push(new Paragraph({ text: x, bullet: { level: 0 }, spacing: { after: 20 } }))),
  });
  const doc = new Document({
    title: `${cv.name} — CV`,
    styles: { default: { document: { run: { font: "Calibri", size: 21 } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 720, bottom: 720, left: 850, right: 850 } } }, children: kids }],
  });
  return Packer.toBlob(doc);
}

// guardar: en el Mac, descarga normal (pregunta dónde); en Android, a Documentos/DevCoach
export async function saveBlob(blob, filename) {
  if (window.MOBILE?.saveFile) {
    const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.readAsDataURL(blob); });
    return window.MOBILE.saveFile(filename, data);
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return null;
}
