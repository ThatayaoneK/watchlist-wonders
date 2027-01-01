# Watch reminders

A reminder is one document in `users/{uid}/schedules`: when the person wants to watch something, and how long before that they want to be told. `packages/shared/src/reminders.ts` decides what is due, for the website and the app.

- **Android app** (`lib/reminders.ts`, `components/ReminderProvider.tsx`): each reminder becomes an alarm of the phone itself, so it goes off with the app closed, without a connection and after a restart. No server or Google billing is involved. A reminder made on the website is set on the phone the next time the app is opened. Force-stopping the app removes its alarms until then.
- **Website** (`hooks/useReminders.ts`, `components/schedules/ReminderAlerts.tsx`): shows a message and a browser notification while a tab is open. With the site closed nothing can be shown, because that needs a server that runs at the right minute (`functions/src/reminders.ts`, which needs Firebase functions). The bell shows what was missed, and "Add to Calendar" works everywhere.
- A reminder stays in the bell until it is watched, moved or removed. It goes quiet by itself when the item is watched, dropped or deleted.

The app asks for `USE_EXACT_ALARM`, so that a reminder goes off at the chosen minute instead of up to an hour later. Google Play asks for a reason if the app is ever published there.
