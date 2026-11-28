import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ExternalLink, Link2 } from "lucide-react"
import { engineApi } from "@/lib/api"
import { clientDomain, suggestEngineClient } from "@/lib/engine"
import { engineKeys, invalidateClientChange } from "@/lib/query-keys"
import type { Client, ClientEngineView } from "@/lib/types"
import { getErrorMessage } from "@/lib/utils"
import { useAuth } from "@/context/auth-context"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"

interface Props {
  client: Client
}

/**
 * «Cliente en Engine» (Ajustes): enlaza el cliente con uno de Engine (lista de
 * Engine, sugiriendo el que tiene su mismo dominio), lo crea en Engine o lo
 * desenlaza. Quien no puede editar clientes sólo ve el estado.
 */
export function ClientEngineLinkCard({ client }: Props) {
  const { hasPermission } = useAuth()
  const canWrite = hasPermission("clients", true)
  const qc = useQueryClient()
  const viewKey = engineKeys.view(client.id)
  const { data: view, isLoading } = useQuery({ queryKey: viewKey, queryFn: () => engineApi.view(client.id) })
  const [changing, setChanging] = useState(false)
  const [confirmUnlink, setConfirmUnlink] = useState(false)
  const [confirmCreate, setConfirmCreate] = useState(false)
  // null = aún sin tocar: vale la sugerencia por dominio.
  const [picked, setPicked] = useState<string | null>(null)

  const wantsList = canWrite && !!view?.configured && (!view.linked || changing)
  const options = useQuery({
    queryKey: engineKeys.clients(),
    queryFn: engineApi.listClients,
    enabled: wantsList,
    staleTime: 60_000,
  })
  const suggestion = useMemo(
    () => (options.data ? suggestEngineClient(client, options.data) : null),
    [client, options.data],
  )
  const selected = picked ?? suggestion?.engine_client_id ?? ""

  const linkedName = options.data?.find((o) => o.engine_client_id === view?.engine_client_id)?.name
  const domain = clientDomain(client)

  const done = (next: ClientEngineView, message: string) => {
    qc.setQueryData(viewKey, next)
    void qc.invalidateQueries({ queryKey: engineKeys.clients() })
    void invalidateClientChange(qc, [client.id])
    setChanging(false)
    setPicked(null)
    toast.success(message)
  }
  const linkMut = useMutation({
    mutationFn: () => engineApi.link(client.id, selected),
    onSuccess: (next) => done(next, "Cliente enlazado con Engine"),
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const createMut = useMutation({
    mutationFn: () => engineApi.create(client.id, domain),
    onSuccess: (next) => done(next, "Cliente creado y enlazado en Engine"),
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const unlinkMut = useMutation({
    mutationFn: () => engineApi.unlink(client.id),
    onSuccess: (next) => done(next, "Cliente desenlazado de Engine"),
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const busy = linkMut.isPending || createMut.isPending || unlinkMut.isPending

  return (
    <Card id="cliente-en-engine" className="scroll-mt-8">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4" /> Cliente en Engine
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading || !view ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : !view.configured ? (
          <p role="status" className="rounded-md bg-muted p-3 text-sm">
            La integración con Engine no está configurada en el servidor (ENGINE_INTEGRATION_URL y
            ENGINE_INTEGRATION_KEY). Mientras tanto, «Abrir en Engine» busca el cliente por el dominio de su web.
          </p>
        ) : (
          <>
            {view.linked ? (
              <div className="space-y-1 text-sm">
                <p>
                  Enlazado con {linkedName ? <strong>{linkedName}</strong> : "un cliente de Engine"}.
                  {" "}El resumen y las alertas se actualizan cada 6 horas.
                </p>
                {view.engine_url && (
                  <a href={view.engine_url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Abrir en Engine
                  </a>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Sin enlazar. Enlázalo para ver su resumen SEO en la ficha y recibir sus alertas.
              </p>
            )}

            {canWrite && view.linked && !changing && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setChanging(true)}>Cambiar</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmUnlink(true)}>Desenlazar</Button>
              </div>
            )}

            {wantsList && (
              <div className="space-y-3 rounded-md border border-border p-3">
                {options.isLoading ? (
                  <p className="text-sm text-muted-foreground">Cargando clientes de Engine…</p>
                ) : options.isError ? (
                  <p role="alert" className="text-sm text-amber-600">{getErrorMessage(options.error)}</p>
                ) : (
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (selected) linkMut.mutate()
                    }}
                  >
                    <Label htmlFor={`engine-client-${client.id}`}>Cliente en Engine</Label>
                    <Select id={`engine-client-${client.id}`} value={selected} disabled={busy}
                      onChange={(e) => setPicked(e.target.value)}>
                      <option value="">Elige un cliente de Engine…</option>
                      {options.data?.map((option) => {
                        const taken = option.agency_client_id != null && option.agency_client_id !== client.id
                        return (
                          <option key={option.engine_client_id} value={option.engine_client_id} disabled={taken}>
                            {option.name}
                            {option.domains.length > 0 ? ` · ${option.domains.join(", ")}` : ""}
                            {option.engine_client_id === suggestion?.engine_client_id ? " (coincide con su web)" : ""}
                            {taken ? " (enlazado a otro cliente)" : ""}
                          </option>
                        )
                      })}
                    </Select>
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" size="sm" disabled={busy || !selected || selected === view.engine_client_id}>
                        {linkMut.isPending ? "Enlazando…" : "Enlazar"}
                      </Button>
                      {!view.linked && (
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirmCreate(true)}>
                          {createMut.isPending ? "Creando…" : "Crear en Engine"}
                        </Button>
                      )}
                      {changing && (
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setChanging(false); setPicked(null) }}>
                          Cancelar
                        </Button>
                      )}
                    </div>
                    {!view.linked && (
                      <p className="text-[11px] text-muted-foreground">
                        «Crear en Engine» da de alta un cliente mínimo con el nombre «{client.name}»
                        {domain ? ` y el dominio ${domain}` : ""}, ya enlazado. Google y lo demás se configuran en Engine.
                      </p>
                    )}
                  </form>
                )}
              </div>
            )}
          </>
        )}
        <ConfirmDialog
          open={confirmCreate}
          onOpenChange={setConfirmCreate}
          title="¿Crear el cliente en Engine?"
          description={`Se crea en Engine un cliente mínimo «${client.name}»${domain ? ` con el dominio ${domain}` : ""} y se enlaza con este. No conecta Google ni activa nada de pago.`}
          confirmLabel="Crear en Engine"
          tone="default"
          onConfirm={() => createMut.mutate()}
        />
        <ConfirmDialog
          open={confirmUnlink}
          onOpenChange={setConfirmUnlink}
          title="¿Desenlazar de Engine?"
          description="Se quita el enlace en Engine y aquí, se borra el resumen guardado y sus alertas dejan de avisar. El cliente sigue existiendo en Engine."
          confirmLabel="Desenlazar"
          tone="destructive"
          onConfirm={() => unlinkMut.mutate()}
        />
      </CardContent>
    </Card>
  )
}
