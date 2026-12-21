import { describe, expect, it } from "vitest"
import type { SeoTimelineEvent } from "@/lib/types"
import {
  NOTES_ROW, buildRows, dayNumber, dayString, dropSummary, mondayOf, niceTicks, packTracks, parseRange,
  rollingMean, segmentState, segmentWeeks, xTicks,
} from "./seo-timeline"

function event(overrides: Partial<SeoTimelineEvent>): SeoTimelineEvent {
  return {
    lane: "web", row: null, kind: "manual", id: 1, date: "2026-03-03", end_date: null, title: "Nota",
    author: null, href: null, certainty: "confirmed", severity: null, count: null, ...overrides,
  }
}

describe("días", () => {
  it("va y vuelve sin perder el día y encuentra el lunes", () => {
    expect(dayString(dayNumber("2026-03-03"))).toBe("2026-03-03")
    expect(dayString(mondayOf(dayNumber("2026-03-08")))).toBe("2026-03-02") // domingo → lunes anterior
    expect(dayString(mondayOf(dayNumber("2026-03-02")))).toBe("2026-03-02")
  })

  it("lee el tramo de la URL en cualquier orden y rechaza lo que no son días", () => {
    expect(parseRange("2026-03-03..2026-03-27")).toEqual({ start: "2026-03-03", end: "2026-03-27" })
    expect(parseRange("2026-03-27..2026-03-03")).toEqual({ start: "2026-03-03", end: "2026-03-27" })
    expect(parseRange("2026-02-30..2026-03-03")).toBeNull()
    expect(parseRange("ayer..hoy")).toBeNull()
    expect(parseRange(null)).toBeNull()
  })
})

describe("series", () => {
  it("media de 7 días a partir del séptimo", () => {
    const mean = rollingMean([7, 7, 7, 7, 7, 7, 7, 14])
    expect(mean.slice(0, 6)).toEqual([null, null, null, null, null, null])
    expect(mean[6]).toBe(7)
    expect(mean[7]).toBe(8)
  })

  it("resume el tramo frente a los 28 días anteriores", () => {
    const daily = Array.from({ length: 40 }, (_, i) => ({ date: dayString(dayNumber("2026-02-01") + i), clicks: i < 30 ? 100 : 60 }))
    const summary = dropSummary(daily, { start: dayString(dayNumber("2026-02-01") + 30), end: dayString(dayNumber("2026-02-01") + 39) })
    expect(summary.during).toBe(60)
    expect(summary.previous).toBe(100)
    expect(summary.change).toBeCloseTo(-0.4)
    expect(summary.days).toBe(10)
    expect(summary.previousDays).toBe(28)
  })
})

describe("estado de las secciones", () => {
  it("umbrales acordados: −40 / −15 / +15 %", () => {
    expect(segmentState(-0.4)).toBe("sunk")
    expect(segmentState(-0.39)).toBe("partial")
    expect(segmentState(-0.15)).toBe("partial")
    expect(segmentState(-0.14)).toBe("normal")
    expect(segmentState(0.14)).toBe("normal")
    expect(segmentState(0.15)).toBe("above")
  })

  it("compara cada semana con las 8 anteriores al tramo", () => {
    // 14 semanas desde un lunes: 10 normales (10 al día) y 4 hundidas (5 al día).
    const start = "2026-01-05"
    const clicks = Array.from({ length: 98 }, (_, i) => (i < 70 ? 10 : 5))
    const drop = { start: dayString(dayNumber(start) + 70), end: dayString(dayNumber(start) + 97) }
    const { weeks, baseline } = segmentWeeks(clicks, start, drop)
    expect(baseline).toBe(10)
    expect(weeks).toHaveLength(14)
    expect(weeks.slice(0, 10).every((w) => w.state === "normal")).toBe(true)
    expect(weeks.slice(10).every((w) => w.state === "partial" || w.state === "sunk")).toBe(true)
    expect(weeks[10].change).toBeCloseTo(-0.5)
    expect(weeks[10].state).toBe("sunk")
  })

  it("sin tramo usa las 8 primeras semanas; una semana con menos de 3 días no tiene estado", () => {
    // Empieza un domingo: la primera semana tiene 1 día.
    const clicks = Array.from({ length: 64 }, () => 4)
    const { weeks, baseline } = segmentWeeks(clicks, "2026-01-04", null)
    expect(baseline).toBe(4)
    expect(weeks[0].days).toBe(1)
    expect(weeks[0].state).toBeNull()
    expect(weeks[1].state).toBe("normal")
  })

  it("sin semanas suficientes antes del tramo no hay base", () => {
    const clicks = Array.from({ length: 21 }, () => 4)
    const { baseline, weeks } = segmentWeeks(clicks, "2026-01-05", { start: "2026-01-12", end: "2026-01-20" })
    expect(baseline).toBeNull()
    expect(weeks.every((w) => w.state === null)).toBe(true)
  })

  it("lo normal a cero: con clics está por encima", () => {
    const clicks = [...Array.from({ length: 56 }, () => 0), ...Array.from({ length: 7 }, () => 3)]
    const { weeks } = segmentWeeks(clicks, "2026-01-05", null)
    expect(weeks.at(-1)?.state).toBe("above")
  })
})

describe("filas", () => {
  it("apila lo que se solapa en pistas", () => {
    const { items, tracks } = packTracks([
      event({ id: 1, date: "2026-03-01", end_date: "2026-03-10" }),
      event({ id: 2, date: "2026-03-05" }),
      event({ id: 3, date: "2026-03-20" }),
    ])
    expect(tracks).toBe(2)
    expect(items.map((i) => i.track)).toEqual([0, 1, 0])
  })

  it("ordena por fila, agrupa sub-filas, deja las notas al final y oculta lo vacío", () => {
    const rows = buildRows([
      event({ lane: "tecnico", row: null, id: 1 }),
      event({ lane: "tecnico", row: "Canonical", kind: "web_change", id: "a" }),
      event({ lane: "google", row: "Updates", kind: "google", id: null, title: "core" }),
      event({ lane: "web", id: 2 }),
    ])
    expect(rows.map((r) => [r.lane, r.label])).toEqual([
      ["google", "Updates"], ["web", "Web y plantillas"], ["tecnico", "Canonical"], ["tecnico", NOTES_ROW],
    ])
    expect(buildRows([event({ lane: "web" })], new Set(["web"]))).toEqual([])
  })
})

describe("ejes", () => {
  it("marcas redondas", () => {
    expect(niceTicks(1830)).toEqual([0, 500, 1000, 1500, 2000])
    expect(niceTicks(0)).toEqual([0, 1])
  })

  it("lunes en periodos cortos y meses en los largos", () => {
    const short = xTicks("2026-03-01", "2026-03-31")
    expect(short[0].day).toBe("2026-03-02")
    expect(short.every((t) => new Date(`${t.day}T12:00:00Z`).getUTCDay() === 1)).toBe(true)
    const long = xTicks("2026-01-15", "2026-12-14")
    expect(long[0].day).toBe("2026-02-01")
    expect(long.every((t) => t.day.endsWith("-01"))).toBe(true)
  })
})
