import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { clientSeoApi } from "@/lib/api"
import { clientSeoKeys } from "@/lib/query-keys"
import type { SeoCertainty, SeoNoteLane } from "@/lib/types"
import { CERTAINTY_LABEL, NOTE_LANES } from "@/lib/seo-timeline"
import { getErrorMessage } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"

export interface NoteDraft {
  id?: number
  date: string
  end_date: string | null
  text: string
  lane: SeoNoteLane
  certainty: SeoCertainty
}

const CERTAINTY_HELP: Record<SeoCertainty, string> = {
  confirmed: "Sabemos qué día pasó (por un ticket, un commit, el cliente…). Borde continuo.",
  suspected: "Es una hipótesis: falta comprobarlo. Borde de puntos.",
  since_unknown: "Lo vimos ese día (un rastreo, una revisión) pero pudo empezar antes. Borde de rayas.",
}

interface Props {
  clientId: number
  draft: NoteDraft | null
  maxDate: string
  onClose: () => void
}

/** Crear o editar una nota del cronograma (tramo, fila y certeza). */
export function TimelineNoteDialog(props: Props) {
  if (!props.draft) return null
  // Una nota nueva (u otra) vuelve a montar el formulario con sus valores.
  return <NoteForm key={`${props.draft.id ?? "new"}-${props.draft.date}`} {...props} draft={props.draft} />
}

function NoteForm({ clientId, draft, maxDate, onClose }: Props & { draft: NoteDraft }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<NoteDraft>(draft)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: [...clientSeoKeys.all(clientId), "timeline"] }),
    queryClient.invalidateQueries({ queryKey: [...clientSeoKeys.all(clientId), "annotations"] }),
  ])
  const save = useMutation({
    mutationFn: (note: NoteDraft) => {
      const body = { date: note.date, end_date: note.end_date || null, text: note.text.trim(), lane: note.lane, certainty: note.certainty }
      return note.id ? clientSeoApi.updateAnnotation(clientId, note.id, body) : clientSeoApi.createAnnotation(clientId, body)
    },
    onSuccess: (_, note) => { void refresh(); toast.success(note.id ? "Nota guardada" : "Nota añadida al cronograma"); onClose() },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo guardar la nota")),
  })
  const remove = useMutation({
    mutationFn: (id: number) => clientSeoApi.deleteAnnotation(clientId, id),
    onSuccess: () => { void refresh(); toast.success("Nota borrada"); onClose() },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo borrar la nota")),
  })

  const set = (patch: Partial<NoteDraft>) => setForm({ ...form, ...patch })
  const endBeforeStart = !!form.end_date && form.end_date < form.date
  const valid = !!form.date && form.text.trim().length > 0 && !endBeforeStart

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader>
        <DialogTitle>{form.id ? "Editar nota" : "Nota en el cronograma"}</DialogTitle>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(form) }}>
        <div className="space-y-1.5">
          <Label htmlFor="note-text">Qué pasó</Label>
          <Input id="note-text" autoFocus maxLength={160} value={form.text} placeholder="P. ej. «canonical de las categorías a la portada»"
            onChange={(e) => set({ text: e.target.value })} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="note-date">Día</Label>
            <Input id="note-date" type="date" max={maxDate} value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="note-end">Hasta (opcional)</Label>
            <Input id="note-end" type="date" min={form.date} max={maxDate} value={form.end_date ?? ""}
              aria-invalid={endBeforeStart} onChange={(e) => set({ end_date: e.target.value || null })} />
            {endBeforeStart && <p className="text-xs text-destructive">No puede ser anterior al día de inicio.</p>}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="note-lane">Fila</Label>
          <Select id="note-lane" value={form.lane} onChange={(e) => set({ lane: e.target.value as SeoNoteLane })}>
            {NOTE_LANES.map((lane) => <option key={lane.id} value={lane.id}>{lane.label}</option>)}
          </Select>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Qué sabemos</legend>
          {(Object.keys(CERTAINTY_LABEL) as SeoCertainty[]).map((value) => (
            <label key={value} className="flex items-start gap-2 text-sm cursor-pointer">
              <input type="radio" name="note-certainty" className="mt-1" checked={form.certainty === value}
                onChange={() => set({ certainty: value })} />
              <span>
                <span className="font-medium">{CERTAINTY_LABEL[value]}</span>
                <span className="block text-xs text-muted-foreground">{CERTAINTY_HELP[value]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <DialogFooter className="flex-wrap gap-2">
          {form.id && (confirmDelete ? (
            <Button type="button" variant="destructive" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(form.id!)}>
              Sí, borrar la nota
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}>
              Borrar
            </Button>
          ))}
          <div className="flex-1" />
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancelar</Button>
          <Button type="submit" size="sm" disabled={!valid || save.isPending}>Guardar</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
