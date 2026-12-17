import { describe, expect, it } from "vitest"
import { endAfter, parsePlan, parseTaskLines, PLAN_LIMITS } from "@/lib/roadmap-plan"

const people = [
  { id: 1, full_name: "Ana García", short_name: "Ana" },
  { id: 2, full_name: "Nacho Pérez", short_name: null },
]

describe("parsePlan", () => {
  it("monta iniciativas, tareas, responsables, estimaciones e hitos", () => {
    const plan = parsePlan([
      "Auditoría técnica (2 semanas) @ana",
      "- Crawl con Screaming Frog (2h)",
      "- Revisar Core Web Vitals @nacho",
      "Migración (15 ene – 15 feb)",
      "  Mapa de redirecciones (30 min)",
      "◆ Lanzamiento 20 feb",
    ].join("\n"), { start: "2027-01-04", people })

    expect(plan.warnings).toEqual([])
    expect(plan.items).toHaveLength(3)
    const [audit, migration, launch] = plan.items
    expect(audit).toMatchObject({
      name: "Auditoría técnica", phase_type: "standard", start_date: "2027-01-04", due_date: "2027-01-15",
      owner_id: 1, color: "blue",
    })
    expect(audit.tasks).toEqual([
      { title: "Crawl con Screaming Frog", assigned_to: null, who: null, estimated_minutes: 120 },
      { title: "Revisar Core Web Vitals", assigned_to: 2, who: "Nacho Pérez", estimated_minutes: null },
    ])
    expect(migration).toMatchObject({ name: "Migración", start_date: "2027-01-15", due_date: "2027-02-15", color: "teal" })
    expect(migration.tasks[0]).toMatchObject({ title: "Mapa de redirecciones", estimated_minutes: 30 })
    expect(launch).toMatchObject({ name: "Lanzamiento", phase_type: "milestone", start_date: "2027-02-20", due_date: "2027-02-20", color: "red" })
  })

  it("sin fechas encadena las iniciativas en laborables y el hito cae al acabar la anterior", () => {
    const plan = parsePlan("Investigación\nContenidos (3 días)\nHito: Entrega", { start: "2026-12-17" })
    const [research, content, milestone] = plan.items
    expect(research).toMatchObject({ start_date: "2026-12-17", due_date: "2026-12-30" })
    expect(research.dates_note).toMatch(/2 semanas/)
    // 31 jue, 1 vie, 4 lun: tres laborables.
    expect(content).toMatchObject({ start_date: "2026-12-31", due_date: "2027-01-04" })
    expect(milestone).toMatchObject({ name: "Entrega", phase_type: "milestone", due_date: "2027-01-04" })
    expect(milestone.dates_note).toMatch(/Contenidos/)
  })

  it("entiende encabezados de markdown, numeración, «hasta» y fechas sin año", () => {
    const plan = parsePlan("## 1. Investigación:\n2) Fase de enlaces hasta 30 ene\nKickoff 10/01 (1 semana)", { start: "2026-12-17" })
    expect(plan.items.map((item) => item.name)).toEqual(["Investigación", "Fase de enlaces", "Kickoff"])
    expect(plan.items[1]).toMatchObject({ start_date: "2026-12-31", due_date: "2027-01-30" })
    expect(plan.items[2]).toMatchObject({ start_date: "2027-01-10", due_date: "2027-01-15" })
  })

  it("avisa de lo que no entiende sin inventar", () => {
    const plan = parsePlan("- Tarea suelta\nSEO local @pepe\n- Ficha de Google", { start: "2027-01-04", people })
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0].owner_id).toBeNull()
    expect(plan.warnings).toEqual([
      "Línea 1: tarea sin iniciativa encima; no se crea",
      "Línea 2: No encuentro a «@pepe» en el equipo: queda sin asignar",
    ])
  })

  it("respeta los límites del servidor", () => {
    const text = Array.from({ length: PLAN_LIMITS.phases + 2 }, (_, i) => `Fase ${i + 1}\n- tarea`).join("\n")
    const plan = parsePlan(text, { start: "2027-01-04" })
    expect(plan.items).toHaveLength(PLAN_LIMITS.phases)
    expect(plan.warnings).toHaveLength(2 + 2)
  })

  it("no se come palabras de los títulos", () => {
    const plan = parsePlan("Fase A\n- Plan B y\n- a\nMigración desde 15/01 hasta 30/01", { start: "2027-01-04" })
    expect(plan.items.map((item) => item.name)).toEqual(["Fase A", "Migración"])
    expect(plan.items[0].tasks.map((t) => t.title)).toEqual(["Plan B y", "a"])
    expect(plan.items[1]).toMatchObject({ start_date: "2027-01-15", due_date: "2027-01-30" })
  })

  it("parseTaskLines lee tareas sueltas", () => {
    expect(parseTaskLines("- Briefing @ana (1h30)\n\nRedactar", people)).toEqual({
      tasks: [
        { title: "Briefing", assigned_to: 1, who: "Ana García", estimated_minutes: 90 },
        { title: "Redactar", assigned_to: null, who: null, estimated_minutes: null },
      ],
      warnings: [],
    })
  })

  it("un plan vacío no crea nada", () => {
    expect(parsePlan("  \n\n", { start: "2027-01-04" })).toEqual({ items: [], warnings: [] })
  })
})

describe("endAfter", () => {
  it("cuenta días laborables, semanas y meses", () => {
    expect(endAfter("2027-01-04", 1, "days")).toBe("2027-01-04")
    expect(endAfter("2027-01-08", 2, "days")).toBe("2027-01-11")
    expect(endAfter("2027-01-04", 1, "weeks")).toBe("2027-01-08")
    expect(endAfter("2027-01-15", 1, "months")).toBe("2027-02-12")
  })
})
