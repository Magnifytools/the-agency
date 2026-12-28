import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { clientsApi } from "@/lib/api"
import { LIMITED_MODULES, togglePermission, type AccessModule, type AccessState } from "@/lib/user-access"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

interface Props {
  value: AccessState
  onChange: (value: AccessState) => void
  /** Módulos de la app del equipo; sin ellos (al invitar) sólo se eligen con límite. */
  teamModules?: AccessModule[]
}

/** Acceso de una persona: a qué clientes y, dentro de ellos, a qué funciones. */
export function AccessEditor({ value, onChange, teamModules }: Props) {
  const modules: (AccessModule & { write?: string })[] = value.limited ? LIMITED_MODULES : teamModules ?? []
  const groups = [...new Set(modules.map((m) => m.group))]
  const toggle = (module: string, field: "read" | "write") =>
    onChange({ ...value, permissions: togglePermission(value.permissions, module, field) })

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Clientes</legend>
        <label className="flex items-start gap-2 text-sm cursor-pointer">
          <input type="radio" name="access-scope" className="mt-1" checked={!value.limited} onChange={() => onChange({ ...value, limited: false })} />
          <span>Todos<span className="block text-[11px] text-muted-foreground">Es del equipo: usa la app completa.</span></span>
        </label>
        <label className="flex items-start gap-2 text-sm cursor-pointer">
          <input type="radio" name="access-scope" className="mt-1" checked={value.limited} onChange={() => onChange({ ...value, limited: true })} />
          <span>Sólo algunos<span className="block text-[11px] text-muted-foreground">Entra en una vista propia con esos clientes y las funciones que marques. Nunca ve importes, horas, comentarios ni borradores.</span></span>
        </label>
        {value.limited && <ClientPicker selected={value.clientIds} onChange={(clientIds) => onChange({ ...value, clientIds })} />}
      </fieldset>

      {groups.map((group) => (
        <div key={group}>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{group}</p>
          <div className="space-y-1">
            {modules.filter((m) => m.group === group).map((mod) => {
              const state = value.permissions[mod.key] || { read: false, write: false }
              return (
                <div key={mod.key} role="group" aria-label={mod.label} className="flex items-center justify-between gap-3 py-1.5 px-2 rounded hover:bg-muted/50">
                  <div className="min-w-0">
                    <span className="text-sm">{mod.label}</span>
                    <p className="text-[11px] text-muted-foreground leading-tight">{mod.hint}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-3">
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                      <input type="checkbox" checked={state.read} onChange={() => toggle(mod.key, "read")} className="rounded border-border" />
                      Leer
                    </label>
                    {(!value.limited || mod.write) && (
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                        <input type="checkbox" checked={state.write} onChange={() => toggle(mod.key, "write")} className="rounded border-border" />
                        {value.limited ? mod.write : "Escribir"}
                      </label>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

function ClientPicker({ selected, onChange }: { selected: number[]; onChange: (ids: number[]) => void }) {
  const [filter, setFilter] = useState("")
  const query = useQuery({ queryKey: ["access-clients"], queryFn: () => clientsApi.listAll() })
  if (query.isPending) return <p role="status" className="text-sm text-muted-foreground">Cargando clientes…</p>
  if (query.isError) return (
    <div role="alert" className="flex items-center justify-between gap-3 text-sm">
      No se pudieron cargar los clientes.
      <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>Reintentar</Button>
    </div>
  )
  // Un cliente Antiguo ya marcado se sigue viendo, para poder quitarlo.
  const clients = query.data.filter((c) => c.status !== "finished" || selected.includes(c.id))
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
  const chosen = clients.filter((c) => selected.includes(c.id)).map((c) => c.name)
  const shown = clients.filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <div className="ml-6 space-y-2 rounded-lg border border-border p-3">
      {chosen.length > 0 && <p className="text-xs">Verá: <strong>{chosen.join(", ")}</strong></p>}
      {clients.length > 8 && <Input aria-label="Buscar cliente" placeholder="Buscar cliente…" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8" />}
      <div className="max-h-44 space-y-1 overflow-y-auto">
        {shown.map((client) => (
          <label key={client.id} className="flex items-center gap-2 py-0.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={selected.includes(client.id)}
              onChange={() => onChange(selected.includes(client.id) ? selected.filter((id) => id !== client.id) : [...selected, client.id])}
              className="rounded border-border"
            />
            {client.name}{client.status === "finished" && <span className="text-xs text-muted-foreground">(antiguo: ya no lo ve)</span>}
          </label>
        ))}
        {shown.length === 0 && <p className="text-sm text-muted-foreground">Ningún cliente con ese nombre.</p>}
      </div>
    </div>
  )
}
