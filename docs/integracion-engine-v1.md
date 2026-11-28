# Integración Engine ↔ The Agency v1 (lado The Agency)

The Agency es la lista maestra de clientes; Engine (engine.magnifytools.com, antes
Anvil) hace el trabajo SEO. Engine **no** es The Engine (la app retirada el 28 nov
2026, ver CLAUDE.md). El contrato completo está al final de este documento.

Alcance v1 en The Agency: (1) clientes enlazados, (3) resumen SEO de Engine en la
ficha y en el resumen semanal, (4) alertas de Engine → incidencias. Fuera de v1:
tareas desde Engine e inicio de sesión único.

## Configuración

| Variable | Qué es |
|---|---|
| `ENGINE_INTEGRATION_URL` | Base del backend de Engine, sin `/api/integration/v1`. Prod: `https://anvil-backend-production.up.railway.app` |
| `ENGINE_INTEGRATION_KEY` | Clave compartida; va en la cabecera `X-Engine-Integration-Key` |

Las dos son opcionales. Sin alguna de ellas (`engine_integration.is_configured()`):
el job `engine_v1` aparece en pausa con el motivo, la tarjeta y el selector dicen
que no está configurado, y lo que llamaría a Engine responde 503
`engine_not_configured`. Nunca un 500. Las variables antiguas `ENGINE_API_URL`,
`ENGINE_SERVICE_KEY` y `ENGINE_SYNC_*` no se usan (`extra: ignore` en `config.py`).

## Piezas

| Pieza | Dónde |
|---|---|
| Cliente HTTP tipado (httpx, 15 s, cabecera, valida `schema`) | `backend/services/engine_integration.py` |
| Enlace, foto atómica, job, vista de la ficha | `backend/services/engine_sync.py` |
| Rutas | `backend/api/routes/client_engine.py` |
| Incidencias `engine_alert` | `backend/services/incident_engine_conditions.py` (registrada en `incidents.py`) |
| Bloque «SEO (Engine)» del resumen semanal | `backend/services/digest_engine.py` |
| Paso de esquema | `backend/startup/engine_integration_schema.py` + `schema_versions/engine_integration_v1.json` |
| Ajustes → «Cliente en Engine» | `frontend/src/components/clients/client-engine-link-card.tsx` |
| Ficha → «SEO · Engine» | `frontend/src/components/clients/engine-seo-card.tsx` |
| Enlace «Abrir en Engine», sugerencia por dominio | `frontend/src/lib/engine.ts` (usa `lib/domains.ts`) |
| Editor del resumen → bloque Engine | `frontend/src/components/digests/digest-engine-panel.tsx` |

### Cliente HTTP

- `open_api()` abre una sesión (`EngineApi`) con la base, la cabecera y 15 s de
  timeout; sin redirecciones ni reintentos (el job vuelve a pasar).
- Toda respuesta con cuerpo debe traer `"schema": "engine-integration-v1"`.
- Validación estricta en la forma y abierta en los valores: un `type` o
  `severity` de alerta nuevo se acepta; un campo conocido con un tipo incorrecto
  invalida la respuesta entera (`invalid_response`). Los campos desconocidos se
  ignoran. Un dato `null` se guarda como `None` y se pinta como "—" o "sin datos";
  nunca se convierte en cero. Un bloque ausente del resumen (la función no existe
  en Engine) no se pinta.
- Sólo se guardan enlaces `http(s)` (`safe_url`): nada de `javascript:` en un `href`.
- Errores → `EngineError(code, message, status)` con mensaje en español:
  401 → `engine_unauthorized`, 503 → `engine_integration_disabled`, 404 →
  `engine_not_found`, 409 → `agency_client_already_linked` / `engine_conflict`,
  timeout → `engine_timeout` (504), red → `engine_unavailable`. Engine manda
  `detail` como código de texto: 503 `engine_integration_migration_pending` →
  `engine_integration_migration_pending`, 503 `engine_integration_not_configured`
  → `engine_integration_disabled` (los dos son "integración no disponible": el
  job se salta la pasada con aviso), otro 503 o 4xx → `engine_unavailable`. La clave no sale
  nunca en un mensaje ni en el log. En las rutas: `{"detail": {"code", "message"}}`.

### Esquema (`20261128_engine_integration_v1`)

- `clients.engine_client_id` (uuid, único `uq_clients_engine_client_id`, nullable).
- `clients.engine_url` (varchar 500, nullable): el enlace del cliente que devuelve
  Engine al enlazar (`engine_url`), para «Abrir en Engine» sin llamar a Engine al
  abrir la ficha. CHECK `ck_clients_engine_url`: sólo con `engine_client_id` y sólo http(s).
- `client_engine_snapshots` (PK `client_id` → clients, cascada): `engine_client_id`
  de la foto, `summary` (jsonb, saneado, con `unavailable`), `open_alerts`,
  `alert_sources` (estado de cada fuente de alertas en la última pasada), `fetched_at`.
- `client_engine_alerts` (PK `client_id, alert_id` → la foto, cascada): las alertas
  conocidas, fusionadas por `id`, con `last_seen_at` (última pasada que la trajo).

Por qué tablas y no columnas en `clients`: la foto se guarda en una transacción
(fila de la foto + fusión de sus alertas), las alertas necesitan SQL para
las incidencias (clave por `id`, visibilidad al momento) y `open_alerts` precalculado
deja que el resumen semanal lea sólo la foto, nunca las alertas (que llevan URLs y
detalle por página). Las columnas `engine_*` de The Engine siguen sin uso hasta su retirada.

Enlace y desenlace se escriben con `update()`: quedan fuera del Deshacer a
propósito (deshacer no puede desenlazar en Engine).

### Rutas

| Ruta | Permiso | Qué hace |
|---|---|---|
| `GET /api/engine-v1/clients` | escritura `clients` | Lista de Engine para el selector (`GET /clients`) |
| `GET /api/clients/{id}/engine` | lectura `clients` | Enlace + última foto (no llama a Engine) |
| `PUT /api/clients/{id}/engine/link` `{engine_client_id}` | escritura `clients` | Enlaza (`PUT …/link`) y trae la primera foto |
| `POST /api/clients/{id}/engine` `{domain?}` | escritura `clients` | «Crear en Engine» (`POST /clients`) con el nombre de aquí, ya enlazado |
| `DELETE /api/clients/{id}/engine/link` | escritura `clients` | «Desenlazar» (`DELETE …/link`), borra la foto |
| `POST /api/clients/{id}/engine/refresh` | escritura `clients` | «Actualizar»: resumen + alertas de este cliente (6/min por persona) |

Reglas del enlace:
- Un cliente de Engine por cliente de The Agency (único en BD). Si ese cliente de
  Engine ya está enlazado a otro de aquí → 409 `engine_client_linked_elsewhere`
  con su nombre, sin llamar a Engine.
- Cambiar de cliente de Engine: primero `DELETE` del anterior (Engine admite un
  único cliente por `agency_client_id`), luego `PUT` del nuevo; si el nuevo falla,
  se vuelve a enlazar el anterior y aquí no cambia nada. La foto anterior se borra.
- Si la primera foto falla, el enlace se guarda igual y la foto llega con el job.
- `DELETE` de un cliente que ya no existe en Engine (404) cuenta como desenlazado.
- Borrar un cliente aquí (borrado duro) se lleva su foto, pero no avisa a Engine:
  el `agency_client_id` queda huérfano allí (se desenlaza desde Engine).

### Job `engine_v1`

Lock 23 (el 3 era The Engine y no se reutiliza), cada 6 h, 15 min de techo,
reintento a los 30 min. Para cada cliente activo con `engine_client_id`:
`summary?days=30` y `alerts?min_severity=medium` (sin `since`: abiertas + resueltas
en 30 días; con `medium` un flag de decadencia rebajado de alta a media no
desaparece sin `resolved_at`). Se guarda sólo si las dos son válidas, con
`FOR UPDATE` sobre el cliente para comprobar que sigue enlazado al mismo cliente
de Engine; si no, nada. Las alertas se FUSIONAN por `id` (insertar o actualizar,
`resolved_at` incluido): una alerta guardada que no viene se queda como estaba,
porque el listado se corta en 200 (`truncated`) y una fuente puede venir
`unavailable`/`migration_pending` (`sources`). Las resueltas hace más de 30 días
que ya no vienen se borran. Si Engine responde `engine_integration_migration_pending`
(o sin su clave), la pasada se salta con aviso y no cuenta como fallo.

### Incidencias `engine_alert`

- Una por alerta ABIERTA de la foto vigente de un cliente activo y externo.
  Clave `engine_alert:client:{client_id}:{alert_id}`: deduplicada por el `id` de
  Engine; repetir el job no duplica ni cambia nada.
- Se resuelve sola cuando Engine la devuelve con `resolved_at`, al desenlazar o
  al pasar el cliente a Antiguo. Nunca porque deje de venir (petición del lado
  Engine): una fuente no disponible no toca las incidencias de su tipo.
- Huella = clave + `detected_at` + severidad: un descarte vale mientras dure esa
  alerta; si Engine la vuelve a detectar o sube de severidad, vuelve a avisar.
- `high` → crítica; el resto (`medium`…) → aviso. `crawl_errors` siempre es
  `high` y `sitemap_missing` siempre `medium` (fijas en Engine).
- Destinatarios, como `client_seo_traffic_drop`: admins y responsables de
  proyectos activos/planificados del cliente, con lectura de `clients`. Enlazan a
  la ficha (`/clients/{id}`), donde está la tarjeta con el enlace a Engine.
- Las abre y cierra el job `incidents` (cada 30 s, `INCIDENTS_ENABLED`), como el
  resto: el job de Engine sólo guarda la foto.

### Ficha y Ajustes

- Ajustes → «Cliente en Engine»: selector con la lista de Engine (preselecciona
  el único que comparte dominio registrable con `gsc_url` o `website`; Engine
  manda hosts sin `www.`, como `blog.x.com`, y se comparan por dominio registrable; los
  enlazados a otro cliente salen deshabilitados), «Enlazar», «Crear en Engine»
  (confirma; manda el dominio registrable), «Cambiar» y «Desenlazar» (confirma).
- Ficha → «SEO · Engine» (sólo con enlace): bloques de inventario, contenido,
  curación, decadencia, búsqueda y visibilidad en IA (un bloque de `unavailable`
  dice "sin datos (no disponible)", nunca cero; las fuentes de alertas caídas se
  avisan); fecha de los datos de Engine,
  último mantenimiento y rastreo, y cuándo se trajeron; alertas abiertas (las 5
  más recientes); enlaces `links.*`; «Actualizar».
- «Abrir en Engine» de la cabecera: `engine_url` con enlace; sin él, el de
  `?domain=` de siempre.

### Resumen semanal

`raw_context["engine"]` (`digest_engine.collect`) sólo en periodos de semana
lunes-domingo, con el cliente enlazado y una foto de hace ≤ 8 días con alguna
cifra: contenidos publicados y URLs nuevas del periodo de Engine, curación
pendiente, número de alertas abiertas y visibilidad en IA. Lo pinta el código en
Slack, Discord, email, texto, PDF y la página pública; el editor lo puede quitar
(`include_engine`). El prompt de la IA no lo recibe. Las alertas (títulos, URLs) y
el cliente HTTP están en `_FORBIDDEN` de `tests/test_gsc_detail.py`: ningún camino
de la IA puede leerlos.

## Decisiones ante ambigüedades del contrato

1. `PUT …/link` y `POST /clients` "devuelven el cliente": se acepta en la raíz
   (junto a `schema`) o bajo `"client"`.
2. Severidad: `high` → crítica, cualquier otra → aviso. Se pide
   `min_severity=medium` (recomendación del lado Engine), así que las decadencias
   medias también abren incidencias (como aviso).
3. «publicado/nuevas URLs» del resumen semanal: `content.published_in_period` y
   `inventory.new_in_period` (las dos, si existen).
4. `engine_url` se guarda en `clients.engine_url` al enlazar (no hay ruta para
   pedir un cliente suelto).
5. El job no usa `since` y nunca cierra por ausencia (aclaración del lado Engine,
   rama `feat/integracion-agency-v1`, `docs/integracion-agency-v1.md`): sólo
   `resolved_at` cierra. Campos añadidos que se leen: `unavailable` del resumen,
   `search.start/end/urls_measured`, `truncated` y `sources` de las alertas.
   `country` de `POST /clients` no se manda (Engine pone `ES` por defecto).
6. `urls` de las alertas agrupadas (citado en el texto, no en el ejemplo): opcional;
   se guardan hasta 10 http(s).
7. Fechas sin zona → respuesta inválida (el contrato exige zona).

---

## Anexo: contrato v1 (copia, 28 nov 2026)

# Contrato de integración Engine ↔ The Agency (v1, 28-nov-2026)

Decisión de David (28-nov): The Agency = gestión de clientes (lista maestra de clientes); Engine = trabajo SEO.
Alcance v1: (1) clientes enlazados, (3) resumen SEO de Engine en The Agency, (4) alertas de Engine → incidencias en The Agency.
Fuera de v1: tareas desde Engine, inicio de sesión único (más adelante).

## Transporte y autenticación
- The Agency **llama** a Engine (modelo pull, como el resto de jobs de The Agency). Engine no llama a The Agency.
- Base URL (prod): `https://anvil-backend-production.up.railway.app`. Prefijo: `/api/integration/v1`.
- Cabecera `X-Engine-Integration-Key: <clave>`. Engine compara en tiempo constante con `ENGINE_INTEGRATION_KEY` (env del backend de Engine). Sin clave configurada → 503; clave errónea → 401. Estas rutas NO usan JWT de usuario y NO están sujetas a `guard_client_access`; solo exponen lo descrito aquí.
- Variables en The Agency: `ENGINE_INTEGRATION_URL`, `ENGINE_INTEGRATION_KEY` (nombres nuevos; los antiguos `ENGINE_API_URL`/`ENGINE_SERVICE_KEY`/`ENGINE_SYNC_*` del Engine retirado se borran).
- Todas las respuestas JSON, UTF-8, fechas ISO 8601 con zona (UTC). Errores: `{"detail": "..."}` con 4xx/5xx. Timeouts de The Agency: 15 s por petición.
- Versionado: campo `"schema": "engine-integration-v1"` en cada respuesta. Campos nuevos pueden añadirse; los existentes no cambian de significado.

## 1. Clientes enlazados
Engine guarda el enlace: `agency_client_id` (entero, único, nullable) por cliente de Engine.

### `GET /api/integration/v1/clients`
```json
{"schema":"engine-integration-v1","clients":[
  {"engine_client_id":"7a83db12-…","slug":"fit-generation","name":"Fit Generation",
   "domains":["fitgeneration.es"],"agency_client_id":1,
   "engine_url":"https://engine.magnifytools.com/?client=7a83db12-…"}]}
```
`domains`: dominios registrables conocidos (propiedad de Search Console y hosts del inventario), puede ser `[]`.

### `PUT /api/integration/v1/clients/{engine_client_id}/link`
Body `{"agency_client_id": 1}` → 200 con el cliente. Si ese `agency_client_id` ya está enlazado a otro cliente de Engine → 409 `{"detail":"agency_client_already_linked"}`. Idempotente.

### `DELETE /api/integration/v1/clients/{engine_client_id}/link` → 204.

### `POST /api/integration/v1/clients`
Crea un cliente mínimo en Engine desde The Agency y lo enlaza.
Body `{"name":"Taxfix","agency_client_id":16,"domain":"taxfix.com"}` (`domain` opcional) → 201 con el cliente.
Slug derivado del nombre (único). No conecta Google ni activa nada de pago: la configuración SEO se hace en Engine.
409 si `agency_client_id` ya está enlazado.

## 3. Resumen SEO
### `GET /api/integration/v1/clients/{engine_client_id}/summary?days=30` (days 7–90, defecto 30)
```json
{"schema":"engine-integration-v1","engine_client_id":"…","generated_at":"…",
 "period":{"days":30,"start":"2026-10-29","end":"2026-11-28"},
 "data_freshness":{"last_maintenance_at":"…|null","last_maintenance_status":"done|partial|failed|null","last_crawl_at":"…|null"},
 "inventory":{"urls_total":2766,"published":2405,"new_in_period":233,"missing_from_sitemap":371},
 "content":{"briefings_in_progress":0,"briefings_delivered_in_period":0,"published_in_period":0},
 "curation":{"pending_total":453,"by_category":{"decay":125,"cannibalizacion":190,"thin":38}},
 "decay":{"open_high":4,"open_total":20},
 "search":{"clicks":385368,"impressions":19128877,"avg_position":12.4,"window_days":90,"source":"gsc"},
 "ai_visibility":{"last_run_at":"…|null","queries":25,"aio_present":25,"aio_cited":5,"aio_mentioned":6,"organic_top10":6},
 "links":{"dashboard":"https://engine.magnifytools.com/?client=…","curation":"…/curation?client=…"}}
```
Reglas: cualquier bloque cuyo dato no exista va como `null` (NO cero inventado); un bloque se puede omitir solo si la feature no existe. `avg_position` ponderada por impresiones. `search` usa los datos que Engine ya tiene (no llama a Google en la petición).

## 4. Alertas
### `GET /api/integration/v1/clients/{engine_client_id}/alerts?since=<iso>`
```json
{"schema":"engine-integration-v1","alerts":[
  {"id":"decay:<flag_id>","type":"decay_drop","severity":"high|medium",
   "title":"Caída de tráfico: /blog/…","detail":"−42 % clics (14 d vs 14 d)",
   "url":"https://fitgeneration.es/blog/…","engine_url":"https://engine.magnifytools.com/…",
   "detected_at":"…","resolved_at":null}]}
```
- `id` estable y único por alerta (dedupe en The Agency). Una alerta resuelta en Engine vuelve con `resolved_at` (para que The Agency cierre la incidencia) durante al menos 30 días.
- Tipos v1:
  - `decay_drop`: flags de decadencia abiertos de severidad alta (y media si se pide `min_severity=medium`).
  - `crawl_errors`: páginas publicadas que en el último rastreo dan 4xx/5xx y no lo daban en el anterior (agrupadas: una alerta por rastreo con el recuento y hasta 10 URLs en `detail`/`urls`).
  - `sitemap_missing`: URLs que pasan a `missing` en el sitemap en la última sincronización (agrupadas igual).
- Sin `since`: alertas abiertas + resueltas en los últimos 30 días. Máximo 200 por respuesta, ordenadas por `detected_at` desc.

## The Agency (consumidor)
- Ajustes del cliente: selector «Cliente en Engine» (de `GET /clients`, sugiriendo por dominio) + botón «Crear en Engine» (`POST /clients`). Guarda `engine_client_id` (uuid) en el cliente de The Agency y llama a `PUT …/link`.
- Job `engine_v1` cada 6 h (y botón «Actualizar» en la ficha): para clientes activos enlazados, `summary` y `alerts`; guarda la última foto completa (atómica: o todo o nada, como hacía el job antiguo) y abre/cierra incidencias del tipo `engine_alert` deduplicadas por `id`. Sin clave/URL configuradas → el job se salta con aviso, no falla.
- Ficha del cliente: tarjeta «SEO · Engine» con el resumen, fecha de los datos y enlaces (`links.*`), y el enlace «Abrir en Engine» pasa a `engine_url` (si no hay enlace, el de `?domain=` actual).
- Resumen semanal (digest): bloque corto «SEO (Engine)» con publicado/nuevas URLs, curación pendiente, alertas abiertas y visibilidad en IA, solo si hay datos.
- Nada de esto va a la IA de los digests salvo cifras agregadas (sin consultas de Search Console; respeta la regla existente de The Agency).
