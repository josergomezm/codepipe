/* CodePipe service worker — installability + Web Push notifications.
 *
 * Intentionally minimal: no offline caching (the app needs the live backend
 * anyway). Its job is to make CodePipe installable and to show push
 * notifications when the agent finishes a turn while the app is backgrounded
 * or the user is viewing a different conversation, and the lead's nudges
 * about today's #1 (server/src/lead/nudges.ts).
 */

let activeSessionId = null

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'active-session') {
    activeSessionId = event.data.sessionId || null
  }
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }

  const title = data.title || 'CodePipe'
  const body = data.body || 'New activity'
  const sessionId = data.sessionId || ''
  // A page to open on tap instead of a session (e.g. '/actions').
  const url = data.url || ''

  event.waitUntil(
    (async () => {
      // Suppress only if a window is focused AND viewing this exact session.
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const focused = windows.some((c) => c.focused)
      if (focused && sessionId && sessionId === activeSessionId) return
      // The lead's nudges: the app shows its own bubble while you're in it.
      if (focused && data.tag === 'lead-nudge') return

      await self.registration.showNotification(title, {
        body,
        tag: data.tag || sessionId || 'codepipe',
        renotify: true,
        // Persona avatar when the message comes from a team member.
        icon: data.icon || '/icon.svg',
        // The status-bar icon: the lead's crown on their banners (server/src/push.ts).
        badge: typeof data.badge === 'string' && data.badge.startsWith('/') && !data.badge.startsWith('//') ? data.badge : '/icon.svg',
        // A large picture when expanded, and buttons (Android).
        ...(data.image ? { image: data.image } : {}),
        ...(Array.isArray(data.actions) ? { actions: data.actions.slice(0, 2) } : {}),
        data: { sessionId, url },
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // A nudge's "In 30 min": hold the nudges, open nothing.
  if (event.action === 'later') {
    event.waitUntil(fetch('/api/lead/nudges/later', { method: 'POST' }).catch(() => {}))
    return
  }
  const data = event.notification.data || {}
  const sessionId = data.sessionId
  const page = data.url && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : null
  const url = page || (sessionId ? `/?session=${encodeURIComponent(sessionId)}` : '/')

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if ('focus' in client) {
          client.postMessage(page ? { type: 'open-url', url: page } : { type: 'open-session', sessionId })
          return client.focus()
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url)
    })(),
  )
})
