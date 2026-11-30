import { Chrome } from '@src/lib/Chrome';
import { USER_SCRIPTS_RECONCILE_MESSAGE, reconcileUserScripts } from '@src/lib/UserScripts';

console.log('background script loaded');

function isReconcileMessage(message: unknown): boolean {
  return Boolean(
    message
    && typeof message === 'object'
    && 'type' in message
    && message.type === USER_SCRIPTS_RECONCILE_MESSAGE,
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

Chrome.runtime.addMessageListener((message, sendResponse) => {
  if (!isReconcileMessage(message)) {
    return;
  }

  void reconcileUserScripts(Chrome).then(
    () => sendResponse({ ok: true }),
    error => sendResponse({ ok: false, error: errorMessage(error) }),
  );
  return true;
});

void reconcileUserScripts(Chrome).catch(error => {
  console.error('Unable to restore user scripts:', error);
});
