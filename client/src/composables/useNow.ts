import { onScopeDispose, ref } from 'vue'

/**
 * The current time as a ref, ticking every 30 seconds — for countdowns that
 * must move on their own (time left on today's #1). One shared timer, which
 * runs while anything uses it.
 */
const now = ref(Date.now())
let users = 0
let timer: ReturnType<typeof setInterval> | null = null

export function useNow() {
  if (users++ === 0) {
    now.value = Date.now()
    timer = setInterval(() => { now.value = Date.now() }, 30_000)
  }
  onScopeDispose(() => {
    if (--users === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  })
  return now
}
