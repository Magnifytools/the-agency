import { forwardRef, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import type { SeoTimelineEvent, SeoTimelineSegment } from "@/lib/types"
import { formatInt } from "@/lib/seo-control"
import {
  CERTAINTY_LABEL, LANES, SEGMENT_STATE_COLOR, eventKey, SEGMENT_STATE_LABEL, buildRows, dayNumber, dayString,
  formatLongDay, formatShortDay, niceTicks, segmentWeeks, xTicks, type DayRange, type SegmentState,
  type TimelineRow,
} from "@/lib/seo-timeline"
import type { SeoTimelineLane } from "@/lib/types"

const W = 1100
const LEFT = 196
const RIGHT = 56
const PW = W - LEFT - RIGHT
const TOP = 60
const CH = 210
const TRACK = 17
const ROW_PAD = 6
const SEG_ROW = 16
const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
const MUTED = "#64748b"
const GRID = "#e2e8f0"
const INK = "#0f172a"

export interface ChartLine { key: string; label: string; values: (number | null)[]; color: string }

interface Props {
  title: string
  subtitle: string
  days: { date: string; clicks: number; impressions: number }[]
  mean: (number | null)[] | null
  showImpressions: boolean
  lines: ChartLine[]
  segmentsLabel: string
  segments: SeoTimelineSegment[]
  detail: { start: string; end: string } | null
  events: SeoTimelineEvent[]
  hiddenLanes: Set<SeoTimelineLane>
  drop: DayRange | null
  pinned: string | null
  selectedKey: string | null
  sources: string
  onDrop: (range: DayRange) => void
  onPin: (day: string | null) => void
  onSelect: (event: SeoTimelineEvent) => void
}

function eventColor(event: SeoTimelineEvent): { fill: string; stroke: string } {
  switch (event.kind) {
    case "manual": return { fill: "#fef3c7", stroke: "#a16207" }
    case "google": return event.severity === "update"
      ? { fill: "#ede9fe", stroke: "#7c3aed" } : { fill: "#e0f2fe", stroke: "#0284c7" }
    case "task": return { fill: "#d1fae5", stroke: "#059669" }
    default: return event.severity === "critical"
      ? { fill: "#fee2e2", stroke: "#dc2626" } : { fill: "#fef3c7", stroke: "#d97706" }
  }
}

function dash(event: SeoTimelineEvent): string | undefined {
  if (event.certainty === "suspected") return "1.5 2.5"
  if (event.certainty === "since_unknown") return "5 3"
  return undefined
}

function eventLabel(event: SeoTimelineEvent): string {
  const when = event.end_date ? `${formatShortDay(event.date)} – ${formatShortDay(event.end_date)}` : formatShortDay(event.date)
  const certainty = event.kind === "manual" && event.certainty !== "confirmed" ? ` (${CERTAINTY_LABEL[event.certainty]})` : ""
  return `${when}: ${event.title}${certainty}`
}

function truncate(text: string, px: number): string {
  const chars = Math.floor(px / 5.6)
  if (chars < 4) return ""
  return text.length <= chars ? text : `${text.slice(0, chars - 1)}…`
}

/** Gráfica + filas en un único SVG (lo mismo que se descarga). */
export const TimelineChart = forwardRef<SVGSVGElement, Props>(function TimelineChart(props, ref) {
  const {
    title, subtitle, days, mean, showImpressions, lines, segmentsLabel, segments, detail, events, hiddenLanes,
    drop, pinned, selectedKey, sources, onDrop, onPin, onSelect,
  } = props
  const first = days.length ? dayNumber(days[0].date) : 0
  const last = days.length ? dayNumber(days[days.length - 1].date) : 0
  const span = Math.max(1, last - first + 1)
  const x = (n: number) => LEFT + ((n - first) / span) * PW
  const xMid = (n: number) => x(n + 0.5)

  const maxClicks = Math.max(1, ...days.map((d) => d.clicks), ...lines.flatMap((l) => l.values.map((v) => v ?? 0)))
  const yTicks = niceTicks(maxClicks)
  const yMax = yTicks[yTicks.length - 1] || 1
  const y = (v: number) => TOP + CH - (v / yMax) * CH
  const impTicks = niceTicks(Math.max(1, ...days.map((d) => d.impressions)))
  const impMax = impTicks[impTicks.length - 1] || 1
  const yImp = (v: number) => TOP + CH - (v / impMax) * CH

  const path = (values: (number | null)[], scale: (v: number) => number) => {
    let d = ""
    let open = false
    values.forEach((v, i) => {
      if (v == null) { open = false; return }
      d += `${open ? "L" : "M"}${xMid(first + i).toFixed(1)},${scale(v).toFixed(1)}`
      open = true
    })
    return d
  }

  // Secciones: estado por semana.
  const segmentRows = useMemo(() => detail
    ? segments.map((segment) => ({ segment, ...segmentWeeks(segment.clicks, detail.start, drop) }))
    : [], [segments, detail, drop])
  const rows: TimelineRow[] = useMemo(() => buildRows(events, hiddenLanes), [events, hiddenLanes])

  // Alturas.
  const axisY = TOP + CH
  let cursor = axisY + 30
  const segTop = cursor
  if (segmentRows.length) cursor += 18 + segmentRows.length * SEG_ROW + ROW_PAD
  const rowLayout: { row: TimelineRow; top: number; height: number; laneTitle: string | null }[] = []
  let lastLane: SeoTimelineLane | null = null
  for (const row of rows) {
    const laneRows = rows.filter((r) => r.lane === row.lane)
    let laneTitle: string | null = null
    if (row.lane !== lastLane && laneRows.length > 1) {
      laneTitle = LANES.find((l) => l.id === row.lane)?.label ?? row.lane
      cursor += 16
    }
    const height = row.tracks * TRACK + ROW_PAD
    rowLayout.push({ row, top: cursor, height, laneTitle })
    cursor += height
    lastLane = row.lane
  }
  const lanesBottom = cursor
  const footerTop = lanesBottom + 26
  const H = footerTop + 50
  const ticks = xTicks(days[0]?.date ?? dayString(first), days[days.length - 1]?.date ?? dayString(last))

  // Interacción: arrastrar marca el tramo; un clic fija el día.
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number; startX: number } | null>(null)
  const dayAt = (clientX: number): number | null => {
    const svg = svgRef.current
    if (!svg) return null
    const rect = svg.getBoundingClientRect()
    if (!rect.width) return null
    const vx = ((clientX - rect.left) / rect.width) * W
    if (vx < LEFT || vx > LEFT + PW) return null
    return Math.min(last, Math.max(first, first + Math.floor(((vx - LEFT) / PW) * span)))
  }
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest("[data-event]")) return
    const n = dayAt(e.clientX)
    if (n == null) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setDrag({ from: n, to: n, startX: e.clientX })
  }
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const n = dayAt(e.clientX)
    setHover(n)
    if (drag && n != null) setDrag({ ...drag, to: n })
  }
  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag) return
    // El día final sale del propio soltar: un arrastre rápido puede no traer movimientos intermedios.
    const to = dayAt(e.clientX) ?? drag.to
    const moved = Math.abs(e.clientX - drag.startX) > 4 && drag.from !== to
    if (moved) {
      const [a, b] = drag.from <= to ? [drag.from, to] : [to, drag.from]
      onDrop({ start: dayString(a), end: dayString(b) })
    } else {
      onPin(dayString(drag.from))
    }
    setDrag(null)
  }
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.target !== e.currentTarget) return
    const current = pinned ? dayNumber(pinned) : last
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault()
      const step = (e.shiftKey ? 7 : 1) * (e.key === "ArrowLeft" ? -1 : 1)
      onPin(dayString(Math.min(last, Math.max(first, current + step))))
    } else if (e.key === "Escape" && pinned) {
      onPin(null)
    }
  }

  const band = drag && drag.from !== drag.to
    ? { a: Math.min(drag.from, drag.to), b: Math.max(drag.from, drag.to) }
    : drop ? { a: dayNumber(drop.start), b: dayNumber(drop.end) } : null
  const pinnedN = pinned ? dayNumber(pinned) : null
  const hoverRow = hover != null ? days[hover - first] : null

  return (
    <div className="relative">
      <svg
        ref={(node) => {
          svgRef.current = node
          if (typeof ref === "function") ref(node)
          else if (ref) ref.current = node
        }}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${title}. ${subtitle}. Usa las flechas para moverte por los días.`}
        tabIndex={0}
        className="block min-w-[900px] select-none touch-none rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        fontFamily={FONT}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
      >
        <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
        <text x={16} y={24} fontSize={15} fontWeight={700} fill={INK}>{title}</text>
        <text x={16} y={42} fontSize={11} fill={MUTED}>{subtitle}</text>

        {/* Tramo marcado */}
        {band && (
          <rect x={x(band.a)} y={TOP - 6} width={Math.max(1, x(band.b + 1) - x(band.a))} height={lanesBottom - TOP + 6}
            fill="#64748b" opacity={0.13} />
        )}
        {band && (
          <text x={(x(band.a) + x(band.b + 1)) / 2} y={TOP - 10} fontSize={10} textAnchor="middle" fill={MUTED}>
            {`Tramo ${formatShortDay(dayString(band.a))} – ${formatShortDay(dayString(band.b))}`}
          </text>
        )}

        {/* Eje Y y cuadrícula */}
        <text x={16} y={TOP + 4} fontSize={11} fontWeight={600} fill={INK}>Clics al día</text>
        <text x={16} y={TOP + 18} fontSize={10} fill={MUTED}>Search Console</text>
        {mean && <text x={16} y={TOP + 32} fontSize={10} fill={MUTED}>— media de 7 días</text>}
        {yTicks.map((t) => (
          <g key={`y${t}`}>
            <line x1={LEFT} x2={LEFT + PW} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
            <text x={LEFT - 6} y={y(t) + 3} fontSize={9.5} textAnchor="end" fill={MUTED}>{formatInt(t)}</text>
          </g>
        ))}
        {showImpressions && impTicks.map((t) => (
          <text key={`i${t}`} x={LEFT + PW + 6} y={yImp(t) + 3} fontSize={9.5} fill="#94a3b8">{formatInt(t)}</text>
        ))}

        {/* Líneas */}
        {showImpressions && (
          <path d={path(days.map((d) => d.impressions), yImp)} fill="none" stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 2" />
        )}
        <path d={path(days.map((d) => d.clicks), y)} fill="none" stroke={mean ? "#94a3b8" : INK} strokeWidth={mean ? 1 : 1.5} />
        {mean && <path d={path(mean, y)} fill="none" stroke={INK} strokeWidth={2} />}
        {lines.map((line) => (
          <path key={line.key} d={path(line.values, y)} fill="none" stroke={line.color} strokeWidth={1.6} />
        ))}

        {/* Eje X */}
        <line x1={LEFT} x2={LEFT + PW} y1={axisY} y2={axisY} stroke="#cbd5e1" />
        {ticks.map((t) => (
          <g key={`x${t.day}`}>
            <line x1={x(dayNumber(t.day))} x2={x(dayNumber(t.day))} y1={TOP} y2={lanesBottom} stroke={GRID}
              strokeDasharray={t.major ? undefined : "2 3"} />
            <text x={x(dayNumber(t.day))} y={axisY + 14} fontSize={9.5} textAnchor="middle" fill={MUTED}
              fontWeight={t.major ? 600 : 400}>{t.label}</text>
          </g>
        ))}

        {/* Secciones o grupos */}
        {segmentRows.length > 0 && (
          <g>
            <text x={16} y={segTop + 11} fontSize={11} fontWeight={600} fill={INK}>{segmentsLabel}</text>
            {detail && (
              <text x={LEFT} y={segTop + 11} fontSize={9.5} fill={MUTED}>
                {`Frente a su semana normal · detalle desde el ${formatShortDay(detail.start)}`}
              </text>
            )}
            {segmentRows.map(({ segment, weeks, baseline }, i) => {
              const rowY = segTop + 18 + i * SEG_ROW
              return (
                <g key={segment.key}>
                  <text x={28} y={rowY + 10} fontSize={10} fill={INK}>{truncate(segment.label, LEFT - 40)}</text>
                  {baseline == null && (
                    <text x={LEFT + 4} y={rowY + 10} fontSize={9.5} fill={MUTED}>Sin semanas suficientes para saber qué es lo normal</text>
                  )}
                  {weeks.map((week) => {
                    if (!week.state) return null
                    const a = Math.max(first, dayNumber(week.start))
                    const b = Math.min(last, dayNumber(week.start) + 6)
                    const pct = week.change == null ? "" : ` (${week.change > 0 ? "+" : ""}${Math.round(week.change * 100)} %)`
                    return (
                      <rect key={week.start} x={x(a) + 0.5} y={rowY + 2} width={Math.max(1, x(b + 1) - x(a) - 1)} height={10} rx={2}
                        fill={SEGMENT_STATE_COLOR[week.state]} opacity={0.85}>
                        <title>{`${segment.label} · semana del ${formatShortDay(week.start)}: ${SEGMENT_STATE_LABEL[week.state]}${pct}`}</title>
                      </rect>
                    )
                  })}
                </g>
              )
            })}
          </g>
        )}

        {/* Filas de sucesos */}
        {rowLayout.map(({ row, top, height, laneTitle }) => {
          const hint = LANES.find((l) => l.id === row.lane)?.hint
          const indented = rows.filter((r) => r.lane === row.lane).length > 1
          return (
            <g key={`${row.lane}-${row.label}`}>
              {laneTitle && <text x={16} y={top - 4} fontSize={11} fontWeight={600} fill={INK}>{laneTitle}</text>}
              <line x1={16} x2={LEFT + PW} y1={top + height} y2={top + height} stroke="#f1f5f9" />
              <text x={indented ? 28 : 16} y={top + 12} fontSize={indented ? 10 : 11} fontWeight={indented ? 400 : 600} fill={INK}>
                {truncate(row.label, LEFT - (indented ? 36 : 24))}
              </text>
              {!indented && hint && <text x={16} y={top + 24} fontSize={9} fill={MUTED}>{hint}</text>}
              {row.items.map((item, idx) => {
                const { event } = item
                const color = eventColor(event)
                const cy = top + 4 + item.track * TRACK + 6
                const key = eventKey(event)
                const selected = key === selectedKey
                const a = Math.max(item.start, first)
                const b = Math.min(item.end, last)
                const isBar = item.end > item.start
                const startX = isBar ? x(a) : xMid(item.start)
                const endX = isBar ? x(b + 1) : xMid(item.start)
                const next = row.items.slice(idx + 1).find((other) => other.track === item.track)
                const room = (next ? (next.start > first ? x(next.start) : LEFT) : LEFT + PW) - endX - 10
                const labelText = truncate(event.title, room)
                const select = () => onSelect(event)
                return (
                  <g key={key} data-event="" role="button" tabIndex={0} aria-label={eventLabel(event)}
                    className="cursor-pointer focus-visible:outline-none" onClick={select}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select() } }}>
                    <title>{eventLabel(event)}</title>
                    {event.certainty === "since_unknown" && (
                      <g>
                        <line x1={Math.max(LEFT, startX - 46)} x2={startX} y1={cy} y2={cy} stroke={color.stroke} strokeDasharray="3 3" />
                        <text x={Math.max(LEFT, startX - 46) - 2} y={cy + 3} fontSize={9} textAnchor="end" fill={color.stroke}>?</text>
                      </g>
                    )}
                    {isBar ? (
                      <rect x={startX} y={cy - 5} width={Math.max(2, endX - startX)} height={10} rx={3} fill={color.fill}
                        stroke={selected ? INK : color.stroke} strokeWidth={selected ? 2 : 1.2} strokeDasharray={selected ? undefined : dash(event)} />
                    ) : (
                      <path d={`M${startX},${cy - 5.5}L${startX + 5.5},${cy}L${startX},${cy + 5.5}L${startX - 5.5},${cy}Z`}
                        fill={color.fill} stroke={selected ? INK : color.stroke} strokeWidth={selected ? 2 : 1.2}
                        strokeDasharray={selected ? undefined : dash(event)} />
                    )}
                    {event.count && event.count > 1 ? (
                      <text x={startX} y={cy + 3} fontSize={7.5} textAnchor="middle" fontWeight={700} fill={color.stroke}>{event.count}</text>
                    ) : null}
                    {labelText && (
                      <text x={endX + 8} y={cy + 3.5} fontSize={9.5} fill="#334155">{labelText}</text>
                    )}
                  </g>
                )
              })}
            </g>
          )
        })}

        {/* Día fijado y cursor */}
        {pinnedN != null && pinnedN >= first && pinnedN <= last && (
          <line x1={xMid(pinnedN)} x2={xMid(pinnedN)} y1={TOP - 4} y2={lanesBottom} stroke="#ca8a04" strokeWidth={1.5} />
        )}
        {hover != null && !drag && (
          <line data-export="skip" x1={xMid(hover)} x2={xMid(hover)} y1={TOP - 4} y2={lanesBottom} stroke="#94a3b8" strokeWidth={1} />
        )}

        {/* Leyenda y fuentes */}
        <g transform={`translate(16, ${footerTop})`}>
          {(Object.keys(SEGMENT_STATE_COLOR) as SegmentState[]).filter(() => segmentRows.length > 0).map((state, i) => (
            <g key={state} transform={`translate(${i * 150}, 0)`}>
              <rect width={12} height={8} y={-7} rx={2} fill={SEGMENT_STATE_COLOR[state]} opacity={0.85} />
              <text x={17} fontSize={9.5} fill={MUTED}>{SEGMENT_STATE_LABEL[state]}</text>
            </g>
          ))}
          <g transform={`translate(${segmentRows.length ? 620 : 0}, 0)`}>
            <line x1={0} x2={18} y1={-3} y2={-3} stroke={INK} strokeWidth={1.2} />
            <text x={22} fontSize={9.5} fill={MUTED}>comprobado</text>
            <line x1={92} x2={110} y1={-3} y2={-3} stroke={INK} strokeWidth={1.2} strokeDasharray="1.5 2.5" />
            <text x={114} fontSize={9.5} fill={MUTED}>sospecha</text>
            <line x1={172} x2={190} y1={-3} y2={-3} stroke={INK} strokeWidth={1.2} strokeDasharray="5 3" />
            <text x={194} fontSize={9.5} fill={MUTED}>no se sabe desde cuándo</text>
          </g>
          <text y={20} fontSize={9} fill={MUTED}>{sources}</text>
        </g>
      </svg>

      {hover != null && hoverRow && !drag && (
        <div
          className="pointer-events-none absolute top-14 z-10 max-w-xs rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg"
          style={(xMid(hover) / W) > 0.62 ? { right: `${(1 - xMid(hover) / W) * 100 + 1}%` } : { left: `${(xMid(hover) / W) * 100 + 1}%` }}
        >
          <p className="font-semibold">{formatLongDay(hoverRow.date)}</p>
          <p className="mono">{formatInt(hoverRow.clicks)} clics{mean?.[hover - first] != null ? ` · media ${formatInt(Math.round(mean[hover - first] as number))}` : ""}</p>
          {lines.map((line) => line.values[hover - first] != null && (
            <p key={line.key} style={{ color: line.color }}>{line.label}: {formatInt(line.values[hover - first] as number)}</p>
          ))}
          {events.filter((e) => {
            const a = dayNumber(e.date)
            const b = e.end_date ? dayNumber(e.end_date) : a
            return hover >= a && hover <= b
          }).slice(0, 4).map((e) => (
            <p key={eventKey(e)} className="mt-1 text-muted-foreground">· {e.title}</p>
          ))}
        </div>
      )}
    </div>
  )
})
