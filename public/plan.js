// Contenido de Dev Coach: requisitos del puesto (áreas), plan de 8 semanas y tareas del día.
// Lo usan la app, el resumen semanal y Electron (recordatorio), así que no toca el DOM.

// áreas que piden las ofertas de Junior React Developer. weight: cuánto pesa en la oferta de referencia
// (1 deseable, 2 importante, 3 imprescindible). kind: tipo de ejercicio de código que le corresponde
const STD_AREAS = [
  { id: "js", label: "JavaScript ES2015+", desc: "let/const, arrow functions, destructuring, spread, clases, módulos, coerción, this, hoisting y closures", weight: 3, kind: "js" },
  { id: "dsa", label: "Estructuras de datos y lógica", desc: "arrays, objetos, Map/Set, recursión, complejidad, tipos de variables y sus particularidades", weight: 2, kind: "js" },
  { id: "async", label: "Asincronía y APIs", desc: "promesas, async/await, event loop, fetch, REST, JSON, manejo de errores y estados de carga", weight: 3, kind: "js" },
  { id: "html", label: "HTML5 y accesibilidad", desc: "semántica, formularios, ARIA, foco y teclado", weight: 2, kind: "react" },
  { id: "css", label: "CSS3", desc: "box model, flexbox, grid, responsive, especificidad, variables CSS", weight: 2, kind: "theory" },
  { id: "react", label: "React", desc: "componentes, props, estado, hooks (useState, useEffect, useMemo, useRef), formularios, listas y keys, composición", weight: 3, kind: "react" },
  { id: "redux", label: "Flux, Redux y Relay", desc: "flujo unidireccional, store, acciones, reducers inmutables, Redux Toolkit (createSlice, thunks, selectores), react-redux; qué resuelve Relay", weight: 3, kind: "redux" },
  { id: "testing", label: "Testing y code review", desc: "Jest, React Testing Library, qué y cómo testear, buenas prácticas de revisión de código", weight: 2, kind: "react" },
  { id: "perf", label: "Rendimiento en el cliente", desc: "re-renders, memo/useMemo/useCallback, lazy y code splitting, listas grandes (virtualización, paginación), debounce, Web Vitals", weight: 2, kind: "react" },
  { id: "cli", label: "Línea de comandos y Git", desc: "terminal, npm/npx, scripts, Vite, git (branch, rebase, merge, PR), variables de entorno", weight: 2, kind: "theory" },
  { id: "frameworks", label: "Otros frameworks", desc: "Angular (componentes, servicios, DI, RxJS), Backbone (models, views, events) y Marionette; comparación con React", weight: 1, kind: "theory" },
  { id: "english", label: "Comunicación técnica", desc: "explicar decisiones técnicas, tu proyecto y tu experiencia en una entrevista, standups y code reviews", weight: 3, kind: "talk" },
];

// 8 semanas. focus: áreas de la semana (la teoría y el código salen de ahí); interview: temas de la entrevista;
// milestone: hito del proyecto de portafolio
const STD_WEEKS = [
  { theme: "JavaScript moderno y sus particularidades", focus: ["js", "dsa"], topics: "destructuring, spread/rest, closures, this, coerción y ==/===, hoisting, métodos de array (map, filter, reduce)",
    interview: ["Háblame de ti y de tu experiencia con JavaScript", "Explica los closures con un ejemplo real", "¿Qué diferencia hay entre == y ===?"],
    milestone: { title: "Arranque del proyecto", tasks: ["Repo público en GitHub con README (qué es, cómo arrancarlo)", "Proyecto Vite + React creado y funcionando", "ESLint y Prettier configurados", "Primer componente: lista de solicitudes con datos de ejemplo"] } },
  { theme: "Asincronía, APIs y estructuras de datos", focus: ["async", "dsa"], topics: "promesas, async/await, event loop (micro y macrotareas), fetch con estados de carga y error, Map/Set, recursión, complejidad",
    interview: ["¿Cómo funciona el event loop?", "¿Cómo manejas los errores al llamar a una API?", "Cuéntame paso a paso cómo depurarías una página lenta"],
    milestone: { title: "Datos de una API", tasks: ["Cargar solicitudes desde una API (json-server o mock) con fetch", "Estados de carga, error y lista vacía", "Separar la capa de API (api/requests.js)", "Filtro por mes y por estado"] } },
  { theme: "HTML5, CSS3 y accesibilidad", focus: ["html", "css"], topics: "HTML semántico, formularios accesibles, ARIA, flexbox, grid, responsive, especificidad, variables CSS",
    interview: ["¿Cómo haces accesible un formulario?", "Flexbox o grid: ¿cuándo usas cada uno?", "¿Cómo planteas un layout responsive?"],
    milestone: { title: "Interfaz accesible y responsive", tasks: ["Formulario «Nueva solicitud» con labels, validación y errores junto al campo", "Layout responsive con grid/flexbox (móvil y escritorio)", "Navegable solo con teclado y con foco visible", "Lighthouse accesibilidad ≥ 90"] } },
  { theme: "React a fondo", focus: ["react", "js"], topics: "componentes y props, estado y estado derivado, useEffect y su limpieza, useRef, formularios controlados, listas y keys, levantar el estado, custom hooks",
    interview: ["Explica el ciclo de vida de un componente con hooks", "¿Cuándo se vuelve a renderizar un componente?", "Componentes controlados frente a no controlados"],
    milestone: { title: "React bien estructurado", tasks: ["Componentes pequeños y reutilizables (RequestCard, RequestForm, Filters)", "Un custom hook (useRequests o useFilters)", "React Router con dos páginas (lista y detalle)", "Sin warnings en consola (keys, efectos)"] } },
  { theme: "Flux, Redux y Redux Toolkit", focus: ["redux", "react"], topics: "patrón Flux, store, acciones, reducers puros e inmutables, Redux Toolkit (configureStore, createSlice, createAsyncThunk, createSelector), react-redux; qué es Relay y cuándo se usa",
    interview: ["¿Qué problema resuelve Redux?", "Explica la arquitectura Flux", "Redux o Context: ¿cómo eliges?"],
    milestone: { title: "Estado global con Redux Toolkit", tasks: ["Store con un slice de solicitudes", "createAsyncThunk para cargar y crear solicitudes", "Selectores con createSelector (totales por mes)", "Redux DevTools mostrando las acciones"] } },
  { theme: "Testing, code review y rendimiento", focus: ["testing", "perf"], topics: "Jest, React Testing Library (queries por rol, user events, async), mocks, qué testear; re-renders, React.memo, useMemo, useCallback, lazy, Suspense",
    interview: ["¿Cómo decides qué testear?", "Cuéntame un comentario de code review que hayas dado o recibido", "¿Cómo encontrarías y quitarías re-renders innecesarios?"],
    milestone: { title: "Tests y rendimiento", tasks: ["Vitest + React Testing Library configurados", "Tests del formulario y del slice de Redux (≥ 8 tests)", "Ruta de detalle cargada con React.lazy", "Medir y quitar un re-render innecesario (React DevTools Profiler)"] } },
  { theme: "Terminal, Git, otros frameworks y listas grandes", focus: ["cli", "frameworks", "perf"], topics: "comandos de terminal, npm scripts, git (branch, rebase, merge, conflictos, PR), Angular y Backbone/Marionette frente a React, paginación y virtualización de listas grandes, debounce",
    interview: ["Describe tu flujo de trabajo con Git en equipo", "¿En qué se diferencia Angular de React?", "¿Cómo renderizarías 10.000 filas de forma eficiente?"],
    milestone: { title: "Escala y flujo profesional", tasks: ["Lista con 10.000 solicitudes generadas, virtualizada o paginada", "Búsqueda con debounce", "Trabajo en ramas con PRs (al menos 3 PRs con descripción)", "GitHub Actions: lint y tests en cada push"] } },
  { theme: "Simulacros de entrevista y portafolio", focus: ["english", "react", "redux"], topics: "repaso de lo más preguntado: hooks, Redux, rendimiento, testing, JS asíncrono; explicar tu proyecto",
    interview: ["Explícame tu proyecto de portafolio", "¿Cuál es el bug más difícil que has resuelto?", "¿Por qué deberíamos contratarte como junior React developer?"],
    milestone: { title: "Listo para enseñar", tasks: ["Desplegado (Vercel o Netlify) con enlace en el README", "README con capturas, decisiones técnicas y cómo testear", "Código limpio: sin código muerto ni console.log", "Saber explicarlo en 2 minutos"] } },
];

// tareas del día (unos 75 min). El orden es el óptimo: activar la teoría, aplicarla en código,
// explicarla en voz alta, fijar con repaso y avanzar el proyecto
export const DAILY = [
  { id: "theory", label: "Teoría", min: 15 },
  { id: "code", label: "Ejercicio de código", min: 30 },
  { id: "interview", label: "Entrevista", min: 15 },
  { id: "review", label: "Repaso", min: 5 },
  { id: "project", label: "Proyecto", min: 10 },
];

// Plan vigente: el estándar o el plan a medida de la oferta (S.plan = { title, weeks, extraAreas, project, created }).
// Son exportaciones vivas: usePlan(S) las cambia y todos los módulos que las importan ven el plan nuevo.
export const STANDARD = { areas: STD_AREAS, weeks: STD_WEEKS };
export let AREAS, AREA, WEEKS, DAYS;
export function usePlan(S) {
  const p = S?.plan?.weeks?.length ? S.plan : null;
  AREAS = p ? [...STD_AREAS, ...(p.extraAreas || []).filter((a) => !STD_AREAS.some((x) => x.id === a.id))] : STD_AREAS;
  AREA = Object.fromEntries(AREAS.map((a) => [a.id, a]));
  WEEKS = p ? p.weeks : STD_WEEKS;
  DAYS = WEEKS.length * 7;
}
usePlan(null);
