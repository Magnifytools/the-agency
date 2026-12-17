// Novedades de la app: se enseñan UNA vez a cada persona al entrar (la última
// que no ha visto). Lo visto se guarda en `preferences.news_seen` del usuario,
// así que no vuelve a salir en otro navegador. Para anunciar algo, añade una
// entrada AL PRINCIPIO con un `id` nuevo; las anteriores no se vuelven a enseñar.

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

/** La novedad que toca enseñar (la más reciente que puede ver y aún no ha visto), o null. */
export function pendingNews(
  seen: string | null | undefined,
  canRead: (module: string) => boolean,
  news: AppNews[] = APP_NEWS,
): AppNews | null {
  const latest = news.find((n) => !n.module || canRead(n.module))
  if (!latest || latest.id === seen) return null
  // Lo ya visto (o anterior) no vuelve: sólo lo que va antes en la lista.
  const seenIndex = seen ? news.findIndex((n) => n.id === seen) : -1
  const latestIndex = news.indexOf(latest)
  if (seenIndex !== -1 && seenIndex <= latestIndex) return null
  return latest
}
