import { describe, expect, it } from "vitest"
import type { ClientSearchFigures, ClientStatusRow } from "@/lib/types"
import {
  initials, linePoints, panelDomain, panelRows, parsePeriod, parseSort, parseTrend, searchRows, sortRows, togglePin, trendCounts,
} from "./client-panel"

const status = (client_id: number, client_name: string) => ({ client_id, client_name }) as ClientStatusRow
const item = (client_id: number, clicks: number, clicks_change_pct: number | null, trend: ClientSearchFigures["trend"], site = `sc-domain:c${client_id}.es`) => ({
  client_id, site_url: site, website: null, stale: false, search: { clicks, clicks_change_pct, trend } as ClientSearchFigures,
})
const rows = panelRows(
  [status(1, "Ávila"), status(2, "Bravo"), status(3, "Cero"), status(4, "Delta")],
  [item(1, 10, -40, "drop_alert"), item(2, 500, 12, "up"), item(4, 90, -7, "down", "https://www.sage.com/es-es/")],
)
const names = (list: typeof rows) => list.map((row) => row.status.client_name)

describe("panel de clientes", () => {
  it("ordena y deja al final a quien no tiene cifra, en los dos sentidos", () => {
    expect(names(sortRows(rows, "drops"))).toEqual(["Ávila", "Delta", "Bravo", "Cero"])
    expect(names(sortRows(rows, "gains"))).toEqual(["Bravo", "Delta", "Ávila", "Cero"])
    expect(names(sortRows(rows, "clicks"))).toEqual(["Bravo", "Delta", "Ávila", "Cero"])
    expect(names(sortRows([...rows].reverse(), "name"))).toEqual(["Ávila", "Bravo", "Cero", "Delta"])
    expect(sortRows(rows, "status")).toBe(rows)
  })
  it("una caída fuerte cuenta como bajada y quien no compara sólo sale en Todos", () => {
    expect(trendCounts(rows)).toEqual({ all: 4, up: 1, stable: 0, down: 2 })
  })
  it("busca por nombre sin acentos y por web", () => {
    expect(names(searchRows(rows, " avila "))).toEqual(["Ávila"])
    expect(names(searchRows(rows, "sage.com"))).toEqual(["Delta"])
    expect(searchRows(rows, "")).toBe(rows)
  })
  it("enseña el dominio de la propiedad o, sin ella, el de la web", () => {
    expect(panelDomain({ site_url: "sc-domain:fit.es", website: null })).toBe("fit.es")
    expect(panelDomain({ site_url: "https://www.sage.com/es-es/", website: null })).toBe("sage.com/es-es")
    expect(panelDomain({ site_url: null, website: "https://www.cool-dreams.com" })).toBe("cool-dreams.com")
    expect(panelDomain({ site_url: null, website: null })).toBeNull()
  })
  it("lee la URL y vuelve al valor por defecto si no lo conoce", () => {
    expect([parsePeriod("7"), parsePeriod("30"), parsePeriod(null)]).toEqual([7, 28, 28])
    expect([parseTrend("down"), parseTrend("x")]).toEqual(["down", "all"])
    expect([parseSort("name"), parseSort("x")]).toEqual(["name", "status"])
  })
  it("pinta la línea desde cero, también sin clics", () => {
    expect(linePoints([0, 5, 10], 100, 60)).toBe("0.0,60.0 50.0,30.0 100.0,0.0")
    expect(linePoints([0, 0], 100, 60)).toBe("0.0,60.0 100.0,60.0")
  })
  it("iniciales y fijados", () => {
    expect([initials("Cigarral de Caravantes"), initials("Sage"), initials("Cool Dreams (demo)")]).toEqual(["CD", "SA", "CD"])
    expect([togglePin([1], 2), togglePin([1, 2], 1)]).toEqual([[1, 2], [2]])
  })
})
