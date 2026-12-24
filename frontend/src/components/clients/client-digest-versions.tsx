import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"
import { digestsApi } from "@/lib/api"
import { formatCivilDate } from "@/lib/dates"
import { reportLabel } from "@/lib/report-cadence"

const SHOWN = 8
const STATUS: Record<string, string> = { draft: "Borrador", reviewed: "Revisado", sent: "Marcado como enviado" }

/** Últimas versiones de reportes de un cliente, cada una con su enlace al editor. */
export function ClientDigestVersions({ clientId }: { clientId: number }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["digests", "client-versions", clientId],
    queryFn: () => digestsApi.list({ client_id: clientId, limit: SHOWN, offset: 0 }),
  })
  return (
    <section className="space-y-2" aria-label="Reportes del cliente">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Reportes preparados</h3>
        <Link to={`/digests?client_id=${clientId}`} className="text-xs text-brand hover:underline">Ver todos</Link>
      </div>
      {isLoading ? <p role="status" className="text-sm text-muted-foreground">Cargando reportes…</p>
        : isError ? <p role="alert" className="text-sm">No se pudieron cargar los reportes. <button className="underline" onClick={() => refetch()}>Reintentar</button></p>
        : !data?.length ? <p className="text-sm text-muted-foreground">Todavía no hay ninguno.</p>
        : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {data.map((digest) => (
              <li key={digest.id}>
                <Link to={`/digests/${digest.id}/edit`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                  <span>
                    <span className="font-medium">{reportLabel(digest.cadence)}</span>
                    {" · "}{formatCivilDate(digest.period_start, { day: "numeric", month: "short" })} – {formatCivilDate(digest.period_end, { day: "numeric", month: "short", year: "numeric" })}
                  </span>
                  <span className="text-xs text-muted-foreground">{STATUS[digest.status] ?? digest.status} · #{digest.id}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}
