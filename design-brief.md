# Dev Coach — Design brief (para la fase de UI)

## Producto
App personal para Mac (y Android como apoyo) que prepara a un desarrollador hispanohablante para **pasar entrevistas técnicas de Junior React en 1-2 semanas**. Incluye simulacros de entrevista por voz, ejercicios con tests, teoría y repaso espaciado, proyecto de portafolio, y preparación de cada oferta (CV, LinkedIn y Workana Radar).
**Problema:** necesitas saber en cada momento qué practicar. Hoy hay 9 secciones, esperas de la IA y la preparación de cada oferta está dispersa.

## Usuario y contexto
Una sola persona. Usa la app sobre todo en el Mac: una sesión diaria de unos 75 minutos, con teclado y micrófono. En el móvil hace el repaso y la entrevista. Tiene prisa: busca entrevistas ya.

## Concepto
**Híbrido «sesión guiada + cuenta atrás».** Al abrir la app, «Hoy» te dice qué hacer y la sesión ya está preparada. Todo apunta a la oferta activa, con cuenta atrás si hay fecha de entrevista. Cada oferta tiene su página. La práctica libre está aparte, en «Practicar».

## Flujos principales
1. **Sesión:** Hoy → Empezar → teoría → ejercicio → simulacro → repaso → proyecto → resumen. Se puede saltar cualquier paso o seguir mañana.
2. **Entrevista:** fecha en la página de la oferta → cuenta atrás en Hoy → sesiones sobre los requisitos flojos → «Repaso final» la víspera.
3. **Oferta nueva:** Radar o pegar el texto → página de la oferta (encaje, lo que falta, CV, plan, simulacro) → «Hacerla activa».

## Navegación (4 secciones)
Hoy · Empleo (Ofertas → página de la oferta, Mi CV, LinkedIn) · Practicar (Teoría, Código, Entrevista, Repaso, Proyecto) · Ajustes.

## Pantallas, en el orden del recorrido
1. **Hoy** · clave · acción principal: Empezar o seguir la sesión.
   - Contenido por prioridad: paso actual y tiempo, oferta activa con los días que faltan, preparación por requisito de la oferta, racha.
   - Estados: primera vez, sin oferta, sin conexión, sesión terminada.
2. **Paso de la sesión** · clave · acción principal: Responder y seguir. Muestra la tarea, la barra de progreso de la sesión y el botón de saltar.
3. **Resumen de la sesión** · apoyo · acción principal: Terminar.
4. **Empleo · Ofertas** · apoyo · acción principal: Abrir una oferta.
5. **Página de la oferta** · clave · acción principal: Hacerla activa o preparar la entrevista.
6. **Mi CV** · apoyo.
7. **LinkedIn** · apoyo.
8. **Practicar** · apoyo.
9. **Ajustes** · apoyo.

## Pantalla que se diseña primero
**Hoy.**

## Principios de UX
1. Una sola acción principal por pantalla.
2. Nunca esperar al empezar.
3. Todo apunta a la entrevista.
4. Lo libre, aparte.

## Marca y tono
- **Personalidad:** entrenador directo, exigente y honesto, claro y sin relleno.
- **Nunca:** genérica, lenta, infantil ni llena de premios.
- **Lo que ya tiene la app:** fondo crema (claro) o casi negro (oscuro), negro y acento lima, tarjetas muy redondeadas, iconos de línea y botones tipo píldora. Fuente del sistema.
- **Competidores:** plataformas de cursos y simuladores de entrevistas.

## Plataforma y accesibilidad
- Electron en Mac, con barra lateral; Android con la navegación abajo.
- Anchos mínimos: unos 390 px en móvil y 1100 px o más en escritorio.
- Modo claro y modo oscuro.
- WCAG AA, uso completo con teclado y botones grandes en el móvil.

## Imprescindible
Simulacro de entrevista, ejercicios, teoría y repaso, Empleo y proyecto, siguiente paso obvio, sesión preparada sin esperas, planes por oferta (sprints de 1-3 semanas incluidos) y conexión con B2 Coach.

## No entra
Uso por varias personas, funciones sociales, premios o insignias y cuentas propias en la nube.
