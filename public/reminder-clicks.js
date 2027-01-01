// Loaded by the service worker. Opens what a tapped watch reminder is about.
self.addEventListener("notificationclick", (event) => {
  const path = event.notification.data && event.notification.data.path;
  if (!path) return;
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((windows) => {
    const open = windows[0];
    return open ? open.navigate(path).then((client) => client && client.focus()) : self.clients.openWindow(path);
  }));
});
