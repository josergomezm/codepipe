<script setup lang="ts">
import { computed } from 'vue'
import { useNow } from '@/composables/useNow'

/**
 * Time left on today's #1, as a ring that drains toward the cutoff and
 * changes colour as it gets close (violet → amber → orange → red when
 * late). The time is always written out too, so it isn't colour-only.
 */
const props = withDefaults(
  defineProps<{
    /** When #1 is due (null: no deadline today). */
    cutoffAt: number | null
    /** When the order was set — the ring is full then. */
    startAt: number | null
    /** The order is from an earlier day: already late. */
    carried?: boolean
  }>(),
  { carried: false },
)

const now = useNow()
const HOUR = 3_600_000
/** A full ring when we don't know when the order was set: a working day. */
const DEFAULT_SPAN = 9 * HOUR

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}

const state = computed(() => {
  const { cutoffAt, startAt, carried } = props
  if (carried) return { short: 'late', sub: '', label: 'From an earlier day', fraction: 0, tone: 'late' as const }
  if (!cutoffAt) return { short: '—', sub: '', label: 'No deadline today', fraction: 1, tone: 'calm' as const }
  const left = cutoffAt - now.value
  if (left <= 0) return { short: duration(-left), sub: 'late', label: `${duration(-left)} late`, fraction: 0, tone: 'late' as const }
  const span = Math.max(cutoffAt - (startAt ?? cutoffAt - DEFAULT_SPAN), 1)
  const tone = left > 3 * HOUR ? 'calm' : left > HOUR ? 'warn' : 'urgent'
  return { short: duration(left), sub: 'left', label: `${duration(left)} left`, fraction: Math.min(left / span, 1), tone: tone as 'calm' | 'warn' | 'urgent' }
})

const TONES = {
  calm: { ring: 'stroke-violet-500 dark:stroke-violet-400', track: 'stroke-violet-100 dark:stroke-violet-900/50', text: 'text-violet-700 dark:text-violet-300' },
  warn: { ring: 'stroke-amber-500 dark:stroke-amber-400', track: 'stroke-amber-100 dark:stroke-amber-900/50', text: 'text-amber-700 dark:text-amber-300' },
  urgent: { ring: 'stroke-orange-500 dark:stroke-orange-400', track: 'stroke-orange-100 dark:stroke-orange-900/50', text: 'text-orange-700 dark:text-orange-300' },
  late: { ring: 'stroke-red-500 dark:stroke-red-400', track: 'stroke-red-200 dark:stroke-red-900/60', text: 'text-red-700 dark:text-red-300' },
} as const

const R = 44
const CIRCUMFERENCE = 2 * Math.PI * R
const tone = computed(() => TONES[state.value.tone])
</script>

<template>
  <div class="relative h-24 w-24 shrink-0" role="img" :aria-label="state.label">
    <svg viewBox="0 0 104 104" class="h-full w-full -rotate-90" aria-hidden="true">
      <circle cx="52" cy="52" :r="R" fill="none" stroke-width="10" :class="tone.track" />
      <circle
        cx="52" cy="52" :r="R" fill="none" stroke-width="10" stroke-linecap="round"
        :class="tone.ring"
        class="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-700"
        :stroke-dasharray="CIRCUMFERENCE"
        :stroke-dashoffset="CIRCUMFERENCE * (1 - state.fraction)"
      />
    </svg>
    <div class="absolute inset-0 flex flex-col items-center justify-center leading-none" :class="tone.text">
      <span class="text-lg font-bold tabular-nums">{{ state.short }}</span>
      <span v-if="state.sub" class="mt-0.5 text-[10px] font-semibold uppercase tracking-wide">{{ state.sub }}</span>
    </div>
  </div>
</template>
