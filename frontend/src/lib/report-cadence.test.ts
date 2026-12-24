import { expect, it } from "vitest"
import { cadenceFromParam, lastClosedPeriod, reportsHref } from "./report-cadence"

it("última semana lunes-domingo y último mes cerrados, como el servidor", () => {
  expect(lastClosedPeriod("weekly", "2026-12-24")).toEqual({ start: "2026-12-14", end: "2026-12-20" })
  expect(lastClosedPeriod("weekly", "2026-12-20")).toEqual({ start: "2026-12-07", end: "2026-12-13" })
  expect(lastClosedPeriod("weekly", "2026-12-21")).toEqual({ start: "2026-12-14", end: "2026-12-20" })
  expect(lastClosedPeriod("monthly", "2026-12-24")).toEqual({ start: "2026-11-01", end: "2026-11-30" })
  expect(lastClosedPeriod("monthly", "2027-01-01")).toEqual({ start: "2026-12-01", end: "2026-12-31" })
  expect(lastClosedPeriod("monthly", "2028-03-10")).toEqual({ start: "2028-02-01", end: "2028-02-29" })
})

it("el tipo viaja en la URL", () => {
  expect(reportsHref()).toBe("/digests")
  expect(reportsHref(7, "monthly")).toBe("/digests?client_id=7&tipo=mensual")
  expect(cadenceFromParam("semanal")).toBe("weekly")
  expect(cadenceFromParam("otro")).toBeUndefined()
})
