import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import type { DigestKpis } from "@/lib/types"
import { DigestKpisPanel } from "./digest-kpis-panel"

const kpis: DigestKpis = {
  status: "ok", profile: "local", complete: false,
  month: { start: "2026-11-01", end: "2026-11-30" },
  previous: { start: "2026-10-01", end: "2026-10-31" },
  year_ago: { start: "2025-11-01", end: "2025-11-30" },
  metrics: [
    { key: "clicks", label: "Clics desde Google", unit: "number", lower_is_better: false,
      value: 1200, previous: 1000, year_ago: null, change: 20, year_change: null },
    { key: "position", label: "Posición media", unit: "position", lower_is_better: true,
      value: 7.2, previous: 8.4, year_ago: 9, change: -1.2, year_change: -1.8 },
  ],
}

it("enseña los indicadores del tipo, avisa si son provisionales y deja quitarlos", () => {
  const onChange = vi.fn()
  render(<DigestKpisPanel kpis={kpis} include canWrite onIncludeChange={onChange} />)
  expect(screen.getByText("Indicadores clave · Local")).toBeInTheDocument()
  expect(screen.getByText(/Cifras provisionales/)).toBeInTheDocument()
  const table = screen.getByRole("table", { name: "Indicadores clave" })
  expect(table).toHaveTextContent("1.200")
  expect(table).toHaveTextContent("+20,0%")
  // Posición: baja = mejora, en verde.
  expect(screen.getByText("-1,2")).toHaveClass("text-green-600")
  fireEvent.click(screen.getByRole("checkbox", { name: "Incluir en el resumen" }))
  expect(onChange).toHaveBeenCalledWith(false)
})
