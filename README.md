# Dev Coach — de 4 a 12 semanas hacia Junior React Developer

Coach con test inicial, plan diario adaptativo y prácticas para cumplir los requisitos de una oferta de Junior React Developer:
JavaScript ES2015+, asincronía y APIs, HTML5/CSS3, React, Flux/Redux, testing, rendimiento, terminal y Git, otros frameworks e inglés técnico.

```bash
npm install
npm run app     # app de escritorio (Electron); IA en Ajustes → Proveedores de IA
npm run pack    # Dev Coach.app en dist/
npm run apk     # dist/DevCoach.apk (Android; las claves se ponen en Ajustes)
```

**IA, en cadena** (si uno está saturado o sin cupo, contesta el siguiente):
1. **Con tu cuenta, como lpm** (solo Mac): Claude (suscripción Pro/Max, con Claude Code) o Gemini (cuenta de Google, con Antigravity CLI: Google ya no deja usar Gemini CLI con cuentas personales); eliges cuál va primero en Ajustes y
   «Iniciar sesión» abre Terminal con el login oficial. Claude: si Claude Code está instalado y con sesión iniciada, Dev Coach lo usa en modo no interactivo
   (`claude -p`, sin herramientas, sin `ANTHROPIC_API_KEY`), así que gasta el cupo de tu plan Pro/Max y no cobra por API.
2. **Claves gratis**: Gemini, Groq, Cerebras y OpenRouter (API compatible con OpenAI). En el teléfono se guardan en el propio teléfono.
3. Claude por API, solo si no hay nada de lo anterior.


- **Test inicial**: 2 preguntas por requisito, un ejercicio de React con tests y una pregunta de entrevista en inglés → nivel y semana de inicio.
- **Teoría**: preguntas tipo test técnico/entrevista de las áreas de la semana; los fallos pasan a Repaso.
- **Código**: ejercicios generados por la IA que solo se aceptan si su solución pasa sus tests. Tu código corre en un iframe aislado
  (sin red ni acceso a la app, con corte de bucles infinitos) con React, Redux Toolkit, Testing Library y TypeScript (sin comprobar tipos). Al pasar, code review de la IA.
- **Entrevista**: entrevista técnica por voz en inglés (Whisper y Kokoro en el Mac), con nota técnica, de comunicación y de inglés y respuestas modelo.
- **Proyecto**: «Monthly requests platform» (o el del plan a medida) con un hito por semana; la IA revisa tu repo público de GitHub como un pull request.
- **Progreso**: preparación por requisito, veredicto «listo para postular» y resumen semanal. «Analizar una oferta» adapta los pesos a otra oferta.

- **Plan a medida**: en «Test y oferta», la IA rehace las semanas (de 4 a 12) para la oferta analizada y lo que te falta; añade áreas nuevas
  si la oferta las pide (TypeScript, Next.js…). Se revisa y edita antes de usarlo, y se puede volver al plan estándar.
