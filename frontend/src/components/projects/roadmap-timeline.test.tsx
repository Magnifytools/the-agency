import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { ProjectPhase } from "@/lib/types"
import { RoadmapTimeline } from "./roadmap-timeline"

const phase = {
  id: 1, name: "Migración", phase_type: "standard", start_date: "2030-03-04T00:00:00", due_date: "2030-03-15T00:00:00",
  status: "in_progress", color: "purple", owner_name: "Ana", order_index: 0, description: null, completed_at: null,
  project_id: 7, created_at: "", updated_at: "",
} as ProjectPhase

function setup(canWrite = true) {
  const onEdit = vi.fn()
  const onDatesChange = vi.fn()
  render(<RoadmapTimeline phases={[phase, { ...phase, id: 2, name: "Sin fecha", start_date: null, due_date: null }]} canWrite={canWrite} onEdit={onEdit} onDatesChange={onDatesChange} progress={{ 1: { done: 1, total: 4 } }} />)
  return { onEdit, onDatesChange, bar: screen.getByTitle(/^Migración:/) }
}

const pointer = (el: Element, type: "pointerDown" | "pointerMove" | "pointerUp", clientX: number) =>
  fireEvent[type](el, { clientX, button: 0, pointerId: 1 })

describe("RoadmapTimeline", () => {
  it("muestra la fila con fechas, responsable y avance; y las fases sin fechas aparte", () => {
    const { onEdit } = setup()
    expect(screen.getByRole("button", { name: /Iniciativa Migración, 4 mar – 15 mar/ })).toHaveTextContent("Ana · 1/4")
    fireEvent.click(screen.getByRole("button", { name: /Sin fecha · poner fechas/ }))
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }))
  })

  it("arrastrar la barra mueve las dos fechas (14 px por día en Meses)", () => {
    const { bar, onDatesChange, onEdit } = setup()
    pointer(bar, "pointerDown", 100)
    pointer(bar, "pointerMove", 100 + 14 * 3)
    pointer(bar, "pointerUp", 100 + 14 * 3)
    expect(onDatesChange).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "2030-03-07", "2030-03-18")
    expect(onEdit).not.toHaveBeenCalled()
  })

  it("el borde derecho sólo cambia el fin y nunca antes del inicio", () => {
    const { bar, onDatesChange } = setup()
    const handle = bar.querySelectorAll("span[aria-hidden]")[1]
    pointer(handle, "pointerDown", 100)
    pointer(handle, "pointerMove", 100 - 14 * 30)
    pointer(handle, "pointerUp", 100 - 14 * 30)
    expect(onDatesChange).toHaveBeenCalledWith(expect.anything(), "2030-03-04", "2030-03-04")
  })

  it("un clic sin arrastrar abre la edición", () => {
    const writer = setup()
    pointer(writer.bar, "pointerDown", 100)
    pointer(writer.bar, "pointerUp", 100)
    expect(writer.onEdit).toHaveBeenCalledTimes(1)
  })
})
