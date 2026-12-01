# Dev Coach — Requisitos

## Resumen
Dev Coach es una app personal (Mac, y Android como apoyo) que prepara a un desarrollador hispanohablante para **pasar entrevistas técnicas de Junior React Developer en 1-2 semanas**. Combina simulacros de entrevista, ejercicios tipo prueba técnica, teoría con repaso espaciado, un proyecto de portafolio y la preparación para cada oferta (CV, LinkedIn, ofertas de Workana Radar). Todo en español, salvo el código.

## Planteamiento del problema
### El problema
Necesitas saber en cada momento qué practicar para pasar entrevistas técnicas de Junior React en 1-2 semanas, porque hoy la app reparte la práctica en muchas secciones, te hace esperar a la IA y dispersa la preparación para cada oferta.

### Usuario principal
- Una sola persona, el dueño de la app: hispanohablante que busca su primer empleo como junior React (remoto o local).
- Estudia en el Mac, en una sesión diaria de unos 75 minutos. El móvil sirve para repasar o hacer la entrevista fuera de casa.
- Lo que quiere conseguir: superar las pruebas técnicas y las entrevistas de las ofertas que le interesan.
- Lo que le frustra hoy:
  - no saber qué hacer ahora (hay 9 secciones);
  - las esperas de la IA, que cortan el ritmo;
  - Empleo tiene muchas pestañas y pasos.

### Situaciones clave
1. **Sesión diaria:** abres el Mac y la sesión de hoy ya está preparada. Practicas y sabes cuándo has terminado.
2. **Entrevista a la vista:** te llaman para una entrevista dentro de 3 días. Quieres un simulacro y un repaso centrados en esa oferta.
3. **Fallo:** fallas una pregunta o un ejercicio, y vuelve en el repaso hasta que lo dominas.
4. **Oferta nueva:** aparece una oferta en Workana Radar. Quieres ver si encajas, qué te falta y tener el CV adaptado en un solo paso.

### Preguntas de oportunidad («¿Cómo podríamos…?»)
1. ¿Cómo podríamos hacer que el siguiente paso sea obvio nada más abrir la app?
2. ¿Cómo podríamos tener la práctica lista sin esperas?
3. ¿Cómo podríamos orientar cada sesión hacia una entrevista concreta?
4. ¿Cómo podríamos convertir Empleo en un recorrido en vez de un conjunto de pestañas?

## Problema
- Hay muchas secciones al mismo nivel (Plan, Teoría, Código, Entrevista, Proyecto, Repaso, Test, Empleo y Ajustes) y no queda claro cuál es el siguiente paso.
- Generar preguntas, ejercicios y evaluaciones con la IA tarda y corta el ritmo de la sesión.
- La preparación para una oferta concreta está repartida entre Empleo (5 pestañas), Plan y Test.

## Objetivos y métricas de éxito
- **Éxito:** pasar entrevistas técnicas reales.
- **Señales que se pueden medir:**
  - nota de los simulacros (≥ 70 = «pasaría»);
  - tests superados en los ejercicios;
  - aciertos en teoría por área;
  - preparación por oferta.
- **Plazo:** listo en 1-2 semanas (modo sprint).

## Usuarios
### Usuario principal
Tú, la única persona que usa la app (ver «Usuario principal» arriba).
### Usuarios secundarios
Ninguno.
### Roles y permisos
Uno solo. Los perfiles con PIN que ya existen se mantienen, pero no se diseña nada para varias personas.
### Contexto de uso
- Mac en casa, con teclado y micrófono, durante unos 75 minutos al día.
- Android en ratos sueltos (repaso, entrevista).

## Tareas principales (por orden de importancia)
1. Hacer simulacros de entrevista por voz, con evaluación y respuestas modelo.
2. Resolver ejercicios de código tipo prueba técnica, con tests y revisión.
3. Hacer teoría y repaso espaciado de lo que se pregunta en las entrevistas.
4. Preparar el empleo y el portafolio: CV, LinkedIn, ofertas y proyecto.

## Alcance
### Imprescindible
- Simulacro de entrevista.
- Ejercicios de código.
- Teoría y repaso.
- Empleo y proyecto.
- Un siguiente paso obvio al abrir la app.
- Sesión del día lista sin esperar.
- Plan por oferta, incluidos sprints de 1 a 3 semanas.
- Conexión con B2 Coach: B2 Coach lee automáticamente, en el Mac, el plan activo de Dev Coach (semana, temas y oferta). Su plan B2 usa esos temas para practicar el inglés de entrevista técnica (vocabulario, listening, speaking). En Android, la conexión va por la copia en la nube.
### Deseable
- Preparación para una oferta concreta en el día de una entrevista.
- Empleo como un recorrido guiado.
### No entra (en esta versión)
- Uso por varias personas.
- Funciones sociales.
- Gamificación más allá de la racha.
- Cuentas en la nube propias.

## Contenido y datos
- Progreso, resultados, tarjetas, CV, ofertas y planes: guardados en el equipo, con la copia en la nube que ya existe.
- El CV se envía a la IA que esté configurada, pero no sale de tu cuenta ni se sube al repositorio.
- El token de Workana Radar se guarda solo en el dispositivo.

## Plataforma e integraciones
- **Electron en Mac** (principal) y **Capacitor en Android**.
- **IA:** cuentas de Claude y Gemini y proveedores gratuitos, con relevo entre ellos.
- **Integraciones:** GitHub, Workana Radar y B2 Coach (lee el plan activo de Dev Coach; Dev Coach no depende de B2 Coach).

## Limitaciones
- Plazo de 1-2 semanas.
- Coste cero: IA gratuita o la de tus cuentas.
- Tecnología actual: JavaScript sin framework, con el sistema visual que ya tiene la app.

## Marca y tono
- **Personalidad:** entrenador directo, exigente y honesto, claro y sin relleno.
- **Nunca debe sentirse:** como un curso genérico o una herramienta lenta, ni infantil o cargada de premios.
- **Referencias:** las que ya tiene la app (fondo crema y negro con acento lima, tarjetas redondeadas).
- **Competidores:** plataformas de cursos y simuladores de entrevistas.

## Ciclo de vida
- **Primera vez:** el test inicial es opcional; con prisa se va directo a practicar.
- **Día a día:** abrir la app, hacer la sesión del día y ver cuánto te falta para la entrevista.
- **Recordatorio diario:** el que ya existe en el Mac.

## Casos límite y estados
- **Sin internet o con la IA caída:** el repaso, los ejercicios y las preguntas que ya estaban generados siguen funcionando; lo nuevo espera. Un mensaje claro lo explica.
- **Esperas:** solo al evaluar tus respuestas; lo del día ya está preparado.
- **Estados vacíos:** sin ofertas, sin CV, sin resultados todavía.

## Supuestos (aprobados)
1. No hay uso por varias personas, ni funciones sociales, ni premios o insignias.
2. Los datos se guardan en el equipo y en la copia en la nube actual; el CV no sale de tu cuenta.
3. El test inicial es opcional.
4. Todo está en español salvo el código, y la app cumple WCAG AA y se puede usar con el teclado.

## Preguntas abiertas
- Ninguna.

## Registro de decisiones
| Decisión | Opciones consideradas | Elegida | Por qué |
|---|---|---|---|
| Usuarios | Solo yo / Unas pocas personas / Producto público | Solo yo | Es como la usas hoy |
| Alcance de la validación | Revisar y mejorar / Solo requisitos y UX / Rediseño desde cero | Revisar y mejorar | Se mantiene lo que funciona |
| Éxito | Empleo / Pasar entrevistas / Constancia | Pasar entrevistas | Objetivo de esta etapa |
| Plazo | Ya / 1-2 meses / 3 o más | Ya (1-2 semanas) | Modo sprint |
| Prioridad | Simulacros / Código / Teoría / Proyecto | Simulacros | Es lo que se evalúa |
| Tono | Entrenador directo / Compañero / Sobrio | Entrenador directo | Va con el plazo corto |
| Espera de la IA | Casi nada / 10-15 s / Da igual | Casi nada | Las esperas cortan el ritmo |
| Sin conexión | Seguir con lo guardado / Avisar / Da igual | Seguir con lo guardado | Así se puede practicar siempre |
| Idioma de la app | Español / Español con entrevista en inglés / Ajuste | Todo en español (salvo el código) | Decisión anterior |
| Inglés | Dentro de Dev Coach / En B2 Coach conectado | En B2 Coach: B2 general + inglés de entrevista según los temas de Dev Coach | Cada app hace lo suyo, y el inglés sigue al plan técnico |
| Conexión | Automática en el Mac / Botón de importar / En los dos sentidos | Automática en el Mac (Android por la nube) | Sin pasos manuales |
