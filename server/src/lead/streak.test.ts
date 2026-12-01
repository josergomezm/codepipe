/**
 * The streak: working days in a row with #1 cleared before its cutoff.
 */
import { describe, it, expect } from 'vitest'
import { randomUUID } from 'crypto'

import type { ChatMessage, Session, TodayState } from '../schemas.js'
import { currentStreak, earnDay, headClearedAt, previousWorkingDay, settleStreak } from './streak.js'

// Local times: Fri 2026-11-20, Mon 2026-11-23, Tue 2026-11-24.
const at = (day: number, h = 10) => new Date(2026, 10, day, h).getTime()
const daily = { enabled: true, hour: 9, weekdaysOnly: false }
const weekdays = { ...daily, weekdaysOnly: true }

describe('the working days', () => {
  it('skips weekends only when the brief does', () => {
    expect(previousWorkingDay('2026-11-23', false)).toBe('2026-11-22')
    expect(previousWorkingDay('2026-11-23', true)).toBe('2026-11-20')
    expect(previousWorkingDay('2026-12-01', false)).toBe('2026-11-30')
  })
})

describe('the count', () => {
  it('grows on consecutive working days, holds over a weekend off, and resets after a missed day', () => {
    let s = earnDay(undefined, '2026-11-19', true)
    s = earnDay(s, '2026-11-20', true)
    expect(earnDay(s, '2026-11-20', true)).toBe(s) // twice the same day: no change
    expect(currentStreak(s, '2026-11-23', true)).toEqual({ count: 2, best: 2, today: false }) // Monday after a weekend off
    expect(currentStreak(s, '2026-11-23', false)).toEqual({ count: 0, best: 2, today: false }) // daily: the weekend broke it
    s = earnDay(s, '2026-11-23', true)
    expect(s).toEqual({ count: 3, best: 3, lastDay: '2026-11-23' })
    expect(currentStreak(s, '2026-11-23', true).today).toBe(true)
    // Missed Tuesday: Wednesday starts over, the best stays.
    expect(earnDay(s, '2026-11-25', true)).toEqual({ count: 1, best: 3, lastDay: '2026-11-25' })
    expect(currentStreak(undefined, '2026-11-23', true)).toEqual({ count: 0, best: 0, today: false })
  })
})

describe('settling the day', () => {
  const msg = (role: ChatMessage['role'], timestamp: number): ChatMessage => ({ id: randomUUID(), role, content: 'x', timestamp, status: 'complete' })
  const itemId = randomUUID()
  const today = (over: Partial<TodayState> = {}): TodayState => ({
    date: '2026-11-23', setAt: at(23, 9), order: [{ text: 'Split', why: 'w', itemId }], cleared: [], skipped: [], ...over,
  })

  it('takes #1 as cleared when the item was resolved, or when you marked its chat done', () => {
    expect(headClearedAt(today(), [{ id: itemId, status: 'open', updatedAt: at(23, 11) }], [], at(23, 12))).toBeNull()
    expect(headClearedAt(today(), [{ id: itemId, status: 'done', updatedAt: at(23, 11) }], [], at(23, 12))).toBe(at(23, 11))
    const chat = { id: randomUUID(), messages: [msg('user', at(23, 8)), msg('assistant', at(23, 10)), msg('user', at(23, 13))] } as Session
    const chatDay = today({ order: [{ text: 'Deploy', why: 'w', sessionId: chat.id }] })
    // Replying isn't finishing.
    expect(headClearedAt(chatDay, [], [chat], at(23, 14))).toBeNull()
    expect(headClearedAt({ ...chatDay, chatsDone: { [chat.id]: at(23, 13) } }, [], [chat], at(23, 14))).toBe(at(23, 13))
    // A deleted chat: done, as of when it's found gone.
    expect(headClearedAt(chatDay, [], [], at(23, 14))).toBe(at(23, 14))
    expect(headClearedAt(today({ order: [] }), [], [], at(23, 14))).toBeNull()
  })

  it('earns the day only when #1 was cleared by the cutoff', () => {
    const done = (h: number) => [{ id: itemId, status: 'done' as const, updatedAt: at(23, h) }]
    expect(settleStreak({ today: today() }, done(17), [], daily, at(23, 20))).toEqual({ count: 1, best: 1, lastDay: '2026-11-23' })
    expect(settleStreak({ today: today() }, done(19), [], daily, at(23, 20))).toBeUndefined() // after the 18:00 cutoff
    expect(settleStreak({ today: today({ date: '2026-11-22' }) }, done(17), [], weekdays, at(22, 20))).toBeUndefined() // a Sunday, weekdays only
    const kept = { count: 4, best: 4, lastDay: '2026-11-20' }
    expect(settleStreak({ today: today(), streak: kept }, done(19), [], weekdays, at(23, 20))).toBe(kept)
    expect(settleStreak({ streak: kept }, done(17), [], weekdays, at(23, 20))).toBe(kept)
  })
})
