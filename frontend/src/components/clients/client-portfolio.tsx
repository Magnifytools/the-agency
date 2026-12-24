import { useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { LayoutGrid, Search, Table2 } from "lucide-react"
import { useAuth } from "@/context/auth-context"
import { clientStatusApi, usersApi } from "@/lib/api"
import {
  PANEL_PERIODS, PANEL_SORTS, PANEL_TRENDS, panelRows, parsePeriod, parseSort, parseTrend, searchRows, sortRows,
  togglePin, trendCounts, trendGroup, type PanelRow,
} from "@/lib/client-panel"
import { formatInt, formatPosition, formatShare } from "@/lib/seo-control"
import type { ClientCohort } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ClientStatusBadge, ClientStatusReasons, DigestCell, WorkCell } from "@/components/clients/client-status"
import { DeltaBadge } from "@/components/clients/delta-badge"
import { ClientCard, TrendBadge } from "@/components/clients/panel/client-card"
import { NeedsAttention, PanelTotal } from "@/components/clients/panel/panel-summary"

const STALE_TIME = 60_000

/**
 * Cartera: el panel con todos los clientes activos de un vistazo. Suma de todas las
 * webs, lo que necesita atención y una tarjeta (o fila) por cliente. Periodo, filtro,
 * orden y modo viven en la URL; los fijados, en las preferencias de cada persona.
 */
export function ClientPortfolio({ cohort }: { cohort: ClientCohort }) {
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState("")
  const days = parsePeriod(params.get("dias"))
  const trend = parseTrend(params.get("tendencia"))
  const sort = parseSort(params.get("orden"))
  const table = params.get("modo") === "tabla"
  const setParam = (key: string, value: string | null) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value === null) next.delete(key)
    else next.set(key, value)
    return next
  }, { replace: true })

  const { pins, toggle } = usePinnedClients()
  const query = useQuery({
    queryKey: ["client-portfolio", cohort],
    queryFn: () => clientStatusApi.portfolio(cohort),
    staleTime: STALE_TIME,
  })
  const searchQuery = useQuery({
    queryKey: ["client-portfolio", "search", cohort, days],
    queryFn: () => clientStatusApi.searchPanel(cohort, days),
    staleTime: STALE_TIME,
    // Al cambiar de periodo se quedan las cifras anteriores hasta que llegan las nuevas.
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === cohort ? previous : undefined,
  })

  if (query.isLoading) return <p role="status" className="py-8 text-center text-sm text-muted-foreground">Calculando el estado de los clientes…</p>
  if (query.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm text-muted-foreground">
        <span>No se pudo calcular el estado de los clientes.</span>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Reintentar</Button>
      </div>
    )
  }
  const statuses = query.data ?? []
  if (statuses.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No hay clientes activos en este grupo.</p>

  const panel = searchQuery.data
  const found = searchRows(panelRows(statuses, panel?.items), text)
  const counts = trendCounts(found)
  const rows = sortRows(trend === "all" ? found : found.filter((row) => trendGroup(row.item) === trend), sort)
  const pinned = rows.filter((row) => pins.includes(row.status.client_id))
  const rest = rows.filter((row) => !pins.includes(row.status.client_id))
  // Las cifras en pantalla pueden ser aún las del periodo anterior: el texto dice el suyo.
  const shownDays = panel?.days ?? days
  const cards = (list: PanelRow[]) => (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {list.map((row) => (
        <ClientCard key={row.status.client_id} row={row} days={shownDays} searchReady={!!panel}
          pinned={pins.includes(row.status.client_id)} onTogglePin={() => toggle(row.status.client_id)} />
      ))}
    </div>
  )

  return (
    <div className="space-y-5" aria-busy={searchQuery.isFetching}>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Periodo">
        {PANEL_PERIODS.map((period) => (
          <Button key={period.days} type="button" size="sm" variant={days === period.days ? "secondary" : "ghost"} aria-pressed={days === period.days}
            onClick={() => setParam("dias", period.days === 28 ? null : String(period.days))}>{period.label}</Button>
        ))}
        <span className="text-xs text-muted-foreground">frente al periodo anterior</span>
      </div>

      {searchQuery.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm text-muted-foreground">
          <span>No se pudo cargar el tráfico de Google. El resto del panel está al día.</span>
          <Button variant="outline" size="sm" onClick={() => void searchQuery.refetch()}>Reintentar</Button>
        </div>
      )}
      {searchQuery.isLoading && <p role="status" className="text-sm text-muted-foreground">Cargando el tráfico de Google…</p>}
      {panel?.total && <PanelTotal total={panel.total} />}
      <NeedsAttention rows={statuses} />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input type="search" aria-label="Buscar cliente o web" placeholder="Buscar cliente o web" className="pl-9" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Tendencia">
          {PANEL_TRENDS.map((item) => (
            <Button key={item.value} type="button" size="sm" variant={trend === item.value ? "secondary" : "ghost"} aria-pressed={trend === item.value}
              onClick={() => setParam("tendencia", item.value === "all" ? null : item.value)}>
              {item.label} <span className="ml-1 text-muted-foreground">{counts[item.value]}</span>
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <Select aria-label="Ordenar" value={sort} onChange={(event) => setParam("orden", event.target.value === "drops" ? null : event.target.value)}>
            {PANEL_SORTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
          <div className="flex gap-1" role="group" aria-label="Modo">
            <Button type="button" size="sm" variant={table ? "ghost" : "secondary"} aria-pressed={!table} onClick={() => setParam("modo", null)}><LayoutGrid className="mr-1 h-4 w-4" aria-hidden="true" />Tarjetas</Button>
            <Button type="button" size="sm" variant={table ? "secondary" : "ghost"} aria-pressed={table} onClick={() => setParam("modo", "tabla")}><Table2 className="mr-1 h-4 w-4" aria-hidden="true" />Tabla</Button>
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Ningún cliente con ese filtro.</p>
      ) : table ? <PanelTable rows={[...pinned, ...rest]} /> : (
        <>
          {pinned.length > 0 && (
            <section aria-label="Fijados" className="space-y-2 border-b border-border pb-5">
              <h2 className="text-sm font-semibold">Fijados</h2>
              {cards(pinned)}
            </section>
          )}
          {rest.length > 0 && cards(rest)}
        </>
      )}
    </div>
  )
}

/**
 * Clientes fijados por esta persona: se ven al momento y se guardan en sus preferencias.
 * Los guardados van de uno en uno y siempre con la última selección: dos clics seguidos
 * no pueden dejar guardada la lista vieja ni deshacer un cambio posterior.
 */
function usePinnedClients() {
  const { user, refreshUser } = useAuth()
  const saved = user?.preferences?.clients_pinned
  const [local, setLocal] = useState<number[] | null>(null)
  const pins = local ?? saved ?? []
  const latestUser = useRef(user)
  useEffect(() => { latestUser.current = user }, [user])
  // La última selección, también entre dos clics que caben en el mismo pintado.
  const selected = useRef<number[] | null>(null)
  const pending = useRef<number[] | null>(null)
  const confirmed = useRef<number[] | null>(null)
  const saving = useRef(false)

  const save = async () => {
    if (saving.current) return
    saving.current = true
    while (pending.current && latestUser.current) {
      const next = pending.current
      const owner = latestUser.current
      pending.current = null
      try {
        await usersApi.update(owner.id, { preferences: { ...(owner.preferences ?? {}), clients_pinned: next } })
        confirmed.current = next
        await refreshUser().catch(() => undefined)
      } catch {
        // Si ya hay otra selección esperando, manda esa: no se vuelve atrás.
        if (!pending.current) {
          selected.current = confirmed.current
          setLocal(confirmed.current)
          toast.error("No se pudo guardar el cliente fijado.")
        }
      }
    }
    saving.current = false
  }
  const toggle = (clientId: number) => {
    if (!user) return
    confirmed.current ??= saved ?? []
    const next = togglePin(selected.current ?? pins, clientId)
    selected.current = next
    pending.current = next
    setLocal(next)
    void save()
  }
  return { pins, toggle }
}

function PanelTable({ rows }: { rows: PanelRow[] }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Cliente</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Clics</TableHead>
            <TableHead>Impresiones</TableHead>
            <TableHead>CTR</TableHead>
            <TableHead>Posición</TableHead>
            <TableHead>Resumen</TableHead>
            <TableHead>Trabajo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ status, item }) => {
            const search = item?.search
            return (
              <TableRow key={status.client_id} className="align-top">
                <TableCell><Link to={`/clients/${status.client_id}`} className="font-medium text-brand hover:underline">{status.client_name}</Link></TableCell>
                <TableCell className="min-w-56 space-y-1"><ClientStatusBadge status={status.status} /><ClientStatusReasons row={status} limit={3} /></TableCell>
                {search ? <>
                  <TableCell className="space-y-1"><p className="mono">{formatInt(search.clicks)}</p><DeltaBadge value={search.clicks_change_pct} suffix=" %" digits={1} /> <TrendBadge item={item} /></TableCell>
                  <TableCell className="space-y-1"><p className="mono">{formatInt(search.impressions)}</p><DeltaBadge value={search.impressions_change_pct} suffix=" %" digits={0} /></TableCell>
                  <TableCell className="space-y-1"><p className="mono whitespace-nowrap">{formatShare(search.ctr)}</p><DeltaBadge value={search.ctr_change} suffix="" digits={2} /></TableCell>
                  <TableCell className="space-y-1"><p className="mono">{formatPosition(search.position)}</p><DeltaBadge value={search.position_change} invert suffix="" digits={1} /></TableCell>
                </> : <TableCell colSpan={4} className="text-xs text-muted-foreground">Sin cifras de Google</TableCell>}
                <TableCell><DigestCell digests={status.digests} href={`/digests?client_id=${status.client_id}`} /></TableCell>
                <TableCell><WorkCell tasks={status.tasks} month={status.month} /></TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
