# Cronograma de causas en Control SEO (fase 1)

Idea: el artículo de Carlos Sánchez «Cronogramas con IA en las auditorías SEO»
(15 dic 2026). Una sola imagen con los clics diarios y, debajo y en las mismas
fechas, todo lo que pasó: así se encuentra el motivo de una caída y se le
explica al cliente.

Fase 1 = sólo con lo que The Agency ya importa. Nada nuevo de Google, nada a la IA.

## Pantalla
- Control SEO de la ficha del cliente: conmutador arriba «Resumen · Cronograma»
  (`?tab=seo&vista=cronograma`). Sólo clientes con `gsc_url`, como la pestaña.
- Controles: periodo 3 / 6 / 12 / 16 meses o rango propio; «Media de 7 días»;
  hasta 3 secciones o grupos de URL como líneas extra.
- **Tramo de la caída**: se marca arrastrando sobre la gráfica y queda en gris en
  todas las filas. Va en la URL (`caida=AAAA-MM-DD..AAAA-MM-DD`), no se guarda:
  el enlace se puede pasar a un compañero.
- Pasar el ratón: línea vertical en todas las filas y detalle del día. Clic en un
  suceso: abre su origen (cambio web, tarea, panel de Google, nota).
- Filas que no tienen nada en el periodo no salen; cada una se puede ocultar.
- Móvil: desplazamiento horizontal.
- **Descargar PNG y SVG** con título, cliente, periodo, leyenda y fuentes al pie.

## Filas (de arriba abajo)
1. **Clics al día** (y las impresiones opcionales) de `gsc_daily`: 16 meses,
   sólo días con datos finales. Media de 7 días opcional.
2. **Secciones o grupos de URL**, por semana y con color: hundido, a medias,
   normal o por encima de lo normal. «Normal» = su media semanal de las 8
   semanas antes del tramo marcado (sin tramo, las 8 primeras del periodo).
   Propuesta: hundido ≤ −40 %, a medias entre −15 y −40 %, por encima ≥ +15 %.
   Sale de `gsc_page_daily`: **sólo los últimos 120 días**; antes, la fila dice
   «sin detalle».
3. **Updates de Google**: barras inicio-fin del panel oficial (ya lo leemos en
   vivo, `google_search_status`).
4. **Disponibilidad**: caídas y bloqueos de `web_outages` (barras).
5. **Cambios técnicos detectados**: `web_change_items` agrupados por campo
   (canonical, robots/noindex, hreflang, title/description, contenido), un punto
   por día con el número de URLs. Ahora mismo la lista sólo enseña los críticos;
   aquí, también avisos.
6. **Tareas del cliente** cerradas con URL (fecha de cierre). Ojo: es el cierre,
   no la publicación; la nota lo dice.
7. **Notas**, mejoradas (abajo).

## Notas mejoradas
- Fecha de fin opcional (barra en vez de punto).
- Fila: Web y plantillas, Técnico, Contenido, Servidor u Otros.
- **Certeza**, como en el artículo: comprobado (borde continuo), sospecha (de
  puntos) y «lo vi ese día, no sé desde cuándo» (de rayas, hacia atrás).
- Editar (hoy sólo se crean y borran). El texto sigue en 160 caracteres: la migración v1 de las notas fija ese largo y se reverifica en cada arranque.
- Se crean también desde el cronograma: clic en un día → «Añadir nota».

## Backend
- `GET /api/clients/{id}/seo/timeline?from&to&groups=` (lectura de `clients`,
  mismo 404 que `/seo`, ≤ 16 meses): serie diaria, secciones o grupos por semana y
  sucesos por fila en una llamada. Cada fila sólo si quien mira lee su fuente
  (`web`, `tasks`), como hoy «Qué ha pasado». Reutiliza `seo_insights.annotations`,
  `section_of` y el reparto de grupos de `seo_control`.
- Migración `seo_annotations_timeline_v1`: `end_date`, `lane`, `certainty` (con
  CHECK) en `seo_annotations` + `PATCH /seo/annotations/{id}`.
- Sin datos nuevos de Google: `/privacidad` no cambia. Fuera de la IA y del MCP
  (lo sigue vigilando `test_el_detalle_de_search_console_no_llega_a_la_ia`).

## Frontend
- `components/clients/seo-control/timeline/`: dibujado con SVG propio (no
  recharts) para que la línea y las filas compartan el mismo eje y la descarga
  salga limpia. PNG desde el SVG en el navegador, sin dependencias nuevas.
- «Qué ha pasado» se queda en Resumen como lista.

## Límites que se dirán en pantalla
- Secciones sólo 120 días.
- robots.txt: sólo guardamos el último cambio, no el historial.
- Cambios técnicos: sólo de las URLs vigiladas y desde que se activó la
  vigilancia de cambios del cliente.
- Search Console cuenta los días en hora del Pacífico; los sucesos van en hora de
  Madrid (puede haber un día de desfase de madrugada).

## Pruebas
- Backend: regla del estado de sección, filas por permiso, rangos y migración
  (subida con datos e instalación limpia).
- Frontend: filas vacías ocultas, tramo en la URL, certeza en el trazo, descarga.

## Fuera (fase 2 o decisión aparte)
- Rastreos de Screaming Frog subidos y comparados entre fechas.
- Wayback Machine.
- Logs del servidor y commits del cliente (no tenemos acceso).
- Hipótesis redactadas por IA: exige cambiar la política de privacidad.
- Enseñarlo en el enlace público del cliente.

## Decisiones de David (21 dic 2026)
1. Umbrales del estado de sección: −40 / −15 / +15 %.
2. Conmutador dentro de Control SEO.
3. Programarlo.

## Hecho
Rama `feat/seo-timeline`. Comprobado en local con datos de ejemplo: arrastrar marca
el tramo, clic en un día y nota nueva, editar certeza, PNG de 2200×1256.
