import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { LayoutDashboard } from "lucide-react"
import { clientsApi } from "@/lib/api"
import { invalidateClientChange } from "@/lib/query-keys"
import { REPORT_PROFILES } from "@/lib/report-profile"
import type { Client, ReportProfile } from "@/lib/types"
import { getErrorMessage, cn } from "@/lib/utils"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

interface Props {
  client: Client
  canWrite: boolean
}

/** Tipo de informe del cliente. Se guarda al elegir (aparte del formulario de Ajustes). */
export function ClientReportProfileCard({ client, canWrite }: Props) {
  const qc = useQueryClient()
  const current = client.report_profile ?? null
  const mut = useMutation({
    mutationFn: (value: ReportProfile | null) => clientsApi.update(client.id, { report_profile: value }),
    onSuccess: () => {
      void invalidateClientChange(qc, [client.id])
      toast.success("Tipo de informe guardado")
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  return (
    <Card id="tipo-de-informe" className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <LayoutDashboard className="h-4 w-4" /> Tipo de informe
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Decide qué métricas clave salen en la pestaña Métricas y qué secciones llevará el informe mensual.
        </p>
        <div role="radiogroup" aria-label="Tipo de informe" className="grid gap-2 sm:grid-cols-2">
          {REPORT_PROFILES.map((profile) => {
            const selected = current === profile.value
            return (
              <button
                key={profile.value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!canWrite || mut.isPending}
                onClick={() => mut.mutate(selected ? null : profile.value)}
                className={cn(
                  "rounded-md border p-3 text-left transition-colors disabled:cursor-not-allowed",
                  selected ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                )}
              >
                <span className="block text-sm font-medium">{profile.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{profile.description}</span>
              </button>
            )
          })}
        </div>
        {canWrite && current && (
          <p className="text-[11px] text-muted-foreground">Pulsa el tipo elegido para dejarlo sin definir.</p>
        )}
        {!canWrite && <p className="text-[11px] text-muted-foreground">Puedes consultarlo, pero no cambiarlo.</p>}
      </CardContent>
    </Card>
  )
}
