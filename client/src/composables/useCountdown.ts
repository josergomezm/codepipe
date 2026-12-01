import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useNow } from '@/composables/useNow'
import type { NudgeStage } from '@/api/client'

/**
 * Where today's #1 stands against its cutoff: the time left (or how late),
 * how full the ring is, and a tone — calm → warn (under 3h) → urgent (under
 * 1h) → late. The tone is also the nudge stage: the lead speaks up again
 * when it changes. The server's phone nudges use the same thresholds
 * (server/src/lead/nudges.ts, stageAt) — change both together.
 */
export type CountdownTone = NudgeStage

const HOUR = 3_600_000
/** A full ring when we don't know when the order was set: a working day. */
const DEFAULT_SPAN = 9 * HOUR

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}

export function useCountdown(input: MaybeRefOrGetter<{ cutoffAt: number | null; startAt: number | null; carried: boolean }>) {
  const now = useNow()
  return computed<{ short: string; sub: string; label: string; fraction: number; tone: CountdownTone }>(() => {
    const { cutoffAt, startAt, carried } = toValue(input)
    if (carried) return { short: 'late', sub: '', label: 'From an earlier day', fraction: 0, tone: 'late' }
    if (!cutoffAt) return { short: '—', sub: '', label: 'No deadline today', fraction: 1, tone: 'calm' }
    const left = cutoffAt - now.value
    if (left <= 0) return { short: duration(-left), sub: 'late', label: `${duration(-left)} late`, fraction: 0, tone: 'late' }
    const span = Math.max(cutoffAt - (startAt ?? cutoffAt - DEFAULT_SPAN), 1)
    const tone = left > 3 * HOUR ? 'calm' : left > HOUR ? 'warn' : 'urgent'
    return { short: duration(left), sub: 'left', label: `${duration(left)} left`, fraction: Math.min(left / span, 1), tone }
  })
}
