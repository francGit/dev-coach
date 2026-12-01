# Dev Coach — UX brief

Viene de `requirements.md`. El problema: necesitas saber en cada momento qué practicar para pasar entrevistas técnicas de Junior React en 1-2 semanas. Hoy la app reparte la práctica en muchas secciones, te hace esperar a la IA y dispersa la preparación para cada oferta.

## Conceptos explorados
| Concepto | Idea | Modelo mental | Gana en | Pierde en | Resultado |
|---|---|---|---|---|---|
| A · Sesión guiada | Un botón «Empezar la sesión de hoy»; la app te lleva paso a paso | «Abro y hago lo que me dice» | Saber qué hacer, cero esperas | Libertad para saltar de una cosa a otra; puede sentirse rígido | Base del híbrido |
| B · Cuenta atrás a la entrevista | Todo gira alrededor de la oferta y la fecha | «Tengo una entrevista el jueves» | Foco en la entrevista, Empleo como página por oferta | Medio vacía si no hay oferta | Base del híbrido |
| C · Mapa de huecos | Panel de áreas; tú eliges qué entrenar | «Veo mis puntos flojos y elijo» | Libertad, poco que construir | Tú decides cada día (frustración número 1); los simulacros no quedan en el centro | Descartado |

**Elegido: híbrido A+B.**
- La pantalla principal es la sesión guiada del día, apuntada a la oferta activa, con la cuenta atrás si hay fecha de entrevista.
- Cada oferta tiene su página.
- Lo demás queda en Practicar.

## Recorrido
| Etapa | Qué quieres | Qué haces | Qué te frena hoy | Oportunidad |
|---|---|---|---|---|
| Primer día | Empezar ya | Cargar el CV y una oferta (el test es opcional) | Demasiadas secciones | Arranque en 3 pasos: oferta, fecha y primera sesión |
| Sesión diaria | Practicar sin pensar | Abrir y pulsar «Empezar» | Esperas de la IA | Sesión preparada antes de abrir |
| Entrevista a la vista | Llegar preparado | Poner la fecha de la entrevista en la oferta | La preparación está dispersa | Cuenta atrás y simulacro de esa oferta |
| Después de fallar | No repetir el fallo | Repaso automático | — | Lo fallado vuelve al día siguiente |
| Oferta nueva | Saber si encajas | Traerla de Radar, ver el encaje y adaptar el CV | 5 pestañas en Empleo | Página de la oferta con todo junto |

## Flujos
### Sesión del día
1. Abres la app y ves «Hoy» con la sesión ya preparada.
2. Pulsas «Empezar».
3. Haces los pasos en orden: teoría (5′), ejercicio (25′), simulacro (15′), repaso (5′) y proyecto (10′).
4. Puedes «saltar» cualquier paso o «seguir mañana».
5. Al terminar, ves el resumen y lo que toca mañana.

**Si algo falla:**
- **Sin IA:** los pasos ya preparados funcionan; los que no se marcan como «pendiente, sin conexión».
- **Si la generación falla:** se usa la sesión de reserva.
### Preparar una entrevista
1. En la página de la oferta, eliges la fecha de la entrevista.
2. «Hoy» muestra la cuenta atrás y los requisitos más flojos.
3. Cada sesión se centra en esos requisitos.
4. Haces un simulacro diario de esa oferta.
5. La víspera, «Repaso final»: las preguntas más probables y tus respuestas modelo.
### Oferta nueva
1. La traes de Radar o la pegas.
2. Se abre su página: encaje, lo que te falta, CV adaptado, plan y simulacro.
3. Pulsas «Hacerla activa».

**Si algo falla:** si el análisis falla, la oferta se guarda y puedes reintentarlo.
### Mi CV
Igual que ahora: diagnóstico, consultor y LinkedIn, dentro de Empleo.

## Arquitectura de la información
Se pasa de 9 secciones a 4:
- **Hoy** (sustituye a Plan): sesión guiada, cuenta atrás y oferta activa.
- **Empleo** (absorbe Test y oferta, y CV):
  - Ofertas, con una página por oferta.
  - Mi CV.
  - LinkedIn.
- **Practicar** (Biblioteca): Teoría, Código, Entrevista, Repaso y Proyecto, para practicar por libre.
- **Ajustes**: IA, voz, conexión con B2 Coach, test de nivel opcional y copias.

## Pantallas
| Pantalla | Para qué | Acción principal | Contenido, por prioridad | Estados | Tipo |
|---|---|---|---|---|---|
| **Hoy** | Saber qué hacer y hacerlo | Empezar o seguir la sesión | Paso actual, oferta activa y días hasta la entrevista, preparación por requisito, racha | Primera vez, sin oferta (oferta de referencia), sin conexión, sesión terminada | **Clave (pantalla principal)** |
| Sesión: cada paso | Practicar | Responder y seguir | La tarea, el progreso de la sesión, saltar | Cargando (solo al evaluar), error, sin conexión | Clave |
| Resumen de la sesión | Cerrar el día | Terminar | Aciertos, lo que pasa a repaso, mañana | — | Apoyo |
| Empleo · Ofertas | Gestionar ofertas | Abrir una oferta | Lista con su encaje, traer de Radar, añadir | Vacío, importando, error de Radar | Apoyo |
| **Página de la oferta** | Prepararse para esa oferta | Hacerla activa o preparar la entrevista | Encaje, lo que falta, fecha, CV adaptado, plan, simulacro | Sin analizar, sin CV | **Clave** |
| Mi CV | Mejorar el CV | Hablar con el consultor | Diagnóstico, chat, editar | Sin CV | Apoyo |
| LinkedIn | Perfil listo para pegar | Copiar | Perfil y revisión | Sin CV | Apoyo |
| Practicar | Práctica libre | Elegir un tipo de práctica | Teoría, Código, Entrevista, Repaso, Proyecto | — | Apoyo |
| Ajustes | Configurar | — | IA, voz, B2 Coach, test, copias | — | Apoyo |

## Pantalla principal
**Hoy.** Es la que más se usa y la que resuelve no saber qué hacer, así que marca el estilo del resto.

## Principios de UX
1. Una sola acción principal por pantalla.
2. Nunca esperar al empezar: lo del día ya está preparado.
3. Todo apunta a la entrevista: cada paso dice qué requisito de la oferta trabaja.
4. Lo libre, aparte: Practicar no compite con Hoy.

**Voz:** entrenador directo. Frases cortas en imperativo («Empieza», «Te falta Git»), sin relleno, en español; el código, en inglés.

## Conexión con B2 Coach
- Dev Coach publica su plan activo (semana, temas, oferta y su requisito de inglés) en un archivo del Mac.
- B2 Coach lo lee para ajustar su plan.
- En Android, la conexión pasa por la copia en la nube.
- Dev Coach no depende de B2 Coach.
