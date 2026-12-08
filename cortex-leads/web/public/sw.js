/* Browser push (WP72). This worker only shows what is pushed and opens the app; it caches nothing. */
self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = {} }
  event.waitUntil(self.registration.showNotification(data.title || 'Cortex', {
    body: data.body || '', tag: data.tag, icon: '/app/favicon.svg', data: { url: data.url },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const asked = event.notification.data && event.notification.data.url
  const url = typeof asked === 'string' && asked.startsWith('/app/') ? asked : '/app/'  // never anywhere else
  const side = url.startsWith('/app/student') ? '/app/student' : null
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => {
    // a tab of the same side (student page / console) is brought forward; the other side is never taken over
    const same = open.find((c) => new URL(c.url).pathname.startsWith('/app/student') === Boolean(side))
    return same ? same.navigate(url).then((c) => c && c.focus()).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url)
  }))
})
