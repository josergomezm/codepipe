/**
 * Today's order and the lead's memory of your items (pure functions).
 */
import { describe, it, expect } from 'vitest'
import { randomUUID } from 'crypto'

import type { ChatMessage, Session, TodayEntry, TodayState } from '../schemas.js'
import { STALE_ORDER, countBriefDay, cutoffFor, duplicateRefs, entryStatus, markChatDone, quietDays, reorder, resolveToday, setOrder, stalledItems } from './today.js'

// Local times: Monday 2026-11-23 .. Thursday 2026-11-26, and Sunday 2026-11-22.
const at = (day: number, h = 10) => new Date(2026, 10, day, h).getTime()
const daily = { enabled: true, hour: 9, weekdaysOnly: false }
const run = (runStart: number, weekdaysOnly = false) => ({ runStart, weekdaysOnly })

// Created on the 20th, last touched the morning of the first brief (the 23rd).
const item = (over: Partial<{ status: 'open' | 'done' | 'dismissed'; blocking: boolean; snoozedUntil: number; createdAt: number; updatedAt: number }> = {}) => ({
  id: randomUUID(), status: 'open' as const, createdAt: at(20), updatedAt: at(23, 8), ...over,
})

const msg = (role: ChatMessage['role'], timestamp: number): ChatMessage => ({ id: randomUUID(), role, content: 'x', timestamp, status: 'complete' })
const chat = (messages: ChatMessage[]): Session =>
  ({ id: randomUUID(), provider: 'claude', projectId: randomUUID(), title: 'A chat', createdAt: at(20), updatedAt: at(20), status: 'live', messages }) as Session

describe('counting brief days', () => {
  it('counts one per day, starts over when the item moves, and forgets uncounted items', () => {
    const quiet = item()
    const moved = item()
    const snoozed = item({ snoozedUntil: at(30) })
    const optional = item({ blocking: false })
    const all = [quiet, moved, snoozed, optional]

    let record = countBriefDay(undefined, all, run(at(23)), at(23))
    expect(record[quiet.id].days).toBe(1)
    expect(Object.keys(record)).toEqual([quiet.id, moved.id])

    // A second run the same day doesn't count again.
    record = countBriefDay(record, all, run(at(23, 15)), at(23, 15))
    expect(record[quiet.id].days).toBe(1)

    record = countBriefDay(record, all, run(at(24)), at(24))
    moved.updatedAt = at(24, 12)
    record = countBriefDay(record, all, run(at(25)), at(25))
    expect(record[quiet.id].days).toBe(3)
    expect(record[moved.id].days).toBe(1)
    expect(quietDays(record[quiet.id], quiet, '2026-11-26', run(at(26)))).toBe(4)
  })

  it('starts an item it has never counted from the days since it last moved', () => {
    const fresh = item()
    const stale = item({ updatedAt: at(13) })
    const record = countBriefDay(undefined, [fresh, stale], run(at(23)), at(23))
    expect(record[fresh.id].days).toBe(1)
    expect(record[stale.id].days).toBe(10)
    expect(stalledItems([fresh, stale], undefined, run(at(23)), at(23))).toEqual([{ item: stale, days: 10 }])
  })

  it('seeds by brief days: weekends skipped when the brief skips them', () => {
    // Friday the 20th → Monday the 23rd.
    const friday = item({ updatedAt: at(20) })
    expect(quietDays(undefined, friday, '2026-11-23', run(at(23)))).toBe(3)
    expect(quietDays(undefined, friday, '2026-11-23', run(at(23), true))).toBe(1)
  })

  it('counts an item back from a snooze as moved when the snooze ran out', () => {
    const back = item({ updatedAt: at(13), snoozedUntil: at(22, 9) })
    expect(quietDays(undefined, back, '2026-11-23', run(at(23)))).toBe(1)
  })

  it('starts an item touched during the run, never counted before, at 1', () => {
    const old = item({ createdAt: at(1), updatedAt: at(23, 10) + 60_000 })
    expect(quietDays(undefined, old, '2026-11-23', run(at(23, 10)))).toBe(1)
  })

  it('calls an item stalled on its third quiet brief day, counting this one', () => {
    const quiet = item()
    let record = countBriefDay(undefined, [quiet], run(at(23)), at(23))
    expect(stalledItems([quiet], record, run(at(24)), at(24))).toEqual([])
    record = countBriefDay(record, [quiet], run(at(24)), at(24))
    expect(stalledItems([quiet], record, run(at(25)), at(25))).toEqual([{ item: quiet, days: 3 }])
    expect(stalledItems([{ ...quiet, blocking: false }], record, run(at(25)), at(25))).toEqual([])
  })

  it("doesn't let the brief's own edits reset the count — only progress it saw in a chat", () => {
    const reworded = item()
    const progressed = item()
    let record = countBriefDay(undefined, [reworded, progressed], run(at(23)), at(23))
    record = countBriefDay(record, [reworded, progressed], run(at(24)), at(24))
    // During the run on the 25th (started 10:00), the lead rewords one item and logs chat progress on the other.
    const runStart = at(25)
    reworded.updatedAt = at(25, 10) + 60_000
    progressed.updatedAt = at(25, 10) + 60_000
    Object.assign(progressed, { progress: [{ id: randomUUID(), at: at(25, 10) + 60_000, text: 'Shipped v2', sessionId: randomUUID() }] })
    expect(stalledItems([reworded, progressed], record, run(runStart), at(25, 10) + 120_000).map((s) => s.item)).toEqual([reworded])
    record = countBriefDay(record, [reworded, progressed], run(runStart), at(25, 10) + 120_000)
    expect(record[reworded.id].days).toBe(3)
    expect(record[progressed.id].days).toBe(1)
  })
})

describe("today's order", () => {
  const entry = (over: Partial<TodayEntry>): TodayEntry => ({ text: 't', why: 'w', ...over })

  it('reads whether each entry is still open from the item or chat', () => {
    const done = item({ status: 'done' })
    const dismissed = item({ status: 'dismissed' })
    const snoozed = item({ snoozedUntil: at(30) })
    const open = item()
    const items = [done, dismissed, snoozed, open]
    const replied = chat([msg('user', at(23, 11))])
    const marked = chat([msg('assistant', at(23, 11))])
    const chatsDone = { [marked.id]: at(23, 11) }
    const status = (e: TodayEntry, chats: Session[] = []) => entryStatus(e, items, chats, chatsDone, at(23, 12))
    expect(status(entry({ itemId: done.id }))).toBe('cleared')
    expect(status(entry({ itemId: dismissed.id }))).toBe('gone')
    expect(status(entry({ itemId: snoozed.id }))).toBe('gone')
    expect(status(entry({ itemId: open.id }))).toBe('open')
    expect(status(entry({ itemId: randomUUID() }))).toBe('gone')
    // A deleted chat is finished work; one you marked done is cleared. A reply alone may be "not yet".
    expect(status(entry({ sessionId: randomUUID() }))).toBe('cleared')
    expect(status(entry({ sessionId: marked.id }), [marked])).toBe('cleared')
    expect(status(entry({ sessionId: replied.id }), [replied])).toBe('open')
  })

  it('marks a chat on the order done, and only one still open there', () => {
    const a = chat([msg('user', at(23, 8))])
    const b = chat([msg('user', at(23, 8))])
    const today: TodayState = { date: '2026-11-23', setAt: at(23, 9), order: [entry({ sessionId: a.id }), entry({ sessionId: b.id })], cleared: [], skipped: [] }
    const view = resolveToday(today, [], [a, b], daily, at(23, 12))
    const next = markChatDone(today, view, a.id, at(23, 12)) as TodayState
    expect(next.chatsDone).toEqual({ [a.id]: at(23, 12) })
    const after = resolveToday(next, [], [a, b], daily, at(23, 13))
    expect(after.open.map((e) => e.sessionId)).toEqual([b.id])
    expect(after.cleared.map((e) => e.sessionId)).toEqual([a.id])
    // Already done, or not on the order: refused.
    expect(typeof markChatDone(next, after, a.id, at(23, 13))).toBe('string')
    expect(typeof markChatDone(today, view, randomUUID(), at(23, 12))).toBe('string')
    // A same-day re-run keeps it cleared and out of the new order.
    const rerun = setOrder(after, [entry({ sessionId: a.id }), entry({ sessionId: b.id })], at(23, 14), { keepSkipped: false })
    expect(rerun.order.map((e) => e.sessionId)).toEqual([b.id])
    expect(rerun.cleared.map((e) => e.sessionId)).toEqual([a.id])
  })

  it('carries an earlier day over as what was left open', () => {
    const done = item({ status: 'done' })
    const open = item()
    const today: TodayState = {
      date: '2026-11-23', setAt: at(23, 9),
      order: [entry({ itemId: done.id }), entry({ itemId: open.id })],
      cleared: [entry({ text: 'earlier' })], skipped: [],
    }
    const same = resolveToday(today, [done, open], [], daily, at(23, 12))
    expect(same).toMatchObject({ date: '2026-11-23', carried: false })
    expect(same.open.map((e) => e.itemId)).toEqual([open.id])
    expect(same.cleared.map((e) => e.text)).toEqual(['earlier', 't'])

    const next = resolveToday(today, [done, open], [], daily, at(24, 12))
    expect(next.carried).toBe(true)
    expect(next.open.map((e) => e.itemId)).toEqual([open.id])
    expect(next.cleared).toEqual([])
  })

  it('a same-day re-run keeps what is cleared; a new day starts clean', () => {
    const done = item({ status: 'done' })
    const open = item()
    const today: TodayState = { date: '2026-11-23', setAt: at(23, 9), order: [entry({ itemId: done.id }), entry({ itemId: open.id })], cleared: [], skipped: [{ text: 't', reason: 'later', at: at(23, 10) }] }
    const view = resolveToday(today, [done, open], [], daily, at(23, 15))
    const rerun = setOrder(view, [entry({ itemId: done.id }), entry({ itemId: open.id })], at(23, 15), { keepSkipped: true })
    expect(rerun.order.map((e) => e.itemId)).toEqual([open.id])
    expect(rerun.cleared.map((e) => e.itemId)).toEqual([done.id])
    expect(rerun.skipped).toHaveLength(1)
    expect(setOrder(view, [], at(23, 15), { keepSkipped: false }).skipped).toEqual([])

    const tomorrow = setOrder(resolveToday(today, [done, open], [], daily, at(24, 9)), [entry({ itemId: open.id })], at(24, 9), { keepSkipped: true })
    expect(tomorrow).toMatchObject({ date: '2026-11-24', cleared: [], skipped: [] })
  })

  it('reorders every open entry once, and keeps why you moved one down', () => {
    const a = item()
    const b = item()
    const today: TodayState = { date: '2026-11-23', setAt: at(23, 9), order: [entry({ itemId: a.id, text: 'A' }), entry({ itemId: b.id, text: 'B' })], cleared: [], skipped: [] }
    const view = resolveToday(today, [a, b], [], daily, at(23, 12))
    expect(typeof reorder(today, view, [a.id], at(23, 12))).toBe('string')
    expect(typeof reorder(today, view, [a.id, a.id], at(23, 12))).toBe('string')
    expect(typeof reorder(today, view, [b.id, a.id], at(23, 12), { id: randomUUID(), reason: 'x' })).toBe('string')
    const next = reorder(today, view, [b.id, a.id], at(23, 12), { id: a.id, reason: 'Waiting on the partner' })
    expect(typeof next).not.toBe('string')
    expect((next as TodayState).order.map((e) => e.text)).toEqual(['B', 'A'])
    expect((next as TodayState).skipped).toEqual([{ text: 'A', reason: 'Waiting on the partner', at: at(23, 12) }])

    // An order replaced since the view was read is refused, not overwritten.
    expect(reorder({ ...today, setAt: at(23, 11) }, view, [b.id, a.id], at(23, 12))).toBe(STALE_ORDER)
  })

  it("keeps the lead's nudge lines through a reorder, and only for their #1 when the order is set again", () => {
    const a = item()
    const b = item()
    const lines = { ref: a.id, warn: 'Tick tock.' }
    const today: TodayState = { date: '2026-11-23', setAt: at(23, 9), order: [entry({ itemId: a.id }), entry({ itemId: b.id })], cleared: [], skipped: [], nudgeLines: lines }
    const view = resolveToday(today, [a, b], [], daily, at(23, 12))
    expect((reorder(today, view, [b.id, a.id], at(23, 12)) as TodayState).nudgeLines).toEqual(lines)
    expect(setOrder(view, [entry({ itemId: a.id })], at(23, 13), { keepSkipped: true, nudgeLines: lines }).nudgeLines).toEqual(lines)
    expect(setOrder(view, [entry({ itemId: b.id })], at(23, 13), { keepSkipped: true, nudgeLines: lines }).nudgeLines).toBeUndefined()
  })

  it("shows the lead's verdicts while their item is open, and keeps them when the order is set again", () => {
    const open = item()
    const done = item({ status: 'done' })
    const snoozed = item({ snoozedUntil: at(30) })
    const verdict = (itemId: string) => ({ itemId, briefDays: 3, suggestion: 'snooze' as const, why: 'Not this month.' })
    const stalled = [verdict(open.id), verdict(done.id), verdict(snoozed.id), verdict(randomUUID())]
    const today: TodayState = { date: '2026-11-23', setAt: at(23, 9), order: [], cleared: [], skipped: [], stalled }
    const view = resolveToday(today, [open, done, snoozed], [], daily, at(23, 12))
    expect(view.stalled).toEqual([verdict(open.id)])
    expect(resolveToday(undefined, [], [], daily, at(23, 12)).stalled).toEqual([])
    expect(setOrder(view, [], at(23, 13), { keepSkipped: true, stalled }).stalled).toEqual(stalled)
    expect(setOrder(view, [], at(23, 13), { keepSkipped: true }).stalled).toBeUndefined()
  })

  it("reordering a carried order makes it today's, from now", () => {
    const a = item()
    const b = item()
    const yesterday: TodayState = { date: '2026-11-23', setAt: at(23, 9), order: [entry({ itemId: a.id }), entry({ itemId: b.id })], cleared: [], skipped: [] }
    const view = resolveToday(yesterday, [a, b], [], daily, at(24, 12))
    const next = reorder(yesterday, view, [b.id, a.id], at(24, 12)) as TodayState
    expect(next).toMatchObject({ date: '2026-11-24', setAt: at(24, 12) })
  })

  it('finds repeated entries', () => {
    const id = randomUUID()
    expect(duplicateRefs([entry({ itemId: id }), entry({ sessionId: randomUUID() }), entry({ itemId: id })])).toEqual([id])
  })

  it('puts the cutoff after the brief, and has none on a day off', () => {
    expect(cutoffFor(daily, at(23))).toBe(at(23, 18))
    expect(cutoffFor({ ...daily, hour: 23 }, at(23))).toBe(at(23, 23)) // never tomorrow
    expect(cutoffFor({ ...daily, cutoffHour: 14 }, at(23))).toBe(at(23, 14))
    expect(cutoffFor({ ...daily, hour: 19, cutoffHour: 14 }, at(23))).toBe(at(23, 20))
    expect(cutoffFor({ ...daily, weekdaysOnly: true }, at(22))).toBeNull()
  })
})
