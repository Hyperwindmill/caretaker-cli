// What a push notification says, in the language chosen in Settings → General,
// else in the one of the device's GUI. The same words as the page's own notices
// (webview-ui locales, `chat.marks` and `chat.task…`), which the server cannot read.

const en = {
  confirm: 'Waiting for your confirmation',
  unread: 'Finished, not read yet',
  failed: 'Stopped by an error, not read yet',
  taskBlocked: 'Task blocked',
  taskDone: 'Task finished',
  test: 'Notifications reach this device.',
};

export type PushTexts = typeof en;

const it: PushTexts = {
  confirm: 'Aspetta una tua conferma',
  unread: 'Ha finito, non ancora letta',
  failed: 'Si è fermata per un errore, non ancora letta',
  taskBlocked: 'Task bloccato',
  taskDone: 'Task finito',
  test: 'Le notifiche arrivano su questo dispositivo.',
};

export function pushTexts(language: string | undefined): PushTexts {
  return language === 'it' ? it : en;
}
