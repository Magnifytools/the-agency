import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { DigestEnginePanel } from "./digest-engine-panel"

describe("DigestEnginePanel", () => {
  it("enseña las cifras agregadas y deja quitar el bloque", async () => {
    const onIncludeChange = vi.fn()
    render(<DigestEnginePanel engine={{ status: "ok", fetched_at: "2026-11-28T12:00:00+00:00", period_days: 30,
      published_in_period: 12, new_urls: 233, curation_pending: null, open_alerts: 4,
      ai_visibility: { queries: 25, aio_present: 25, aio_cited: 5, aio_mentioned: 6 } }}
      include canWrite onIncludeChange={onIncludeChange} />)
    expect(screen.getByText("233")).toBeInTheDocument()
    expect(screen.getByText("5 / 6")).toBeInTheDocument()
    // Sin dato en Engine: una raya, nunca un cero.
    expect(screen.getByText("Curación pendiente").nextSibling).toHaveTextContent("—")
    await userEvent.click(screen.getByRole("checkbox", { name: "Incluir en el resumen" }))
    expect(onIncludeChange).toHaveBeenCalledWith(false)
  })
})
