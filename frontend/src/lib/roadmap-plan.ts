// "Pegar plan": convierte un plan escrito en texto en iniciativas, hitos y
// tareas (con vista previa antes de crear nada). El servidor recibe el
// resultado ya estructurado y lo valida como si se creara uno a uno.
//
//   Auditoría técnica (2 semanas) @ana
//   - Crawl con Screaming Frog (2h)
//   - Revisar Core Web Vitals @nacho
//   Migración (15 ene – 15 feb)
//   - Mapa de redirecciones
//   ◆ Lanzamiento 20 feb
//
// Encabezado = iniciativa; "-", "*", "•" o sangría = tarea de la de arriba;
// "◆" o "Hito:" = hito. Sin fechas, cada iniciativa empieza al acabar la
// anterior (2 semanas si no se dice cuánto dura).
import type { PhaseColor, PhaseType } from "@/lib/types"
import { addCivilDays, parseCivilDate } from "@/lib/dates"

export interface PlanPerson { id: number; full_name: string; short_name?: string | null }

export interface PlanTask { title: string; assigned_to: number | null; who: string | null; estimated_minutes: number | null }

export interface PlanItem {
  line: number
  name: string
  phase_type: PhaseType
  start_date: string
  due_date: string
  owner_id: number | null
  owner_name: string | null
  color: PhaseColor
  tasks: PlanTask[]
  /** Cómo se decidieron las fechas, para la vista previa ("sigue a la anterior", "2 semanas por defecto"). */
  dates_note: string | null
}

export interface ParsedPlan { items: PlanItem[]; warnings: string[] }

export const PLAN_LIMITS = { phases: 30, tasksPerPhase: 50, tasks: 300 }

const INITIATIVE_COLORS: PhaseColor[] = ["blue", "teal", "green", "amber", "orange", "pink", "purple", "slate"]

const MONTHS: Record<string, number> = {
  ene: 1, enero: 1, feb: 2, febrero: 2, mar: 3, marzo: 3, abr: 4, abril: 4, may: 5, mayo: 5,
  jun: 6, junio: 6, jul: 7, julio: 7, ago: 8, agosto: 8, sep: 9, sept: 9, septiembre: 9, setiembre: 9,
  oct: 10, octubre: 10, nov: 11, noviembre: 11, dic: 12, diciembre: 12,
}
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|")
const DATE_RE = new RegExp(
  `(\\d{4})-(\\d{1,2})-(\\d{1,2})` + // ISO
  `|(\\d{1,2})[/.](\\d{1,2})(?:[/.](\\d{2,4}))?` + // 15/01(/2027)
  `|(\\d{1,2})\\s*(?:de\\s+)?(${MONTH_RE})\\.?(?:\\s+(?:de\\s+)?(\\d{4}))?(?![\\p{L}])`, // 15 ene (2027)
  "giu",
)
const DURATION_RE = /(\d+)\s*(d[ií]as?(?:\s+laborables)?|semanas?|sem\b|meses|mes\b)/iu
const ESTIMATE_RE = /\(?\s*(\d+)\s*h(?:oras?)?\s*(\d+)?\s*(?:m(?:in)?)?\s*\)?(?=\s|$)|\(?\s*(\d+)\s*min(?:utos)?\s*\)?(?=\s|$)|\(?\s*(\d+)\s*m\s*\)?(?=\s|$)/iu
const PERSON_RE = /@([\p{L}][\p{L}.-]*)/gu
const BULLET_RE = /^\s*(?:[-*•·+–]|\[\s?\]|\[x\])\s+/iu
const MILESTONE_RE = /^\s*(?:[◆♦◇]\s*|hito\s*[:\-–]?\s+)/iu

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
const pad = (n: number) => String(n).padStart(2, "0")
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const weekday = (day: string) => parseCivilDate(day).getDay()
const isWeekend = (day: string) => weekday(day) === 0 || weekday(day) === 6

function validDay(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCMonth() === m - 1 ? iso(y, m, d) : null
}

/** Primer laborable en o después de `day`. */
export function nextWorkingDay(day: string) {
  let current = day
  while (isWeekend(current)) current = addCivilDays(current, 1)
  return current
}

function previousWorkingDay(day: string) {
  let current = day
  while (isWeekend(current)) current = addCivilDays(current, -1)
  return current
}

/** Fin de una iniciativa que empieza `start` y dura `amount` `unit`. */
export function endAfter(start: string, amount: number, unit: "days" | "weeks" | "months") {
  if (unit === "days") {
    // N días laborables, contando el primero.
    let day = nextWorkingDay(start)
    for (let left = Math.max(1, amount) - 1; left > 0; left--) day = nextWorkingDay(addCivilDays(day, 1))
    return day
  }
  if (unit === "weeks") return previousWorkingDay(addCivilDays(start, 7 * Math.max(1, amount) - 1))
  const [y, m, d] = start.split("-").map(Number)
  const target = new Date(Date.UTC(y, m - 1 + Math.max(1, amount), d))
  return previousWorkingDay(addCivilDays(target.toISOString().slice(0, 10), -1))
}

interface FoundDate { day: string; index: number; length: number; explicitYear: boolean }

function findDates(text: string, reference: string): FoundDate[] {
  const refYear = Number(reference.slice(0, 4))
  const found: FoundDate[] = []
  for (const match of text.matchAll(DATE_RE)) {
    let y: number, m: number, d: number, explicitYear = true
    if (match[1]) { y = +match[1]; m = +match[2]; d = +match[3] }
    else if (match[4]) {
      d = +match[4]; m = +match[5]
      explicitYear = !!match[6]
      y = match[6] ? (match[6].length === 2 ? 2000 + +match[6] : +match[6]) : refYear
    } else {
      d = +match[7]; m = MONTHS[fold(match[8])]
      explicitYear = !!match[9]
      y = match[9] ? +match[9] : refYear
    }
    let day = validDay(y, m, d)
    if (!day) continue
    // Sin año: el de la fecha de inicio del plan, o el siguiente si quedaría muy atrás.
    if (!explicitYear && day < addCivilDays(reference, -90)) day = validDay(y + 1, m, d)
    if (day) found.push({ day, index: match.index ?? 0, length: match[0].length, explicitYear })
  }
  return found
}

function cut(text: string, index: number, length: number) {
  return text.slice(0, index) + " " + text.slice(index + length)
}

const LINK_WORDS = String.raw`para\s+el|antes\s+del?|del?|desde|hasta|al|a|y|el`
// Lo que queda colgando al quitar una fecha: "Migración hasta" → "Migración".
const DANGLING_RE = new RegExp(String.raw`(?<=\S)\s+(?:(?:${LINK_WORDS})\s+)*(?:${LINK_WORDS})\s*(?=$|[(),;:–—-])`, "giu")

function tidy(text: string, { datesCut = false } = {}) {
  const cleaned = text.replace(/\(\s*[-–—,;:]*\s*\)/g, " ")
  return (datesCut ? cleaned.replace(DANGLING_RE, " ") : cleaned)
    .replace(/\s*[–—-]\s*(?=$|[(),;:])/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:–—\-,;]+|[\s:–—\-,;]+$/g, "")
    .trim()
}

function matchPerson(token: string, people: PlanPerson[]): PlanPerson | null {
  const wanted = fold(token).replace(/[.-]/g, " ").trim()
  if (!wanted) return null
  const exact = people.filter((p) => [p.short_name, p.full_name, p.full_name.split(" ")[0]]
    .some((name) => name && fold(name) === wanted))
  if (exact.length === 1) return exact[0]
  const prefix = people.filter((p) => fold(p.full_name).startsWith(wanted) || (p.short_name && fold(p.short_name).startsWith(wanted)))
  return prefix.length === 1 ? prefix[0] : null
}

function takePeople(text: string, people: PlanPerson[], warn: (msg: string) => void) {
  let person: PlanPerson | null = null
  let rest = text
  for (const match of text.matchAll(PERSON_RE)) {
    const found = matchPerson(match[1], people)
    if (found) person = found
    else warn(`No encuentro a «@${match[1]}» en el equipo: queda sin asignar`)
    rest = rest.replace(match[0], " ")
  }
  return { person, rest }
}

function takeEstimate(text: string): { minutes: number | null; rest: string } {
  const match = text.match(ESTIMATE_RE)
  if (!match) return { minutes: null, rest: text }
  const minutes = match[1] ? +match[1] * 60 + (match[2] ? +match[2] : 0) : +(match[3] ?? match[4])
  if (!minutes || minutes > 2400) return { minutes: null, rest: text }
  return { minutes, rest: text.replace(match[0], " ") }
}

function parseTask(raw: string, people: PlanPerson[], warn: (msg: string) => void): PlanTask | null {
  const { person, rest } = takePeople(raw.replace(BULLET_RE, "").replace(/^\s+/, ""), people, warn)
  const { minutes, rest: title } = takeEstimate(rest)
  const clean = tidy(title).slice(0, 255)
  if (!clean) return null
  return { title: clean, assigned_to: person?.id ?? null, who: person?.full_name ?? null, estimated_minutes: minutes }
}

/** Tareas escritas una por línea (con "@persona" y "(2h)" opcionales). */
export function parseTaskLines(text: string, people: PlanPerson[] = []): { tasks: PlanTask[]; warnings: string[] } {
  const warnings: string[] = []
  const tasks: PlanTask[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return
    const task = parseTask(raw, people, (msg) => warnings.push(`Línea ${i + 1}: ${msg}`))
    if (task) tasks.push(task)
  })
  if (tasks.length > PLAN_LIMITS.tasksPerPhase) {
    warnings.push(`Como mucho ${PLAN_LIMITS.tasksPerPhase} tareas de una vez; sobran ${tasks.length - PLAN_LIMITS.tasksPerPhase}`)
  }
  return { tasks: tasks.slice(0, PLAN_LIMITS.tasksPerPhase), warnings }
}

/** Lo que viaja al servidor (sin los nombres de la vista previa). */
export const taskSeed = (task: PlanTask) => ({
  title: task.title, assigned_to: task.assigned_to, estimated_minutes: task.estimated_minutes,
})

const headingText = (line: string) => line
  .replace(/^\s*#{1,6}\s*/, "")
  .replace(/^\s*(?:\d+[.)]|[A-Za-z][.)])\s+/, "")
  .replace(/\*\*|__/g, "")
  .replace(/:\s*$/, "")

/**
 * Interpreta el plan. `start` = día en que empieza lo que no lleva fecha.
 * Nunca lanza: lo que no entiende lo dice en `warnings` (con su línea).
 */
export function parsePlan(text: string, { start, people = [] }: { start: string; people?: PlanPerson[] }): ParsedPlan {
  const warnings: string[] = []
  const items: PlanItem[] = []
  let cursor = nextWorkingDay(start)
  let colorIndex = 0
  let current: PlanItem | null = null
  let totalTasks = 0

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    const warn = (msg: string) => warnings.push(`Línea ${line}: ${msg}`)
    if (!raw.trim()) return
    const isTask = BULLET_RE.test(raw) || (/^(\s{2,}|\t)/.test(raw) && !MILESTONE_RE.test(raw))
    if (isTask) {
      if (!current) { warn("tarea sin iniciativa encima; no se crea"); return }
      if (current.tasks.length >= PLAN_LIMITS.tasksPerPhase) { warn(`más de ${PLAN_LIMITS.tasksPerPhase} tareas en «${current.name}»; sobra esta`); return }
      if (totalTasks >= PLAN_LIMITS.tasks) { warn(`más de ${PLAN_LIMITS.tasks} tareas en el plan; sobra esta`); return }
      const task = parseTask(raw, people, warn)
      if (!task) return
      current.tasks.push(task)
      totalTasks++
      return
    }

    if (items.length >= PLAN_LIMITS.phases) { warn(`más de ${PLAN_LIMITS.phases} iniciativas e hitos; sobra esta`); current = null; return }
    const milestone = MILESTONE_RE.test(raw)
    let body = milestone ? raw.replace(MILESTONE_RE, "") : headingText(raw)
    const people_ = takePeople(body, people, warn)
    body = people_.rest

    const duration = body.match(DURATION_RE)
    if (duration) body = cut(body, duration.index ?? 0, duration[0].length)
    const dates = findDates(body, cursor)
    for (const found of [...dates].reverse()) body = cut(body, found.index, found.length)
    const name = tidy(body, { datesCut: dates.length > 0 || !!duration }).slice(0, 100) || (milestone ? "Hito" : "Iniciativa")

    let startDay: string
    let dueDay: string
    let note: string | null = null
    if (milestone) {
      if (dates.length) dueDay = dates[dates.length - 1].day
      else {
        const previous = [...items].reverse().find((it) => it.phase_type !== "milestone")
        dueDay = previous ? previous.due_date : cursor
        note = previous ? `sin fecha: al acabar «${previous.name}»` : "sin fecha: el día de inicio"
      }
      startDay = dueDay
    } else if (dates.length >= 2) {
      startDay = dates[0].day
      dueDay = dates[1].day
      if (dueDay < startDay && !dates[1].explicitYear) dueDay = `${Number(dueDay.slice(0, 4)) + 1}${dueDay.slice(4)}`
    } else {
      const unit = duration ? (/^d/i.test(duration[2]) ? "days" : /^m/i.test(duration[2]) ? "months" : "weeks") : "weeks"
      const amount = duration ? Number(duration[1]) : 2
      const untilOnly = dates.length === 1 && /(?:^|\s)(?:hasta|antes\s+del?|para\s+el)\s/iu.test(raw)
      if (untilOnly) {
        startDay = cursor
        dueDay = dates[0].day
        note = items.some((it) => it.phase_type !== "milestone") ? "empieza al acabar la anterior" : "empieza el día de inicio"
      } else {
        startDay = dates.length === 1 ? dates[0].day : cursor
        dueDay = endAfter(startDay, amount, unit)
        const after = items.some((it) => it.phase_type !== "milestone") ? "al acabar la anterior" : "el día de inicio"
        if (!dates.length) note = duration ? `empieza ${after}` : `sin fechas: 2 semanas, ${after}`
        else if (!duration) note = "sin duración: 2 semanas"
      }
    }
    if (dueDay < startDay) {
      warn(`«${name}» acaba antes de empezar; se deja de un día`)
      dueDay = startDay
    }

    current = {
      line,
      name,
      phase_type: milestone ? "milestone" : "standard",
      start_date: startDay,
      due_date: dueDay,
      owner_id: people_.person?.id ?? null,
      owner_name: people_.person?.full_name ?? null,
      color: milestone ? "red" : INITIATIVE_COLORS[colorIndex++ % INITIATIVE_COLORS.length],
      tasks: [],
      dates_note: note,
    }
    items.push(current)
    if (!milestone && dueDay >= cursor) cursor = nextWorkingDay(addCivilDays(dueDay, 1))
  })

  return { items, warnings }
}
