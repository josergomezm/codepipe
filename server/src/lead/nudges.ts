/**
 * Lead nudges: phone banners that get louder as today's #1 waits. See
 * docs/today-queue-plan.md, phase 4.
 *
 * The stage follows the countdown to #1's cutoff — calm, warn (3h left),
 * urgent (1h), late — the same thresholds the client's ring uses
 * (client/src/composables/useCountdown.ts). Calm is the brief itself (its
 * own notification); each later stage sends one push, tagged so it replaces
 * the last banner. Its text is the lead's own line for that stage, written
 * with the brief, while #1 is still the one it was written for; else the
 * item itself. A stage is sent once per #1 (`date:#1:stage`, persisted),
 * so a restart never repeats it and clearing #1 starts over for #2.
 * Nothing goes out when you've turned nudges off, on a day off, before
 * today's brief, for an order left over from an earlier day, or while
 * "In 30 min" holds them — after which the current stage goes out again.
 */
import type { IStorageLayer } from '../storage.js'
import type { ActionItem, NudgeStage, Persona, TodayEntry } from '../schemas.js'
import { leadBanner, type PushPayload } from '../push.js'
import { log } from '../logger.js'
import { localDay } from '../dates.js'
import { dueItems } from '../due-reminders.js'
import { entryRef, scheduleOf, type TodayView } from './today.js'
import { currentStreak } from './streak.js'

const HOUR = 3_600_000
/** How often to check whether a stage is due. */
const TICK_MS = 5 * 60_000
/** "Later" on a banner holds the nudges this long. */
export const LATER_MS = 30 * 60_000

export function stageAt(cutoffAt: number, now: number): NudgeStage {
  const left = cutoffAt - now
  return left <= 0 ? 'late' : left <= HOUR ? 'urgent' : left <= 3 * HOUR ? 'warn' : 'calm'
}

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}

export interface NudgeExtras {
  /** Other items due today. */
  dueCount: number
  /** The lead's own line for this stage (from the brief), else the item itself. */
  line?: string
  /** Your image for this stage (a file in data/nudge-images): the large picture. */
  image?: string
  /** A streak today's #1 keeps alive (not yet earned today). */
  streak?: number
}

/** The banner for #1 at a stage: who, how long, what — what's at stake, and what else is due. */
export function buildNudge(
  stage: Exclude<NudgeStage, 'calm'>,
  lead: Pick<Persona, 'name' | 'avatar'>,
  entry: TodayEntry,
  cutoffAt: number,
  now: number,
  { dueCount, line, image, streak }: NudgeExtras,
): PushPayload {
  const title =
    stage === 'late'
      ? `${lead.name}: #1 is ${duration(now - cutoffAt)} late${streak ? ` — your ${streak}-day streak is gone` : ''}`
      : stage === 'urgent'
        ? `${lead.name}: ${duration(cutoffAt - now)} left${streak ? ` on your ${streak}-day streak` : ' — #1 is still waiting'}`
        : `${lead.name}: ${duration(cutoffAt - now)} left on #1${streak ? ` · ${streak}-day streak` : ''}`
  const text = (line ?? entry.text).replace(/\s+/g, ' ').trim()
  const body = (text.length > 120 ? `${text.slice(0, 117)}…` : text) + (dueCount ? ` (+${dueCount} due)` : '')
  return {
    ...leadBanner(stage, title),
    body,
    tag: 'lead-nudge',
    url: '/today',
    ...(lead.avatar ? { icon: `/api/avatars/${lead.avatar}` } : {}),
    ...(image ? { image: `/api/lead/nudge-images/${image}` } : {}),
    actions: [
      { action: 'now', title: 'Do it now' },
      { action: 'later', title: 'In 30 min' },
    ],
  }
}

export interface NudgeDeps {
  storage: IStorageLayer
  push: { isEnabled(): boolean; sendToAll(payload: PushPayload): Promise<void> }
  /** Today's order as it stands (LeadService.today — reading it also settles the streak). */
  today(now: number): Promise<TodayView>
  leadPersona(): Promise<Persona | null>
  now?: () => number
}

export class LeadNudgeService {
  private timer: ReturnType<typeof setInterval> | null = null
  private checking = false
  private readonly now: () => number

  constructor(private readonly deps: NudgeDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Ticks even without push: reading today's order settles the streak. */
  start(): void {
    this.timer = setInterval(() => void this.check(), TICK_MS)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** A banner's "In 30 min": quiet until then, and then the same stage again. */
  async later(): Promise<number> {
    const until = this.now() + LATER_MS
    await this.deps.storage.updateLeadState((s) => {
      s.nudgesHeldUntil = until
      s.nudgeSent = undefined
    })
    return until
  }

  /** Send #1's current stage if it hasn't gone out. Returns the stage sent, if any. */
  async check(): Promise<NudgeStage | null> {
    if (this.checking) return null
    this.checking = true
    try {
      const now = this.now()
      const view = await this.deps.today(now)
      if (!this.deps.push.isEnabled()) return null
      const state = await this.deps.storage.getLeadState()
      if (state.nudgesOff || (state.nudgesHeldUntil && state.nudgesHeldUntil > now)) return null
      const current = view.open[0]
      // Only today's own order, on a working day.
      if (!current || !view.cutoffAt || view.date !== localDay(new Date(now))) return null
      const stage = stageAt(view.cutoffAt, now)
      const key = `${view.date}:${entryRef(current)}:${stage}`
      if (stage === 'calm' || state.nudgeSent === key) return null

      const lead = await this.deps.leadPersona()
      if (!lead) return null
      const due = dueItems(await this.deps.storage.listActionItems(), view.date, now).filter((a: ActionItem) => a.id !== current.itemId)
      // Recorded first: a failed send is not retried every tick.
      await this.deps.storage.updateLeadState((s) => { s.nudgeSent = key })
      const lines = state.today?.nudgeLines
      const line = lines && lines.ref === entryRef(current) ? lines[stage] : undefined
      const streak = currentStreak(state.streak, view.date, scheduleOf(state).weekdaysOnly)
      await this.deps.push.sendToAll(buildNudge(stage, lead, current, view.cutoffAt, now, {
        dueCount: due.length,
        line,
        image: state.nudgeImages?.[stage],
        streak: streak.today ? 0 : streak.count,
      }))
      log.info('lead', `Sent the ${stage} nudge for today's #1`)
      return stage
    } catch (err) {
      log.warn('lead', `Nudge check failed: ${err instanceof Error ? err.message : String(err)}`)
      return null
    } finally {
      this.checking = false
    }
  }
}
