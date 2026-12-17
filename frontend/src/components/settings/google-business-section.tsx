import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { MapPin } from "lucide-react"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { gbpApi } from "@/lib/api"
import { gbpDisconnectMessage, gbpErrorLabel } from "@/lib/gbp"
import { formatDay } from "@/lib/gsc"

type Pending = { id: number; email: string | null }

const CALLBACK_ERRORS: Record<string, string> = {
  scope_denied: "Google no dio permiso para gestionar las fichas. Vuelve a conectar y deja marcada la casilla de Google Business.",
  no_refresh_token: "Google no devolvió un permiso duradero. Quita The Agency en myaccount.google.com/permissions y vuelve a conectar.",
}

/** Cuentas de Google con permiso sobre las fichas de Google Business. Sólo para admins. */
export function GoogleBusinessSection() {
  const queryClient = useQueryClient()
  const [param] = useState(() => {
    const search = new URLSearchParams(window.location.search)
    return { result: search.get("gbp"), reason: search.get("reason") }
  })
  const { data: status, isLoading, isError, refetch } = useQuery({ queryKey: ["gbp-status"], queryFn: gbpApi.getStatus })

  useEffect(() => {
    if (!param.result) return
    if (param.result === "connected") toast.success("Cuenta conectada. Enlaza las fichas en los Ajustes de cada cliente: la primera importación trae 16 meses.")
    else if (param.result === "cancelled") toast.info("Conexión con Google Business cancelada")
    else toast.error(CALLBACK_ERRORS[param.reason ?? ""] ?? "No se pudo conectar Google Business")
    window.history.replaceState({}, "", "/settings#google-business")
    void queryClient.invalidateQueries({ queryKey: ["gbp-status"] })
  }, [param, queryClient])

  const connectMut = useMutation({
    mutationFn: async () => {
      const { url } = await gbpApi.getAuthUrl()
      window.location.href = url
    },
    onError: () => toast.error("No se pudo iniciar la conexión con Google"),
  })
  const [pending, setPending] = useState<Pending | null>(null)
  const [purgeData, setPurgeData] = useState(false)
  const disconnectMut = useMutation({
    mutationFn: ({ id, purge }: { id: number; purge: boolean }) => gbpApi.disconnect(id, purge),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["gbp-status"] })
      if (result.google_revoked || result.revoke_skipped) toast.success(gbpDisconnectMessage(result))
      else toast.warning(gbpDisconnectMessage(result))
    },
    onError: () => toast.error("Error al desconectar"),
  })
  const syncMut = useMutation({
    mutationFn: gbpApi.sync,
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ["gbp-status"] })
      if (data.status === "reconnect_required") toast.error("Google ha rechazado alguna cuenta. Reconéctala abajo.")
      else if (data.failed) toast.warning(`Importadas ${data.synced} fichas; ${data.failed} con errores.`)
      else toast.success(`Importadas ${data.synced} fichas`)
    },
    onError: () => toast.error("No se pudo importar ahora"),
  })

  const connections = status?.connections ?? []
  const anyConnected = connections.some((c) => c.status === "connected")

  return (
    <div id="google-business" className="bg-card border border-border rounded-2xl p-6 scroll-mt-8">
      <div className="flex items-center gap-2 mb-4">
        <MapPin className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-base font-semibold text-foreground">Google Business Profile</h2>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Conecta las cuentas de Google que gestionan las fichas de los clientes. Cada día se importan, sólo en lectura,
        las vistas de la ficha, llamadas, cómo llegar, clics a la web y las búsquedas con las que aparece. Es una
        conexión aparte de Search Console: sólo la necesitan las cuentas que gestionan fichas.
      </p>

      {isLoading ? <p role="status" className="text-sm text-muted-foreground">Cargando…</p> : isError || !status ? (
        <p role="alert" className="text-sm">No se pudo consultar Google Business. <button className="underline" onClick={() => refetch()}>Reintentar</button></p>
      ) : !status.configured ? (
        <p className="text-sm text-muted-foreground">Falta configurar Google OAuth en el servidor (GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET).</p>
      ) : (
        <div className="space-y-4">
          {connections.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {connections.map((connection) => (
                <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                  <div className="flex items-center gap-2 text-sm">
                    <div className={`h-2 w-2 rounded-full ${connection.status === "connected" ? "bg-green-500" : "bg-amber-500"}`} />
                    <span>
                      <span className="font-medium">{connection.google_email ?? "Cuenta sin email"}</span>
                      <span className="text-muted-foreground">
                        {connection.status === "connected" ? " · conectada" : " · necesita reconectar"}
                        {connection.connected_by && ` · por ${connection.connected_by}`}
                      </span>
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {connection.status !== "connected" && (
                      <button onClick={() => connectMut.mutate()} disabled={connectMut.isPending}
                        className="px-3 py-1.5 text-xs bg-brand text-black font-semibold rounded-lg hover:bg-brand/90 disabled:opacity-50">
                        Reconectar
                      </button>
                    )}
                    <button onClick={() => { setPurgeData(false); setPending({ id: connection.id, email: connection.google_email }) }}
                      disabled={disconnectMut.isPending}
                      aria-label={`Desconectar ${connection.google_email ?? "cuenta"} de Google Business`}
                      className="px-3 py-1.5 text-xs text-red-500 border border-red-200 rounded-lg hover:bg-red-50 transition-colors disabled:opacity-50">
                      Desconectar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <ConfirmDialog
            open={pending !== null}
            onOpenChange={(open) => !open && setPending(null)}
            title={`¿Desconectar ${pending?.email ?? "esta cuenta"} de Google Business?`}
            description="Se borra su token y se revoca en Google el acceso de The Agency a esa cuenta. Si la misma cuenta sigue conectada a Search Console, no se revoca (Google lo retira entero y se caería también allí). Las fichas siguen enlazadas a sus clientes."
            confirmLabel="Desconectar"
            onConfirm={() => pending && disconnectMut.mutate({ id: pending.id, purge: purgeData })}
          >
            <label className="mb-4 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={purgeData} onChange={(e) => setPurgeData(e.target.checked)} />
              <span>
                Borrar también las cifras importadas de sus fichas
                <span className="block text-xs text-muted-foreground">
                  Si otra cuenta conectada también gestiona alguna, se volverá a importar desde cero.
                </span>
              </span>
            </label>
          </ConfirmDialog>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => connectMut.mutate()} disabled={connectMut.isPending}
              className="px-4 py-2 bg-brand text-black text-sm font-semibold rounded-xl hover:bg-brand/90 transition-colors disabled:opacity-50">
              {connectMut.isPending ? "Redirigiendo…" : connections.length ? "Añadir cuenta de Google" : "Conectar Google Business"}
            </button>
            {anyConnected && status.locations.length > 0 && (
              <button onClick={() => syncMut.mutate()} disabled={syncMut.isPending}
                className="px-3 py-1.5 text-xs border border-border rounded-lg hover:bg-muted/50 transition-colors disabled:opacity-50">
                {syncMut.isPending ? "Importando…" : "Importar ahora"}
              </button>
            )}
          </div>

          {status.locations.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún cliente activo tiene fichas enlazadas. Se eligen en los Ajustes de cada cliente.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Ficha</th>
                    <th className="py-2 pr-3 font-medium">Clientes</th>
                    <th className="py-2 pr-3 font-medium">Cuenta</th>
                    <th className="py-2 font-medium">Datos hasta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {status.locations.map((location) => {
                    const error = gbpErrorLabel(location.error_code)
                    return (
                      <tr key={location.location_name} className="align-top">
                        <td className="py-2 pr-3">{location.title ?? location.location_name}</td>
                        <td className="py-2 pr-3">{location.clients.map((c) => c.name).join(", ")}</td>
                        <td className="py-2 pr-3 text-xs text-muted-foreground break-all">{location.google_email ?? "—"}</td>
                        <td className="py-2">
                          {location.last_data_date ? formatDay(location.last_data_date) : <span className="text-muted-foreground">Pendiente</span>}
                          {error && <p className="text-xs text-amber-600 mt-1">{error}</p>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
