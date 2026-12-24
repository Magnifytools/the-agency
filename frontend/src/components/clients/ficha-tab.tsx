import { useState, useRef, useEffect } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { BookOpen, User, Mail, Phone, Sparkles, Loader2 } from "lucide-react"
import { clientsApi, contactsApi, api } from "@/lib/api"
import { invalidateClientChange } from "@/lib/query-keys"
import type { Client } from "@/lib/types"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/context/auth-context"

interface FichaTabProps {
  client: Client
  onNavigateToContacts?: () => void
}

export function FichaTab({ client, onNavigateToContacts }: FichaTabProps) {
  const { isAdmin, hasPermission } = useAuth()
  const canWriteClients = hasPermission("clients", true)
  const queryClient = useQueryClient()
  const [contextValue, setContextValue] = useState(client.context ?? "")
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle")
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const canWriteRef = useRef(canWriteClients)

  // Reset local state only when navigating between clients, never on a same-id
  // refetch — otherwise an inflight query response can blow away the user's
  // pending edits before the 1500ms debounce flushes.
  useEffect(() => {
    setContextValue(client.context ?? "")
    setSaveStatus("idle")
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.id])

  useEffect(() => {
    canWriteRef.current = canWriteClients
    if (!canWriteClients) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        setContextValue(client.context ?? "")
      }
      setSaveStatus("idle")
    } else {
      setContextValue(client.context ?? "")
    }
  }, [canWriteClients])

  const updateMut = useMutation({
    mutationFn: (ctx: string) => clientsApi.update(client.id, { context: ctx }),
    onSuccess: () => {
      void invalidateClientChange(queryClient, [client.id])
      if (!canWriteRef.current) {
        setSaveStatus("idle")
        return
      }
      setSaveStatus("saved")
      setTimeout(() => setSaveStatus("idle"), 2000)
    },
    onError: () => {
      setSaveStatus("idle")
    },
  })

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [])

  const handleContextChange = (v: string) => {
    if (!canWriteClients) return
    setContextValue(v)
    setSaveStatus("saving")
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      if (canWriteRef.current) updateMut.mutate(v)
    }, 1500)
  }

  const { data: contacts = [] } = useQuery({
    queryKey: ["client-contacts", client.id],
    queryFn: () => contactsApi.list(client.id),
  })

  const primaryContact = contacts.find((c) => c.is_primary) ?? null

  return (
    <div className="space-y-6">
      {/* Sección 1: Historia y contexto */}
      <Card>
        <CardHeader className="flex flex-row items-center gap-2 pb-3">
          <BookOpen className="h-4 w-4 text-muted-foreground" />
          <CardTitle className="text-base">Historia y contexto</CardTitle>
          <span className="ml-auto text-xs text-muted-foreground">
            {saveStatus === "saving" ? "Guardando..." : saveStatus === "saved" ? "Guardado ✓" : ""}
          </span>
        </CardHeader>
        <CardContent>
          <textarea
            className="w-full min-h-[220px] text-sm bg-background border border-input rounded-md p-3 resize-y focus:outline-none focus:ring-2 focus:ring-ring"
            value={canWriteClients ? contextValue : client.context ?? ""}
            onChange={(e) => handleContextChange(e.target.value)}
            placeholder="Cómo llegó el cliente, quién tomó la decisión, qué problemas tenía, qué se ha prometido, hitos importantes, acuerdos especiales, historial de facturación relevante..."
            readOnly={!canWriteClients}
          />
        </CardContent>
      </Card>

      {/* Sección 2: Interlocutor principal */}
      <Card>
        <CardHeader className="flex flex-row items-center gap-2 pb-3">
          <User className="h-4 w-4 text-muted-foreground" />
          <CardTitle className="text-base">Interlocutor principal</CardTitle>
        </CardHeader>
        <CardContent>
          {primaryContact ? (
            <div className="space-y-2 text-sm">
              <p className="font-semibold text-base">{primaryContact.name}</p>
              {primaryContact.position && (
                <p className="text-muted-foreground">{primaryContact.position}</p>
              )}
              <div className="flex flex-col gap-1 mt-2">
                {primaryContact.email && (
                  <div className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                    <a href={`mailto:${primaryContact.email}`} className="text-brand hover:underline">
                      {primaryContact.email}
                    </a>
                  </div>
                )}
                {primaryContact.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{primaryContact.phone}</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <p className="text-sm text-muted-foreground">No hay contacto principal definido.</p>
              {onNavigateToContacts && (
                <Button variant="outline" size="sm" onClick={onNavigateToContacts}>
                  Ir a Contactos
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Intelligence Package */}
      <IntelligenceSection client={client} isAdmin={isAdmin} />
    </div>
  )
}


function IntelligenceSection({ client, isAdmin }: { client: Client; isAdmin: boolean }) {
  const queryClient = useQueryClient()
  const [urlInput, setUrlInput] = useState(client.website || "")
  const intelligence = (client as unknown as Record<string, unknown>).onboarding_intelligence as Record<string, unknown> | null

  const generateMut = useMutation({
    mutationFn: () =>
      api.post(`/clients/${client.id}/generate-intelligence`, { url: urlInput }).then((r: { data: unknown }) => r.data),
    onSuccess: () => {
      void invalidateClientChange(queryClient, [client.id])
    },
  })

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 pb-3">
        <Sparkles className="h-4 w-4 text-yellow-400" />
        <CardTitle className="text-base">Análisis del cliente</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!intelligence ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {isAdmin ? "Genera un análisis automático del negocio del cliente con IA." : "No hay análisis automático del cliente todavía."}
            </p>
            {isAdmin && <div className="space-y-1">
              <label htmlFor={`intelligence-url-${client.id}`} className="text-xs text-muted-foreground">Web del cliente</label>
              <div className="flex gap-2">
                {isAdmin && <input
                  id={`intelligence-url-${client.id}`}
                  type="url"
                  placeholder="https://ejemplo.com"
                  value={urlInput}
                  onChange={e => setUrlInput(e.target.value)}
                  className="min-w-0 flex-1 h-9 rounded-md border bg-transparent px-3 text-sm"
                />}
                {isAdmin && <Button
                  size="sm"
                  onClick={() => generateMut.mutate()}
                  disabled={generateMut.isPending || !urlInput.trim()}
                >
                  {generateMut.isPending ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4 mr-2" />
                  )}
                  Generar
                </Button>}
              </div>
            </div>}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h4 className="text-sm font-medium mb-1">Resumen</h4>
              <p className="text-sm text-muted-foreground">{String(intelligence.business_summary || "")}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <h4 className="text-sm font-medium mb-1">Industria</h4>
                <p className="text-sm text-muted-foreground">{String(intelligence.industry || "")}</p>
              </div>
              <div>
                <h4 className="text-sm font-medium mb-1">Público objetivo</h4>
                <p className="text-sm text-muted-foreground">{String(intelligence.target_audience || "")}</p>
              </div>
            </div>
            {Array.isArray(intelligence.competitors) && intelligence.competitors.length > 0 && (
              <div>
                <h4 className="text-sm font-medium mb-1">Competidores</h4>
                <div className="flex flex-wrap gap-1">
                  {(intelligence.competitors as unknown as string[]).map((c: string, i: number) => (
                    <span key={i} className="text-xs bg-muted px-2 py-0.5 rounded">{c}</span>
                  ))}
                </div>
              </div>
            )}
            {!!intelligence.seasonality && (
              <div>
                <h4 className="text-sm font-medium mb-1">Estacionalidad</h4>
                <p className="text-sm text-muted-foreground">{String(intelligence.seasonality || "")}</p>
              </div>
            )}
            {Array.isArray(intelligence.seo_opportunities) && (
              <div>
                <h4 className="text-sm font-medium mb-1">Oportunidades SEO</h4>
                <ul className="text-sm text-muted-foreground space-y-1">
                  {(intelligence.seo_opportunities as unknown as string[]).map((o: string, i: number) => (
                    <li key={i}>• {o}</li>
                  ))}
                </ul>
              </div>
            )}
            {Array.isArray(intelligence.initial_recommendations) && (
              <div>
                <h4 className="text-sm font-medium mb-1">Recomendaciones</h4>
                <ul className="text-sm text-muted-foreground space-y-1">
                  {(intelligence.initial_recommendations as unknown as string[]).map((rec: string, i: number) => (
                    <li key={i}>• {rec}</li>
                  ))}
                </ul>
              </div>
            )}
            {isAdmin && <Button
              variant="ghost"
              size="sm"
              onClick={() => generateMut.mutate()}
              disabled={generateMut.isPending}
            >
              {generateMut.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Regenerar
            </Button>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
