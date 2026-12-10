import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { MapPin } from "lucide-react"
import { gbpApi } from "@/lib/api"
import { gbpErrorLabel, matchesClientDomain } from "@/lib/gbp"
import { formatDay } from "@/lib/gsc"
import { clientSeoKeys } from "@/lib/query-keys"
import type { Client, ClientGbpView } from "@/lib/types"
import { getErrorMessage } from "@/lib/utils"
import { useAuth } from "@/context/auth-context"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"

interface Props {
  client: Pick<Client, "id" | "name" | "website" | "gsc_url">
}

const viewKey = (clientId: number) => ["client-gbp", clientId] as const
const candidatesKey = (clientId: number) => ["client-gbp", clientId, "candidates"] as const

/**
 * «Ficha de Google Business» (Ajustes del cliente): las fichas enlazadas (un hotel
 * y su restaurante pueden ser dos) y un selector con las que ven las cuentas
 * conectadas, sugiriendo la que tiene su misma web. Quien no edita clientes sólo
 * ve el estado.
 */
export function ClientGbpCard({ client }: Props) {
  const { hasPermission, isAdmin } = useAuth()
  const canWrite = hasPermission("clients", true)
  const qc = useQueryClient()
  const { data: view, isLoading } = useQuery({ queryKey: viewKey(client.id), queryFn: () => gbpApi.clientView(client.id) })
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [unlinking, setUnlinking] = useState<{ name: string; title: string | null } | null>(null)

  const wantsList = canWrite && !!view && view.connected_accounts > 0 && (adding || view.locations.length === 0)
  const candidates = useQuery({
    queryKey: candidatesKey(client.id),
    queryFn: () => gbpApi.candidates(client.id),
    enabled: wantsList,
    staleTime: 60_000,
  })
  const free = useMemo(() => (candidates.data?.locations ?? []).filter((c) => !c.linked), [candidates.data])
  const suggestion = useMemo(() => {
    const matches = free.filter((c) => matchesClientDomain(client, c.website))
    return matches.length === 1 ? matches[0] : null
  }, [client, free])
  const selected = picked ?? suggestion?.location_name ?? ""

  const done = (next: ClientGbpView, message: string) => {
    qc.setQueryData(viewKey(client.id), next)
    void qc.invalidateQueries({ queryKey: candidatesKey(client.id) })
    void qc.invalidateQueries({ queryKey: clientSeoKeys.all(client.id) })
    setAdding(false)
    setPicked(null)
    toast.success(message)
  }
  const linkMut = useMutation({
    mutationFn: () => gbpApi.link(client.id, selected),
    onSuccess: (next) => done(next, "Ficha enlazada. Sus cifras llegan con la próxima importación diaria."),
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const unlinkMut = useMutation({
    mutationFn: (name: string) => gbpApi.unlink(client.id, name),
    onSuccess: (next) => done(next, "Ficha desenlazada"),
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const busy = linkMut.isPending || unlinkMut.isPending
  const full = !!view && view.locations.length >= view.max_locations

  return (
    <Card id="ficha-de-google" className="scroll-mt-8">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MapPin className="h-4 w-4" /> Ficha de Google Business
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading || !view ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : (
          <>
            {view.locations.length > 0 ? (
              <ul className="divide-y divide-border rounded-md border border-border">
                {view.locations.map((location) => {
                  const error = gbpErrorLabel(location.error_code)
                  return (
                    <li key={location.location_name} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{location.title ?? location.location_name}</p>
                        {location.address && <p className="text-xs text-muted-foreground">{location.address}</p>}
                        <p className="text-xs text-muted-foreground">
                          {location.last_data_date ? `Datos hasta el ${formatDay(location.last_data_date)}` : "Pendiente de la primera importación"}
                        </p>
                        {error && <p className="text-xs text-amber-600">{error}</p>}
                      </div>
                      {canWrite && (
                        <Button size="sm" variant="ghost" disabled={busy}
                          aria-label={`Desenlazar ${location.title ?? location.location_name}`}
                          onClick={() => setUnlinking({ name: location.location_name, title: location.title })}>
                          Desenlazar
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Sin ficha enlazada. Enlázala para ver en Métricas sus llamadas, cómo llegar, clics a la web y búsquedas.
              </p>
            )}

            {view.connected_accounts === 0 && (
              <p role="status" className="rounded-md bg-muted p-3 text-sm">
                {isAdmin
                  ? <>Ninguna cuenta de Google Business está conectada. Conéctala en <a className="underline" href="/settings#google-business">Ajustes</a>.</>
                  : "Ninguna cuenta de Google Business está conectada. Pide a un admin que la conecte en Ajustes."}
              </p>
            )}

            {canWrite && view.connected_accounts > 0 && view.locations.length > 0 && !adding && !full && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAdding(true)}>Añadir otra ficha</Button>
            )}

            {wantsList && !full && (
              <div className="space-y-3 rounded-md border border-border p-3">
                {candidates.isLoading ? (
                  <p className="text-sm text-muted-foreground">Cargando fichas de Google…</p>
                ) : candidates.isError ? (
                  <p role="alert" className="text-sm text-amber-600">{getErrorMessage(candidates.error)}</p>
                ) : free.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Las cuentas conectadas no gestionan ninguna otra ficha.</p>
                ) : (
                  <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (selected) linkMut.mutate() }}>
                    <Label htmlFor={`gbp-location-${client.id}`}>Ficha</Label>
                    <Select id={`gbp-location-${client.id}`} value={selected} disabled={busy}
                      onChange={(e) => setPicked(e.target.value)}>
                      <option value="">Elige una ficha…</option>
                      {free.map((option) => (
                        <option key={option.location_name} value={option.location_name}>
                          {option.title ?? option.location_name}
                          {option.address ? ` · ${option.address}` : ""}
                          {option.location_name === suggestion?.location_name ? " (coincide con su web)" : ""}
                        </option>
                      ))}
                    </Select>
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" size="sm" disabled={busy || !selected}>
                        {linkMut.isPending ? "Enlazando…" : "Enlazar"}
                      </Button>
                      {adding && (
                        <Button type="button" size="sm" variant="ghost" disabled={busy}
                          onClick={() => { setAdding(false); setPicked(null) }}>
                          Cancelar
                        </Button>
                      )}
                    </div>
                  </form>
                )}
              </div>
            )}
          </>
        )}
        <ConfirmDialog
          open={unlinking !== null}
          onOpenChange={(open) => !open && setUnlinking(null)}
          title={`¿Desenlazar ${unlinking?.title ?? "la ficha"}?`}
          description="Deja de importarse para este cliente. Si ningún otro cliente activo la tiene enlazada, sus cifras guardadas se borran en la próxima importación diaria. No cambia nada en Google."
          confirmLabel="Desenlazar"
          tone="destructive"
          onConfirm={() => unlinking && unlinkMut.mutate(unlinking.name)}
        />
      </CardContent>
    </Card>
  )
}
