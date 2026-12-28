import { useState } from "react"
import type { PublicDigest } from "@/lib/client-share-link-api"
import type { PdfFile } from "@/lib/pdf-download"
import { parseApiInstant } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { DownloadPdfButton } from "@/components/digests/download-pdf-button"

function deliveredOn(value: string) {
  return parseApiInstant(value).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" })
}

/** Reportes ya entregados: la lista y, al lado, el que se está leyendo. Lo usan el
 *  enlace del cliente (`/c/:token`) y la vista de quien tiene acceso limitado. */
export function DeliveredReports({ digests, download, title = "Resúmenes" }: {
  digests: PublicDigest[]
  download: (digestId: number) => Promise<PdfFile>
  title?: string
}) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const keyOf = (d: PublicDigest) => `${d.period_start}:${d.period_end}`
  const open = digests.find((d) => keyOf(d) === openKey) ?? digests[0]

  return (
    <section aria-labelledby="digests-title" className="rounded-lg border border-border bg-card p-4 sm:p-6">
      <h2 id="digests-title" className="text-base font-semibold">{title}</h2>
      {digests.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">Aún no hay {title.toLowerCase()} entregados.</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[14rem_1fr]">
          <ul className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
            {digests.map((d) => (
              <li key={keyOf(d)} className="shrink-0">
                <button
                  type="button"
                  aria-pressed={open === d}
                  onClick={() => setOpenKey(keyOf(d))}
                  className={cn(
                    "w-full rounded-md border px-3 py-2 text-left text-sm transition-colors duration-150",
                    open === d ? "border-brand bg-brand/10" : "border-border hover:bg-muted",
                  )}
                >
                  <span className="block font-medium">{d.period_label}</span>
                  {d.delivered_at && <span className="block text-xs text-muted-foreground">Enviado el {deliveredOn(d.delivered_at)}</span>}
                </button>
              </li>
            ))}
          </ul>
          {open && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <DownloadPdfButton
                  size="sm"
                  ariaLabel={`Descargar PDF del resumen ${open.period_label}`}
                  download={() => download(open.id)}
                />
              </div>
              <iframe
                key={keyOf(open)}
                title={`Resumen ${open.period_label}`}
                srcDoc={open.html}
                // Sin scripts ni mismo origen: el HTML del resumen no puede tocar la página.
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                className="h-[75vh] w-full rounded-md border border-border bg-white"
              />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
