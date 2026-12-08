import { describe, expect, it } from "vitest"
import {
  formatMetricValue, formatRange, formatSpeed, metricDeltaProps, metricsParams, scoreCategory, yesterday,
} from "./metrics"

describe("métricas", () => {
  it("formatea cada unidad", () => {
    expect(formatMetricValue({ unit: "number", value: 1234 })).toBe("1.234")
    expect(formatMetricValue({ unit: "number", value: 12.5 })).toBe("12,5")
    expect(formatMetricValue({ unit: "percent", value: 3.2 })).toBe("3,20 %")
    expect(formatMetricValue({ unit: "position", value: 8 })).toBe("8,0")
    expect(formatMetricValue({ unit: "number", value: null })).toBe("—")
  })

  it("el cambio va en % o en puntos según la unidad", () => {
    expect(metricDeltaProps({ unit: "number", change_kind: "pct" })).toEqual({ suffix: "%", digits: 1 })
    expect(metricDeltaProps({ unit: "percent", change_kind: "points" })).toEqual({ suffix: " pp", digits: 2 })
    expect(metricDeltaProps({ unit: "position", change_kind: "points" })).toEqual({ suffix: "", digits: 1 })
  })

  it("un rango propio incompleto o al revés no se pide", () => {
    expect(metricsParams("28d", "", "")).toEqual({ preset: "28d" })
    expect(metricsParams("custom", "2026-11-01", "")).toBeNull()
    expect(metricsParams("custom", "2026-11-10", "2026-11-01")).toBeNull()
    expect(metricsParams("custom", "2026-11-01", "2026-11-30")).toEqual({ preset: "custom", start: "2026-11-01", end: "2026-11-30" })
  })

  it("rangos legibles", () => {
    expect(formatRange("2026-11-01", "2026-11-30")).toBe("1–30 nov 2026")
    expect(formatRange("2026-10-28", "2026-11-24")).toBe("28 oct – 24 nov 2026")
    expect(formatRange("2025-12-15", "2026-01-11")).toBe("15 dic 2025 – 11 ene 2026")
  })

  it("velocidad: umbrales de Google y unidades", () => {
    expect(scoreCategory(95)).toBe("FAST")
    expect(scoreCategory(50)).toBe("AVERAGE")
    expect(scoreCategory(49)).toBe("SLOW")
    expect(scoreCategory(null)).toBeNull()
    expect(formatSpeed("lcp_ms", 2400)).toBe("2,4 s")
    expect(formatSpeed("inp_ms", 180)).toBe("180 ms")
    expect(formatSpeed("cls", 0.051)).toBe("0,05")
    expect(formatSpeed("cls", undefined)).toBe("—")
  })

  it("ayer", () => {
    expect(yesterday(new Date(2026, 0, 1, 10))).toBe("2025-12-31")
  })
})
