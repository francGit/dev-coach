# Dev Coach — 8 semanas hacia Junior React Developer

Coach con test inicial, plan diario adaptativo y prácticas para cumplir los requisitos de una oferta de Junior React Developer:
JavaScript ES2015+, asincronía y APIs, HTML5/CSS3, React, Flux/Redux, testing, rendimiento, terminal y Git, otros frameworks e inglés técnico.

```bash
npm install
npm run app     # app de escritorio (Electron); la clave va en ~/Library/Application Support/Dev Coach/.env
npm run pack    # Dev Coach.app en dist/
npm run apk     # dist/DevCoach.apk (Android; la clave se pone en Ajustes)
```

- **Test inicial**: 2 preguntas por requisito, un ejercicio de React con tests y una pregunta de entrevista en inglés → nivel y semana de inicio.
- **Teoría**: preguntas tipo test técnico/entrevista de las áreas de la semana; los fallos pasan a Repaso.
- **Código**: ejercicios generados por Gemini que solo se aceptan si su solución pasa sus tests. Tu código corre en un iframe aislado
  (sin red ni acceso a la app, con corte de bucles infinitos) con React, Redux Toolkit y Testing Library. Al pasar, code review de la IA.
- **Entrevista**: entrevista técnica por voz en inglés (Whisper y Kokoro en el Mac), con nota técnica, de comunicación y de inglés y respuestas modelo.
- **Proyecto**: «Monthly requests platform» con un hito por semana; la IA revisa tu repo público de GitHub como un pull request.
- **Progreso**: preparación por requisito, veredicto «listo para postular» y resumen semanal. «Analizar una oferta» adapta los pesos a otra oferta.
