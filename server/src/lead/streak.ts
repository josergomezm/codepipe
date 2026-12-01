/**
 * The streak: working days in a row on which you cleared today's #1 before
 * its cutoff. #1 is the first entry of the order as last set that's still in
 * play (not dismissed, snoozed or missing) — so skipping or "Do first" moves
 * it, and clearing the new #1 still counts. A day off (a weekend, when the
 * brief skips weekends) never breaks it; a working day without a cleared #1
 * (or without a brief) does. Plain functions; see docs/today-queue-plan.md,
 * phase 6.
 */
import type { ActionItem, BriefSchedule, LeadState, Session, Streak, TodayState } from '../schemas.js'
import { localDay } from '../dates.js'
import { isYours } from './chat-digest.js'
import { cutoffFor, entryStatus } from './today.js'

/** The working day before `day` (YYYY-MM-DD), skipping weekends when the brief does. */
export function previousWorkingDay(day: string, weekdaysOnly: boolean): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  do date.setDate(date.getDate() - 1)
  while (weekdaysOnly && (date.getDay() === 0 || date.getDay() === 6))
  return localDay(date)
}

/** The streak as you see it: 0 once a working day was missed; `today`: already earned today. */
export interface StreakView {
  count: number
  best: number
  today: boolean
}

/** The streak as it stands on `day`: alive if last earned today or on the working day before. */
export function currentStreak(streak: Streak | undefined, day: string, weekdaysOnly: boolean): StreakView {
  if (!streak) return { count: 0, best: 0, today: false }
  const today = streak.lastDay === day
  const alive = today || streak.lastDay === previousWorkingDay(day, weekdaysOnly)
  return { count: alive ? streak.count : 0, best: streak.best, today }
}

/** The streak after earning `day` (earning it twice changes nothing). */
export function earnDay(streak: Streak | undefined, day: string, weekdaysOnly: boolean): Streak {
  const now = currentStreak(streak, day, weekdaysOnly)
  if (now.today) return streak!
  const count = now.count + 1
  return { count, best: Math.max(count, now.best), lastDay: day }
}

type ItemFacts = Pick<ActionItem, 'id' | 'status' | 'snoozedUntil' | 'resolvedAt' | 'updatedAt'>

/**
 * When today's #1 was cleared, or null if it isn't (yet). #1 is the first
 * entry still in play; "cleared" follows `entryStatus` (today.ts): an item
 * when it was resolved, a chat at your first message after the order was
 * set, a deleted chat when it's found gone (`now`).
 */
export function headClearedAt(today: TodayState | undefined, items: ItemFacts[], chats: Session[], now: number): number | null {
  if (!today) return null
  const head = today.order.find((e) => entryStatus(e, items, chats, today.setAt, now) !== 'gone')
  if (!head || entryStatus(head, items, chats, today.setAt, now) !== 'cleared') return null
  if (head.itemId) {
    const item = items.find((i) => i.id === head.itemId)!
    // Items resolved before resolvedAt existed: their last update.
    return item.resolvedAt ?? item.updatedAt
  }
  const chat = chats.find((s) => s.id === head.sessionId)
  return chat ? chat.messages.find((m) => isYours(m) && m.timestamp > today.setAt)!.timestamp : now
}

/**
 * The streak once today's #1 is looked at: earned if it was cleared by the
 * cutoff of the order's own day. Called whenever today's order is read or
 * replaced (a reorder or a new brief replaces the #1 it judges).
 */
export function settleStreak(
  state: Pick<LeadState, 'today' | 'streak'>,
  items: ItemFacts[],
  chats: Session[],
  schedule: BriefSchedule,
  now: number,
): Streak | undefined {
  const today = state.today
  if (!today) return state.streak
  const [y, m, d] = today.date.split('-').map(Number)
  const cutoff = cutoffFor(schedule, new Date(y, m - 1, d, 12).getTime())
  const clearedAt = headClearedAt(today, items, chats, now)
  return clearedAt !== null && cutoff !== null && clearedAt <= cutoff
    ? earnDay(state.streak, today.date, schedule.weekdaysOnly)
    : state.streak
}
