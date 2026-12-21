import { useMemo, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { Download, RefreshCw, X } from "lucide-react"
import { toast } from "sonner"
import { clientSeoApi } from "@/lib/api"
import { clientSeoKeys } from "@/lib/query-keys"
import type { SeoControlStatus, SeoTimelineEvent, SeoTimelineLane } from "@/lib/types"
import { formatInt, seoStatusMessage } from "@/lib/seo-control"
import {
  CERTAINTY_LABEL, LANES, LINE_COLORS, MAX_LINES, eventKey, NOTE_LANES, PERIODS, alignSegment, dayNumber, dropSummary,
  formatLongDay, formatRangeParam, formatShortDay, isDay, lanesWithEvents, parseRange, rollingMean,
  segmentWeeks, SEGMENT_STATE_LABEL, type DayRange, type TimelinePeriod,
} from "@/lib/seo-timeline"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { TimelineChart, type ChartLine } from "./timeline-chart"
import { TimelineNoteDialog, type NoteDraft } from "./timeline-note-dialog"
import { downloadPng, downloadSvg, timelineFilename } from "./export-timeline"

const STALE_TIME = 10 * 60_000

interface Props {
  clientId: number
  clientName: string
  canWrite: boolean
}

const SOURCES = "Fuentes: clics de Search Console (datos finales) · updates e incidencias del Search Status Dashboard de Google · caídas, cambios de la web, tareas y notas de The Agency."

/**
 * Cronograma de causas: los clics diarios y, debajo y en las mismas fechas,
 * lo que pasó. Arrastrar sobre la gráfica marca el tramo de la caída (va en la
 * URL: `caida=`); un clic fija un día.
 */
export function SeoTimelineView({ clientId, clientName, canWrite }: Props) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const periodParam = Number(params.get("periodo"))
  const period: TimelinePeriod | "custom" = (params.get("desde") && params.get("hasta")) || params.get("periodo") === "rango"
    ? "custom" : (PERIODS as readonly number[]).includes(periodParam) ? periodParam as TimelinePeriod : 6
  const from = isDay(params.get("desde")) ? params.get("desde")! : null
  const to = isDay(params.get("hasta")) ? params.get("hasta")! : null
  const drop = parseRange(params.get("caida"))
  const update = (patch: Record<string, string | null>) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    for (const [key, value] of Object.entries(patch)) {
      if (value == null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true })

  const query = period === "custom" && from && to ? { from, to } : { months: period === "custom" ? 6 : period }
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: clientSeoKeys.timeline(clientId, query),
    queryFn: () => clientSeoApi.timeline(clientId, query),
    staleTime: STALE_TIME,
  })

  const [showMean, setShowMean] = useState(true)
  const [showImpressions, setShowImpressions] = useState(false)
  const [segmentKind, setSegmentKind] = useState<"sections" | "groups">("sections")
  const [lineKeys, setLineKeys] = useState<string[]>([])
  const [hiddenLanes, setHiddenLanes] = useState<Set<SeoTimelineLane>>(new Set())
  const [pinned, setPinned] = useState<string | null>(null)
  const [selected, setSelected] = useState<SeoTimelineEvent | null>(null)
  const [note, setNote] = useState<NoteDraft | null>(null)
  const [customFrom, setCustomFrom] = useState(from ?? "")
  const [customTo, setCustomTo] = useState(to ?? "")
  const svgRef = useRef<SVGSVGElement>(null)

  const days = useMemo(() => data?.daily ?? [], [data])
  const mean = useMemo(() => showMean ? rollingMean(days.map((d) => d.clicks)) : null, [days, showMean])
  const segments = useMemo(() => (segmentKind === "groups" ? data?.groups : data?.sections) ?? [], [data, segmentKind])
  const lines: ChartLine[] = useMemo(() => {
    if (!data?.detail) return []
    const dates = days.map((d) => d.date)
    return lineKeys.map((key, i) => {
      const segment = segments.find((s) => s.key === key)
      return segment ? { key, label: segment.label, values: alignSegment(segment, data.detail!.start, dates), color: LINE_COLORS[i % LINE_COLORS.length] } : null
    }).filter((line): line is ChartLine => line != null)
  }, [data, days, lineKeys, segments])
  const events = useMemo(() => data?.events ?? [], [data])
  const presentLanes = useMemo(() => lanesWithEvents(events), [events])

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1 bg-muted/30 p-1 rounded-lg border border-border" role="group" aria-label="Periodo">
        {PERIODS.map((value) => (
          <Button key={value} size="sm" variant={period === value ? "default" : "ghost"} className="h-7 text-xs"
            aria-pressed={period === value}
            onClick={() => update({ periodo: String(value), desde: null, hasta: null })}>
            {value} meses
          </Button>
        ))}
        <Button size="sm" variant={period === "custom" ? "default" : "ghost"} className="h-7 text-xs" aria-pressed={period === "custom"}
          onClick={() => { if (period !== "custom") { setCustomFrom(data?.range?.start ?? ""); setCustomTo(data?.range?.end ?? "") } update({ periodo: "rango" }) }}>
          Rango
        </Button>
      </div>
      {period === "custom" && (
        <form className="flex items-center gap-1" onSubmit={(e) => {
          e.preventDefault()
          if (isDay(customFrom) && isDay(customTo) && customFrom <= customTo) update({ desde: customFrom, hasta: customTo })
        }}>
          <Input type="date" aria-label="Desde" className="h-8 w-36" value={customFrom} max={data?.data_end} onChange={(e) => setCustomFrom(e.target.value)} />
          <Input type="date" aria-label="Hasta" className="h-8 w-36" value={customTo} max={data?.data_end} onChange={(e) => setCustomTo(e.target.value)} />
          <Button type="submit" size="sm" variant="secondary" className="h-8" disabled={!customFrom || !customTo || customFrom > customTo}>Ver</Button>
        </form>
      )}
    </div>
  )

  if (isLoading) return <div className="space-y-3">{header}<Skeleton className="h-[480px] w-full" /></div>
  if (isError || !data) {
    return (
      <div className="space-y-3">
        {header}
        <Card><CardContent className="py-8 text-center space-y-3">
          <p className="text-sm text-muted-foreground">No se pudo cargar el cronograma.</p>
          <Button size="sm" variant="ghost" onClick={() => void refetch()}><RefreshCw className="h-4 w-4 mr-1" /> Reintentar</Button>
        </CardContent></Card>
      </div>
    )
  }
  if (data.status !== "ok" || !data.range) {
    return (
      <div className="space-y-3">
        {header}
        <Card><CardContent className="py-8 text-center">
          <p className="text-sm text-muted-foreground">{seoStatusMessage(data.status as Exclude<SeoControlStatus, "ok">, data.error_code ?? null)}</p>
        </CardContent></Card>
      </div>
    )
  }

  const range = data.range
  const title = `${clientName}: clics de Google y lo que pasó`
  const subtitle = `Del ${formatShortDay(range.start)} al ${formatLongDay(range.end)}${data.site_url ? ` · ${data.site_url}` : ""}`
  const dropInRange = drop && dayNumber(drop.end) >= dayNumber(range.start) && dayNumber(drop.start) <= dayNumber(range.end) ? drop : null
  const summary = dropInRange ? dropSummary(days, dropInRange) : null
  const pinnedRow = pinned ? days.find((d) => d.date === pinned) : null
  const pinnedEvents = pinned ? events.filter((e) => {
    const n = dayNumber(pinned)
    return n >= dayNumber(e.date) && n <= dayNumber(e.end_date ?? e.date)
  }) : []
  const toggleLine = (key: string) => setLineKeys((keys) => keys.includes(key)
    ? keys.filter((k) => k !== key)
    : keys.length >= MAX_LINES ? keys : [...keys, key])
  const toggleLane = (lane: SeoTimelineLane) => setHiddenLanes((current) => {
    const next = new Set(current)
    if (next.has(lane)) next.delete(lane); else next.add(lane)
    return next
  })
  const openEvent = (event: SeoTimelineEvent) => {
    if (!event.href) return
    if (event.href.startsWith("http")) window.open(event.href, "_blank", "noopener,noreferrer")
    else navigate(event.href)
  }
  const editNote = (event: SeoTimelineEvent) => {
    if (typeof event.id !== "number") return
    setNote({ id: event.id, date: event.date, end_date: event.end_date, text: event.title,
      lane: (NOTE_LANES.some((l) => l.id === event.lane) ? event.lane : "web") as NoteDraft["lane"], certainty: event.certainty })
  }
  const newNote = (day: string) => setNote({ date: day, end_date: null, text: "", lane: "web", certainty: "confirmed" })
  const filename = timelineFilename(clientName, range.start, range.end)
  const exportAs = async (format: "png" | "svg") => {
    if (!svgRef.current) return
    try {
      if (format === "svg") downloadSvg(svgRef.current, filename)
      else await downloadPng(svgRef.current, filename)
    } catch {
      toast.error("No se pudo preparar la imagen")
    }
  }
  const weekState = (key: string) => {
    if (!pinned || !data.detail) return null
    const segment = segments.find((s) => s.key === key)
    if (!segment) return null
    const { weeks } = segmentWeeks(segment.clicks, data.detail.start, dropInRange)
    const n = dayNumber(pinned)
    return weeks.find((w) => n >= dayNumber(w.start) && n <= dayNumber(w.start) + 6)?.state ?? null
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {header}
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" className="h-8" onClick={() => void exportAs("png")}><Download className="h-3.5 w-3.5 mr-1" /> PNG</Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => void exportAs("svg")}><Download className="h-3.5 w-3.5 mr-1" /> SVG</Button>
        </div>
      </div>

      <Card>
        <CardContent className="pt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showMean} onChange={(e) => setShowMean(e.target.checked)} /> Media de 7 días
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showImpressions} onChange={(e) => setShowImpressions(e.target.checked)} /> Impresiones
            </label>
            {data.has_groups && (
              <div className="flex items-center gap-1" role="group" aria-label="Filas de páginas">
                {(["sections", "groups"] as const).map((kind) => (
                  <Button key={kind} size="sm" variant={segmentKind === kind ? "secondary" : "ghost"} className="h-7 text-xs"
                    aria-pressed={segmentKind === kind} onClick={() => { setSegmentKind(kind); setLineKeys([]) }}>
                    {kind === "sections" ? "Secciones" : "Grupos de URL"}
                  </Button>
                ))}
              </div>
            )}
            {presentLanes.length > 0 && (
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filas visibles">
                <span className="text-muted-foreground">Filas:</span>
                {presentLanes.map((lane) => (
                  <Button key={lane} size="sm" variant={hiddenLanes.has(lane) ? "ghost" : "secondary"} className="h-6 px-2 text-[11px]"
                    aria-pressed={!hiddenLanes.has(lane)} onClick={() => toggleLane(lane)}>
                    {LANES.find((l) => l.id === lane)?.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
          {segments.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 text-xs" role="group" aria-label="Líneas en la gráfica">
              <span className="text-muted-foreground">Ver en la gráfica (hasta {MAX_LINES}):</span>
              {segments.map((segment) => {
                const index = lineKeys.indexOf(segment.key)
                const on = index >= 0
                return (
                  <button key={segment.key} type="button" aria-pressed={on}
                    disabled={!on && lineKeys.length >= MAX_LINES}
                    onClick={() => toggleLine(segment.key)}
                    className="rounded-full border px-2 py-0.5 transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    style={on ? { borderColor: LINE_COLORS[index], color: LINE_COLORS[index] } : undefined}>
                    {segment.label}
                  </button>
                )
              })}
            </div>
          )}

          <div className="overflow-x-auto">
            <TimelineChart
              ref={svgRef}
              title={title}
              subtitle={subtitle}
              days={days}
              mean={mean}
              showImpressions={showImpressions}
              lines={lines}
              segmentsLabel={segmentKind === "groups" ? "Grupos de URL" : "Secciones"}
              segments={segments}
              detail={data.detail ?? null}
              events={events}
              hiddenLanes={hiddenLanes}
              drop={dropInRange}
              pinned={pinned}
              selectedKey={selected ? eventKey(selected) : null}
              sources={SOURCES}
              onDrop={(next: DayRange) => update({ caida: formatRangeParam(next) })}
              onPin={(day) => { setPinned(day); setSelected(null) }}
              onSelect={(event) => { setSelected(event); setPinned(null) }}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            Arrastra sobre la gráfica para marcar el tramo de la caída; haz clic en un día para ver qué pasó{canWrite ? " o añadir una nota" : ""}. Con el foco en la gráfica, las flechas mueven el día.
          </p>
        </CardContent>
      </Card>

      {summary && dropInRange && (
        <Card><CardContent className="py-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-medium">Tramo marcado: {formatShortDay(dropInRange.start)} – {formatShortDay(dropInRange.end)} ({summary.days} días)</span>
          {summary.during != null && (
            <span className="text-muted-foreground">
              {formatInt(Math.round(summary.during))} clics al día
              {summary.previous != null && ` frente a ${formatInt(Math.round(summary.previous))} en los ${summary.previousDays} días anteriores`}
              {summary.change != null && ` (${summary.change > 0 ? "+" : ""}${Math.round(summary.change * 100)} %)`}
            </span>
          )}
          <span className="text-xs text-muted-foreground">Las secciones se comparan con sus 8 semanas anteriores al tramo.</span>
          <Button size="sm" variant="ghost" className="h-7 ml-auto" onClick={() => update({ caida: null })}><X className="h-3.5 w-3.5 mr-1" /> Quitar tramo</Button>
        </CardContent></Card>
      )}

      {selected && (
        <Card><CardContent className="py-3 space-y-1 text-sm">
          <div className="flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <p className="font-medium break-words">{selected.title}</p>
              <p className="text-xs text-muted-foreground">
                {selected.end_date ? `${formatLongDay(selected.date)} – ${formatLongDay(selected.end_date)}` : formatLongDay(selected.date)}
                {` · ${LANES.find((l) => l.id === selected.lane)?.label ?? selected.lane}`}
                {selected.row ? ` · ${selected.row}` : ""}
                {selected.kind === "manual" ? ` · ${CERTAINTY_LABEL[selected.certainty]}` : ""}
                {selected.author ? ` · ${selected.author}` : ""}
              </p>
            </div>
            {selected.href && <Button size="sm" variant="outline" className="h-7" onClick={() => openEvent(selected)}>Abrir</Button>}
            {selected.kind === "manual" && canWrite && <Button size="sm" variant="outline" className="h-7" onClick={() => editNote(selected)}>Editar</Button>}
            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Cerrar" onClick={() => setSelected(null)}><X className="h-3.5 w-3.5" /></Button>
          </div>
        </CardContent></Card>
      )}

      {pinned && (
        <Card><CardContent className="py-3 space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{formatLongDay(pinned)}</p>
            {pinnedRow && <span className="mono text-muted-foreground">{formatInt(pinnedRow.clicks)} clics · {formatInt(pinnedRow.impressions)} impresiones</span>}
            <div className="ml-auto flex items-center gap-1">
              {canWrite && <Button size="sm" className="h-7" onClick={() => newNote(pinned)}>Añadir nota este día</Button>}
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Cerrar" onClick={() => setPinned(null)}><X className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
          {lineKeys.length === 0 && segments.length > 0 && data.detail && (
            <p className="text-xs text-muted-foreground">
              {segments.slice(0, 4).map((s) => {
                const state = weekState(s.key)
                return state ? `${s.label}: ${SEGMENT_STATE_LABEL[state].toLowerCase()}` : null
              }).filter(Boolean).join(" · ")}
            </p>
          )}
          {pinnedEvents.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nada anotado ni detectado ese día.</p>
          ) : (
            <ul className="space-y-1">
              {pinnedEvents.map((event) => (
                <li key={eventKey(event)}>
                  <button type="button" className="text-left hover:underline" onClick={() => { setSelected(event); setPinned(null) }}>
                    {event.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent></Card>
      )}

      <ul className="text-[11px] text-muted-foreground space-y-0.5">
        <li>Las secciones y los grupos sólo tienen los últimos 120 días (el detalle por página que guardamos de Search Console).</li>
        <li>Search Console cuenta los días en hora del Pacífico y los sucesos van en hora de Madrid: puede haber un día de desfase de madrugada.</li>
        <li>Cambios de la web: sólo de las URLs vigiladas y desde que se activó la vigilancia. De robots.txt sólo guardamos el último cambio. Las tareas salen el día que se cerraron, que no siempre es el día que se publicó.</li>
        {data.sources && !data.sources.web && <li>Sin permiso de Webs no salen las caídas ni los cambios de la web.</li>}
        {data.sources && !data.sources.tasks && <li>Sin permiso de Tareas no salen las tareas.</li>}
        {data.google_available === false && <li>No se pudo consultar el panel de estado de Google: faltan sus updates.</li>}
        {data.truncated && <li>Hay demasiados sucesos de algún tipo en el periodo: se enseñan los primeros 300.</li>}
        {data.groups_error && <li>Las reglas de los grupos tardan demasiado: revísalas en <Link className="underline" to={`/clients/${clientId}?tab=ajustes`}>Configuración</Link>.</li>}
      </ul>

      <TimelineNoteDialog clientId={clientId} draft={note} maxDate={new Date().toLocaleDateString("sv-SE")} onClose={() => setNote(null)} />
    </div>
  )
}
