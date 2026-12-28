// Novedades de la app: se enseñan UNA vez a cada persona al entrar (la última
// que no ha visto). Lo visto se guarda en `preferences.news_seen` del usuario,
// así que no vuelve a salir en otro navegador. Para anunciar algo, añade una
// entrada AL PRINCIPIO con un `id` nuevo; las anteriores no se vuelven a enseñar
// solas, pero se releen en la campana → Novedades (no borres entradas).

export interface AppNewsItem {
  title: string
  body: string
}

export interface AppNews {
  id: string
  date: string
  title: string
  intro: string
  items: AppNewsItem[]
  /** Sólo a quien puede leer este módulo. */
  module?: string
  link?: { label: string; href: string }
}

export const APP_NEWS: AppNews[] = [
  {
    id: "2026-12-acceso-por-cliente",
    date: "2026-12-28",
    title: "Novedad: dar acceso a alguien sólo a un cliente",
    intro: "Ya se puede invitar a una persona de fuera para que vea únicamente uno o varios clientes, y dentro de ellos sólo lo que elijas.",
    module: "admin_users",
    items: [
      {
        title: "Se elige en Equipo",
        body: "Al invitar, o en Permisos de alguien que ya está, marca «Sólo algunos», sus clientes y las funciones: Métricas, Reportes, Proyectos, Tareas y Web.",
      },
      {
        title: "Entra en una vista propia",
        body: "No ve la app del equipo ni a los demás clientes. Tampoco importes, horas, comentarios ni reportes sin entregar.",
      },
      {
        title: "Ojo con Tareas",
        body: "Quien tenga esa función lee el título y la descripción de todas las tareas del cliente. Revísalas antes de darla.",
      },
    ],
    link: { label: "Ir a Equipo", href: "/users" },
  },
  {
    id: "2026-12-documentacion-cliente",
    date: "2026-12-24",
    title: "Novedad: la documentación de cada cliente, ordenada",
    intro: "Cada cliente tiene ahora un sitio para guardar lo que hay que saber de él y encontrarlo después. Está en su ficha, en Relación → Documentación.",
    module: "clients",
    items: [
      {
        title: "Notas, enlaces y archivos por temas",
        body: "Tono de voz, actas, contratos, el enlace a un documento… Cada cosa va en su tema (Estrategia, Contenidos, Técnico o el que escribas) y lo importante se puede fijar arriba. Los documentos que ya habíais subido están ahí, en General.",
      },
      {
        title: "Se encuentra desde cualquier pantalla",
        body: "Pulsa ⌘K y escribe lo que buscas, con el cliente si quieres: «contrato sage». Mira también dentro del texto de las notas.",
      },
      {
        title: "Su carpeta de Drive, a un clic",
        body: "Pega una vez el enlace de la carpeta y sale el botón «Drive» arriba, en la ficha del cliente.",
      },
      {
        title: "Las contraseñas, en Accesos",
        body: "La documentación la ve todo el que puede ver clientes. Usuarios y contraseñas siguen en la pestaña Accesos.",
      },
    ],
    link: { label: "Ir a Clientes", href: "/clients" },
  },
  {
    id: "2026-12-reportes-update-interno",
    date: "2026-12-24",
    title: "Novedad: Reportes y Update interno, por separado",
    intro: "Lo que recibe el cliente y lo que nos contamos cada noche ya no comparten apartado. «Resúmenes» desaparece del menú y en su lugar hay dos.",
    module: "digests",
    items: [
      {
        title: "Reportes",
        body: "Una fila por cliente con su reporte semanal y su reporte mensual: cuál falta, cuál está en borrador y cuál se entregó. Pulsa un cliente para ver sólo los suyos, o elige Semanal o Mensual para ver sólo ese tipo y su historial.",
      },
      {
        title: "Update interno",
        body: "El cierre de cada día, igual que hasta ahora, con su propio sitio en el menú. Nada cambia al guardarlo ni al enviarlo a Discord.",
      },
      {
        title: "Un solo nombre",
        body: "El «informe mensual» y el «seguimiento semanal» se llaman ahora reporte mensual y reporte semanal en toda la app. Lo que lee el cliente no cambia.",
      },
    ],
    link: { label: "Ver los reportes", href: "/digests" },
  },
  {
    id: "2026-12-panel-clientes",
    date: "2026-12-24",
    title: "Novedad: todos los clientes de un vistazo",
    intro: "Clientes abre ahora diciendo qué cliente necesita atención, por qué, quién lo lleva y para cuándo, con el botón para ir a resolverlo. Y cómo va cada uno sin entrar en su ficha.",
    module: "clients",
    items: [
      {
        title: "Lo que pide atención, arriba",
        body: "Tareas vencidas o bloqueadas, seguimientos sin hacer, informes atrasados, webs caídas o caídas de tráfico, con su responsable y su fecha. El botón te lleva a la tarea, a lo que la bloquea, al resumen o al cronograma.",
      },
      {
        title: "Una tarjeta por cliente",
        body: "Primero su estado, el próximo paso y las horas del mes; debajo, los clics, impresiones, CTR y posición de Google con su cambio y la línea día a día. Métricas y Control SEO están a un clic.",
      },
      {
        title: "Filtra, ordena y fija",
        body: "Con incidencias o al día; si suben, están estables o bajan; y el orden que quieras. El tráfico, a 7 días, 28 días o 3 meses. La chincheta deja arriba los clientes que miras a diario, sólo para ti.",
      },
      {
        title: "¿Prefieres la tabla?",
        body: "Está en «Tabla», a la derecha. El listado para editar clientes sigue en «Listado».",
      },
    ],
    link: { label: "Ver el panel", href: "/clients" },
  },
  {
    id: "2026-12-cronograma-seo",
    date: "2026-12-21",
    title: "Novedad: el cronograma de cada cliente en Control SEO",
    intro: "Para encontrar por qué cae (o sube) el tráfico de una web: los clics de Google día a día y, debajo, todo lo que pasó en las mismas fechas.",
    module: "clients",
    items: [
      {
        title: "Dónde está",
        body: "En la ficha del cliente, Control SEO, pulsa «Cronograma» arriba a la derecha. Elige 3, 6, 12 o 16 meses o un rango propio.",
      },
      {
        title: "Qué sale debajo de los clics",
        body: "El estado de cada sección o grupo de URL semana a semana (hundido, a medias, normal o por encima), los updates de Google, las caídas de la web, los cambios que detecta la vigilancia (canonical, noindex, hreflang, títulos…), las tareas cerradas y nuestras notas.",
      },
      {
        title: "Marca la caída",
        body: "Arrastra sobre la gráfica para marcar el tramo de la caída: queda en gris en todas las filas y se ve cuánto bajaron los clics frente a los 28 días anteriores. El enlace guarda el tramo, así que se puede pasar a un compañero.",
      },
      {
        title: "Notas con certeza",
        body: "Haz clic en un día para añadir una nota. Cada nota puede durar varios días, ir en su fila y decir lo que sabemos: comprobado, sospecha o «lo vi ese día, no sé desde cuándo». Se ve en el borde.",
      },
      {
        title: "Para el cliente",
        body: "«PNG» y «SVG» descargan la imagen con su leyenda y sus fuentes, lista para un informe o una reunión.",
      },
    ],
  },
  {
    id: "2026-12-google-business",
    date: "2026-12-17",
    title: "Novedad: la ficha de Google Business en Métricas",
    intro: "The Agency ya lee las fichas de Google Business de los clientes locales, empezando por Cigarral de Caravantes.",
    module: "clients",
    items: [
      {
        title: "Llamadas, cómo llegar y clics a la web",
        body: "En la ficha del cliente, pestaña Métricas, el bloque «Ficha de Google Business» enseña llamadas, peticiones de cómo llegar, clics a la web y vistas en Maps y en la Búsqueda, comparadas con el periodo anterior y con el año pasado.",
      },
      {
        title: "Con qué búsquedas se ve",
        body: "Debajo salen las búsquedas con las que apareció la ficha el último mes cerrado, y cuánto cambian frente al mes anterior.",
      },
      {
        title: "También en el informe mensual",
        body: "En los clientes de tipo local, llamadas, cómo llegar, clics a la web y vistas pasan a ser las primeras cifras clave del informe mensual.",
      },
      {
        title: "Para otro cliente",
        body: "Un admin conecta en Ajustes la cuenta de Google que gestiona su ficha y la enlaza en los Ajustes del cliente. Los datos llegan solos cada día.",
      },
    ],
  },
  {
    id: "2026-12-hoja-de-ruta",
    date: "2026-12-17",
    title: "Novedad: la hoja de ruta de cada proyecto",
    intro: "Ahora cada proyecto puede tener su plan con fechas, y ese plan llega solo a la semana de cada uno.",
    module: "projects",
    items: [
      {
        title: "Iniciativas e hitos en un Gantt",
        body: "En la ficha del proyecto, pestaña Tareas, está la tarjeta «Hoja de ruta». Las iniciativas son bloques de trabajo con inicio y fin (barras) y los hitos, fechas que hay que cumplir (rombos). Arrastra una barra para cambiar sus fechas: sus tareas planificadas se mueven con ella.",
      },
      {
        title: "Tareas que se reparten solas",
        body: "Al crear o editar una iniciativa, escribe sus tareas una por línea y se reparten por sus días laborables, sin festivos. Pon @persona para asignarla y (2h) para estimarla.",
      },
      {
        title: "Pegar plan",
        body: "Pega el plan entero en texto (iniciativas, sus tareas con guion y los hitos con ◆). Ves una vista previa y, al confirmar, se crea todo de una vez.",
      },
      {
        title: "En tu Semana",
        body: "Las iniciativas e hitos de los proyectos en marcha salen arriba en Tareas → Semana, y siguen el filtro de persona.",
      },
    ],
    link: { label: "Ir a Proyectos", href: "/projects" },
  },
]

/** El historial que se relee en la campana: todas las que puede leer, la más nueva primero. */
export function readableNews(canRead: (module: string) => boolean, news: AppNews[] = APP_NEWS): AppNews[] {
  return news.filter((n) => !n.module || canRead(n.module))
}

/** Una novedad deja de enseñarse sola al entrar pasado este tiempo (quien llega nuevo no ve el historial). */
export const NEWS_MAX_AGE_DAYS = 30

/**
 * La siguiente novedad que toca enseñar, o null: la MÁS ANTIGUA de las que son
 * posteriores a la última vista, que puede leer y que no tiene más de un mes.
 * Así, si se publican dos seguidas, salen las dos en orden (una al cerrar la otra).
 */
export function pendingNews(
  seen: string | null | undefined,
  canRead: (module: string) => boolean,
  news: AppNews[] = APP_NEWS,
  today?: string,
): AppNews | null {
  const seenIndex = seen ? news.findIndex((n) => n.id === seen) : -1
  const newer = seenIndex === -1 ? news : news.slice(0, seenIndex)
  const oldest = today ? addDays(today, -NEWS_MAX_AGE_DAYS) : null
  const candidates = readableNews(canRead, newer).filter((n) => !oldest || n.date >= oldest)
  return candidates.at(-1) ?? null
}

function addDays(day: string, days: number) {
  const [y, m, d] = day.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
