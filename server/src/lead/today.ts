/**
 * Today's order and the lead's memory of your items — plain functions, no
 * I/O. See docs/today-queue-plan.md, phase 1.
 *
 * - Each brief counts, per open item, the brief days it sat through without
 *   moving (one per day, however many runs). An item that moves (any update:
 *   progress, an edit, a snooze, you touching it; during a brief, only
 *   progress the lead logged from a chat) starts over. At
 *   STALL_BRIEF_DAYS it is stalled, and the brief must say what to do with it.
 * - The brief sets today's order: up to 5 entries, each an action item or a
 *   chat. Whether an entry is still open is read live from the item or chat,
 *   so clearing something anywhere clears it here.
 */
import {
  DEFAULT_BRIEF_SCHEDULE,
  DEFAULT_CUTOFF_HOUR,
  STALL_BRIEF_DAYS,
  type ActionItem,
  type BriefSchedule,
  type ItemBriefs,
  type LeadState,
  type Session,
  type StalledVerdict,
  type TodayEntry,
  type TodayState,
} from '../schemas.js'
import { localDay } from '../dates.js'

type ItemFacts = Pick<ActionItem, 'id' | 'status' | 'blocking' | 'snoozedUntil' | 'createdAt' | 'updatedAt' | 'progress'>

const dayOf = (now: number) => localDay(new Date(now))

/** Items the brief holds you to: open, blocking, not snoozed. */
export function isCounted(item: Pick<ItemFacts, 'status' | 'blocking' | 'snoozedUntil'>, now: number): boolean {
  return item.status === 'open' && item.blocking !== false && !(item.snoozedUntil && item.snoozedUntil > now)
}

/**
 * When the item last moved, as of a brief that started at `runStart`. Any
 * update before the run counts; during the run only progress the lead logged
 * from a chat does — rewording an item in the brief doesn't dodge its count.
 * (An item touched during the run hides its earlier move: its creation is
 * the safe floor.) A snooze that has run out counts as a move: the item has
 * only been back since then.
 */
export function lastMoved(item: Pick<ItemFacts, 'createdAt' | 'updatedAt' | 'progress' | 'snoozedUntil'>, runStart: number): number {
  const fromChats = Math.max(0, ...(item.progress ?? []).filter((p) => p.sessionId).map((p) => p.at))
  const unsnoozed = item.snoozedUntil && item.snoozedUntil < runStart ? item.snoozedUntil : 0
  return Math.max(item.updatedAt < runStart ? item.updatedAt : item.createdAt, fromChats, unsnoozed)
}

/** A brief run: when it started, and whether briefs skip weekends. */
export interface BriefRun {
  runStart: number
  weekdaysOnly: boolean
}

/** Brief days after local day `from`, up to and including `to` (weekdays only, when the brief skips weekends). */
function briefDaysBetween(from: string, to: string, weekdaysOnly: boolean): number {
  const at = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd) }
  const end = at(to)
  let n = 0
  for (const d = at(from); ; ) {
    d.setDate(d.getDate() + 1)
    if (d > end) break
    if (!weekdaysOnly || (d.getDay() !== 0 && d.getDay() !== 6)) n++
  }
  return n
}

/**
 * Brief days the item has sat through without moving, counting the one on
 * `day`. An item the brief hasn't counted yet starts from the brief days
 * since it last moved, so one that's been sitting for weeks is flagged at
 * once.
 */
export function quietDays(
  entry: ItemBriefs | undefined,
  item: Pick<ItemFacts, 'createdAt' | 'updatedAt' | 'progress' | 'snoozedUntil'>,
  day: string,
  run: BriefRun,
): number {
  if (!entry) {
    // Touched during this run, before it was ever counted: nothing to dodge.
    if (item.updatedAt >= run.runStart) return 1
    return Math.max(1, briefDaysBetween(dayOf(lastMoved(item, run.runStart)), day, run.weekdaysOnly))
  }
  if (lastMoved(item, run.runStart) > entry.lastAt) return 1
  return entry.lastDay === day ? entry.days : entry.days + 1
}

/** The record after a brief (`run`, posted at `now`): counted items counted for the day; the rest dropped. */
export function countBriefDay(prev: Record<string, ItemBriefs> | undefined, items: ItemFacts[], run: BriefRun, now: number): Record<string, ItemBriefs> {
  const day = dayOf(now)
  const next: Record<string, ItemBriefs> = {}
  for (const item of items) {
    if (isCounted(item, now)) next[item.id] = { days: quietDays(prev?.[item.id], item, day, run), lastDay: day, lastAt: now }
  }
  return next
}

/** Counted items quiet for STALL_BRIEF_DAYS brief days, this one included. */
export function stalledItems<T extends ItemFacts>(items: T[], record: Record<string, ItemBriefs> | undefined, run: BriefRun, now: number): { item: T; days: number }[] {
  const day = dayOf(now)
  return items.flatMap((item) => {
    if (!isCounted(item, now)) return []
    const days = quietDays(record?.[item.id], item, day, run)
    return days >= STALL_BRIEF_DAYS ? [{ item, days }] : []
  })
}

// ---------------------------------------------------------------------------
// Today's order
// ---------------------------------------------------------------------------

/** The item or chat an entry points at. */
export const entryRef = (e: TodayEntry): string => e.itemId ?? e.sessionId ?? ''

/**
 * Where an entry stands: an item resolved, or a chat you marked done
 * (`chatsDone`) or deleted, is cleared; a dismissed, snoozed or missing item
 * is gone (out of the order, not a win). Replying in a chat doesn't clear
 * it: the reply may well be "not yet".
 */
export function entryStatus(
  e: TodayEntry,
  items: Pick<ActionItem, 'id' | 'status' | 'snoozedUntil'>[],
  chats: Session[],
  chatsDone: TodayState['chatsDone'],
  now: number,
): 'open' | 'cleared' | 'gone' {
  if (e.itemId) {
    const item = items.find((i) => i.id === e.itemId)
    if (!item || item.status === 'dismissed') return 'gone'
    if (item.status === 'done') return 'cleared'
    return item.snoozedUntil && item.snoozedUntil > now ? 'gone' : 'open'
  }
  if (e.sessionId) {
    const chat = chats.find((s) => s.id === e.sessionId)
    // You delete a chat once its work is done.
    if (!chat) return 'cleared'
    return chatsDone?.[e.sessionId] ? 'cleared' : 'open'
  }
  return 'gone'
}

export interface TodayView {
  /** The day the order was set for (null before the first one). */
  date: string | null
  /** When it was set: a change is refused if the order was replaced since. */
  setAt: number | null
  /** The order is from an earlier day: only what's still open, carried over. */
  carried: boolean
  open: TodayEntry[]
  cleared: TodayEntry[]
  /** Why you moved things down since the order was set. */
  skipped: TodayState['skipped']
  /** When today's #1 is due (null on a day off). */
  cutoffAt: number | null
  /** The last brief's verdicts on stalled items that are still open and not snoozed. */
  stalled: StalledVerdict[]
}

/** The stored brief schedule, or the default (daily at 9 AM). */
export function scheduleOf(state: Pick<LeadState, 'schedule'>): BriefSchedule {
  return state.schedule ?? { ...DEFAULT_BRIEF_SCHEDULE }
}

/** When today's #1 is due: the cutoff hour, always after the brief's; null on a day off. */
export function cutoffFor(schedule: BriefSchedule, now: number): number | null {
  const d = new Date(now)
  if (schedule.weekdaysOnly && (d.getDay() === 0 || d.getDay() === 6)) return null
  const hour = Math.min(Math.max(schedule.cutoffHour ?? DEFAULT_CUTOFF_HOUR, schedule.hour + 1), 23)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).getTime()
}

export function resolveToday(
  today: TodayState | undefined,
  items: Pick<ActionItem, 'id' | 'status' | 'snoozedUntil'>[],
  chats: Session[],
  schedule: BriefSchedule,
  now: number,
): TodayView {
  const cutoffAt = cutoffFor(schedule, now)
  if (!today) return { date: null, setAt: null, carried: false, open: [], cleared: [], skipped: [], cutoffAt, stalled: [] }
  const carried = today.date !== dayOf(now)
  const open: TodayEntry[] = []
  const cleared = carried ? [] : [...today.cleared]
  for (const e of today.order) {
    const status = entryStatus(e, items, chats, today.chatsDone, now)
    if (status === 'open') open.push(e)
    else if (status === 'cleared' && !carried) cleared.push(e)
  }
  const stalled = (today.stalled ?? []).filter((v) => {
    const item = items.find((i) => i.id === v.itemId)
    return item?.status === 'open' && !(item.snoozedUntil && item.snoozedUntil > now)
  })
  return { date: today.date, setAt: today.setAt, carried, open, cleared, skipped: today.skipped, cutoffAt, stalled }
}

/**
 * Today's state once a new order is set (by a brief, or by the lead when you
 * ask). The same day keeps what's already cleared; skip reasons are kept
 * only when asked (a brief has just read them), and nudge lines only while
 * their #1 is still #1.
 */
export function setOrder(
  view: TodayView,
  order: TodayEntry[],
  now: number,
  opts: { keepSkipped: boolean; nudgeLines?: TodayState['nudgeLines']; stalled?: StalledVerdict[] },
): TodayState {
  const date = dayOf(now)
  const sameDay = view.date === date && !view.carried
  const cleared = sameDay ? view.cleared.slice(-20) : []
  const done = new Set(cleared.map(entryRef))
  const next = order.filter((e) => !done.has(entryRef(e)))
  // The lead's nudge lines stay with the #1 they were written for.
  const lines = opts.nudgeLines && next[0] && opts.nudgeLines.ref === entryRef(next[0]) ? opts.nudgeLines : undefined
  return {
    date,
    setAt: now,
    order: next,
    cleared,
    skipped: sameDay && opts.keepSkipped ? view.skipped : [],
    ...(opts.stalled?.length ? { stalled: opts.stalled } : {}),
    ...(lines ? { nudgeLines: lines } : {}),
  }
}

/**
 * You marked a chat on the order done (the Done button on Today). Returns the
 * new state, or why not: only a chat still open on the order. An item clears
 * by being resolved, on its own card.
 */
export function markChatDone(today: TodayState, view: TodayView, sessionId: string, now: number): TodayState | string {
  if (!view.open.some((e) => e.sessionId === sessionId)) return "That chat isn't open on today's order."
  return { ...today, chatsDone: { ...today.chatsDone, [sessionId]: now } }
}

export const STALE_ORDER = "Today's order changed meanwhile: reload it and try again."

/** Refs that appear more than once in an order (each thing goes in once). */
export function duplicateRefs(order: TodayEntry[]): string[] {
  const seen = new Set<string>()
  return order.map(entryRef).filter((ref) => (seen.has(ref) ? true : (seen.add(ref), false)))
}

/**
 * You reordered today's open entries (every one, once). Returns the new state,
 * or why not. A carried-over order becomes today's.
 */
export function reorder(
  today: TodayState,
  view: TodayView,
  ids: string[],
  now: number,
  moved?: { id: string; reason: string },
): TodayState | string {
  if (today.setAt !== view.setAt) return STALE_ORDER
  const open = new Map(view.open.map((e) => [entryRef(e), e]))
  if (ids.length !== open.size || new Set(ids).size !== ids.length || !ids.every((id) => open.has(id))) {
    return "Send every one of today's open entries once, in the new order."
  }
  const skipped = [...view.skipped]
  const entry = moved ? open.get(moved.id) : undefined
  if (moved && !entry) return 'The moved entry is not in today\'s order.'
  if (entry && moved!.reason) skipped.push({ text: entry.text, reason: moved!.reason, at: now })
  return {
    ...today,
    date: dayOf(now),
    setAt: view.carried ? now : today.setAt,
    order: ids.map((id) => open.get(id)!),
    cleared: view.cleared,
    skipped: skipped.slice(-20),
  }
}
