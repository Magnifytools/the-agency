import { describe, expect, it } from "vitest"
import { phaseHex, previewSpread, spreadDays, weekSpan, workingDays } from "@/lib/roadmap"

// Mismos casos que backend/tests/integration/test_project_roadmap.py: el front predice al servidor.
describe("reparto de tareas de una iniciativa", () => {
  const days = workingDays("2030-03-04", "2030-03-15")

  it("cuenta sólo de lunes a viernes", () => {
    expect(days).toHaveLength(10)
    expect(workingDays("2030-03-08", "2030-03-12")).toEqual(["2030-03-08", "2030-03-11", "2030-03-12"])
  })

  it("reparte uniforme y empieza el primer día", () => {
    expect(spreadDays(days, 2)).toEqual(["2030-03-04", "2030-03-11"])
    expect(spreadDays(days, 4)).toEqual(["2030-03-04", "2030-03-06", "2030-03-11", "2030-03-13"])
    expect(spreadDays(days, 10)).toEqual(days)
    expect(spreadDays(days.slice(0, 2), 5)).toEqual(["2030-03-04", "2030-03-04", "2030-03-04", "2030-03-05", "2030-03-05"])
    expect(spreadDays(days, 0)).toEqual([])
  })

  it("no planifica en el pasado", () => {
    expect(previewSpread("2030-02-01", "2030-03-08", 3, "2030-03-04")).toEqual(["2030-03-04", "2030-03-05", "2030-03-07"])
    expect(previewSpread("2030-01-01", "2030-02-01", 3, "2030-03-04")).toEqual([])
    expect(previewSpread("2030-03-04", null, 3, "2030-03-04")).toEqual([])
  })
})

describe("weekSpan", () => {
  const monday = "2030-03-04"
  it("coloca la iniciativa en las columnas de la semana", () => {
    expect(weekSpan("2030-03-05", "2030-03-07", monday)).toEqual({ col: 1, span: 3, before: false, after: false })
    expect(weekSpan("2030-02-01", "2030-04-01", monday)).toEqual({ col: 0, span: 5, before: true, after: true })
    expect(weekSpan("2030-03-06", "2030-03-06", monday)).toEqual({ col: 2, span: 1, before: false, after: false })
  })
  it("deja fuera lo que no toca la semana laborable", () => {
    expect(weekSpan("2030-03-09", "2030-03-10", monday)).toBeNull()
    expect(weekSpan("2030-02-01", "2030-03-03", monday)).toBeNull()
  })
})

describe("phaseHex", () => {
  it("usa el color elegido o el del estado", () => {
    expect(phaseHex("teal")).toBe("#14B8A6")
    expect(phaseHex(null, "completed")).toBe("#22C55E")
    expect(phaseHex(undefined)).toBe("#94A3B8")
  })
})
