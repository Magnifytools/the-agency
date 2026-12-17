import { fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it } from "vitest"
import type { RoadmapItem } from "@/lib/types"
import { WeekRoadmapStrip } from "./week-roadmap-strip"

const base: RoadmapItem = {
  id: 1, name: "Migración", phase_type: "standard", status: "in_progress", color: "purple",
  start_date: "2030-02-25", due_date: "2030-03-06", project_id: 9, project_name: "Web nueva",
  client_id: 3, client_name: "Cigarral", owner_id: 2, owner_name: "Ana", open_tasks: 3, total_tasks: 4,
}

describe("WeekRoadmapStrip", () => {
  beforeEach(() => localStorage.clear())

  it("pinta iniciativas e hitos de la semana con enlace al proyecto", () => {
    const items: RoadmapItem[] = [
      base,
      { ...base, id: 2, name: "Lanzamiento", phase_type: "milestone", start_date: "2030-03-07", due_date: "2030-03-07" },
      { ...base, id: 3, name: "Otra semana", start_date: "2030-03-11", due_date: "2030-03-15" },
    ]
    render(<MemoryRouter><WeekRoadmapStrip items={items} monday="2030-03-04" /></MemoryRouter>)
    expect(screen.getByText(/2 iniciativas e hitos/)).toBeInTheDocument()
    const initiative = screen.getByRole("link", { name: /Iniciativa: Migración/ })
    expect(initiative).toHaveAttribute("href", "/projects/9")
    expect(initiative.getAttribute("aria-label")).toContain("1/4 tareas")
    expect(initiative.parentElement).toHaveStyle({ gridColumn: "1 / span 3" })
    expect(screen.getByRole("link", { name: /Hito: Lanzamiento/ }).parentElement).toHaveStyle({ gridColumn: "4 / span 1" })
    expect(screen.queryByText("Otra semana")).toBeNull()
  })

  it("se pliega y lo recuerda", () => {
    const { unmount } = render(<MemoryRouter><WeekRoadmapStrip items={[base]} monday="2030-03-04" /></MemoryRouter>)
    fireEvent.click(screen.getByRole("button", { name: /Hoja de ruta/ }))
    expect(screen.queryByRole("link")).toBeNull()
    unmount()
    render(<MemoryRouter><WeekRoadmapStrip items={[base]} monday="2030-03-04" /></MemoryRouter>)
    expect(screen.getByRole("button", { name: /Hoja de ruta/ })).toHaveAttribute("aria-expanded", "false")
  })

  it("sin nada en la semana no ocupa sitio", () => {
    const { container } = render(<MemoryRouter><WeekRoadmapStrip items={[]} monday="2030-03-04" /></MemoryRouter>)
    expect(container).toBeEmptyDOMElement()
  })
})
