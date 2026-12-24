import type { ChromeApi, UserScriptRegistration } from '@src/lib/Chrome';

export const USER_SCRIPTS_STORAGE_KEY = 'userScripts';
export const USER_SCRIPTS_RECONCILE_MESSAGE = 'userScripts.reconcile';
export const USER_SCRIPT_ID_PREFIX = 'mce-user-script-';

export type UserScriptRunAt = 'document_start' | 'document_end' | 'document_idle';

export type UserScriptDefinition = {
  id: string;
  name: string;
  matches: string[];
  source: string;
  runAt: UserScriptRunAt;
  enabled: boolean;
};

export type UserScriptDraft = {
  name: string;
  matches: string;
  source: string;
  runAt: UserScriptRunAt;
};

const VALID_MATCH_PATTERN = /^(https?|\*):\/\/(\*|(?:\*\.)?[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)\/.*$/;
const VALID_RUN_AT = new Set<UserScriptRunAt>([
  'document_start',
  'document_end',
  'document_idle',
]);

export function parseMatchPatterns(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).map(pattern => pattern.trim()).filter(Boolean))];
}

export function validateUserScriptDraft(draft: UserScriptDraft): string | undefined {
  if (!draft.name.trim()) {
    return 'Enter a script name.';
  }
  if (!draft.source.trim()) {
    return 'Enter the script source.';
  }

  const matches = parseMatchPatterns(draft.matches);
  if (matches.length === 0) {
    return 'Enter at least one website match pattern.';
  }
  if (matches.some(pattern => !VALID_MATCH_PATTERN.test(pattern))) {
    return 'Use HTTP(S) match patterns such as https://example.com/* or *://*.example.com/*.';
  }
  if (!VALID_RUN_AT.has(draft.runAt)) {
    return 'Choose a valid run time.';
  }
  return undefined;
}

export function parseStoredUserScripts(value: unknown): UserScriptDefinition[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error('Stored user scripts are not a list.');
  }

  const scripts = value.map((item, index): UserScriptDefinition => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Stored user script ${index + 1} is invalid.`);
    }

    const script = item as Record<string, unknown>;
    if (
      typeof script.id !== 'string'
      || !script.id.startsWith(USER_SCRIPT_ID_PREFIX)
      || typeof script.name !== 'string'
      || !script.name.trim()
      || typeof script.source !== 'string'
      || !script.source.trim()
      || typeof script.enabled !== 'boolean'
      || !Array.isArray(script.matches)
      || script.matches.length === 0
      || !script.matches.every(match => typeof match === 'string' && VALID_MATCH_PATTERN.test(match))
      || typeof script.runAt !== 'string'
      || !VALID_RUN_AT.has(script.runAt as UserScriptRunAt)
    ) {
      throw new Error(`Stored user script ${index + 1} is invalid.`);
    }

    return {
      id: script.id,
      name: script.name,
      matches: [...script.matches] as string[],
      source: script.source,
      runAt: script.runAt as UserScriptRunAt,
      enabled: script.enabled,
    };
  });

  if (new Set(scripts.map(script => script.id)).size !== scripts.length) {
    throw new Error('Stored user scripts contain duplicate IDs.');
  }
  return scripts;
}

export function toUserScriptRegistration(script: UserScriptDefinition): UserScriptRegistration {
  return {
    id: script.id,
    matches: script.matches,
    js: [{ code: script.source }],
    runAt: script.runAt,
  };
}

let reconcileQueue = Promise.resolve();

export function reconcileUserScripts(
  chrome: Pick<ChromeApi, 'storage' | 'userScripts'>,
): Promise<void> {
  const reconcile = reconcileQueue.then(() => reconcileUserScriptsNow(chrome));
  reconcileQueue = reconcile.then(
    () => undefined,
    () => undefined,
  );
  return reconcile;
}

async function reconcileUserScriptsNow(
  chrome: Pick<ChromeApi, 'storage' | 'userScripts'>,
): Promise<void> {
  const stored = await chrome.storage.getLocal<unknown>(USER_SCRIPTS_STORAGE_KEY);
  const scripts = parseStoredUserScripts(stored);
  const enabledScripts = scripts.filter(script => script.enabled);
  if (!chrome.userScripts.isAvailable()) {
    if (enabledScripts.length > 0) {
      throw new Error('The User Scripts API is not available in this browser.');
    }
    return;
  }
  if (!await chrome.userScripts.hasPermission()) {
    if (enabledScripts.length > 0) {
      throw new Error('User Scripts permission has not been granted.');
    }
    return;
  }

  const registered = await chrome.userScripts.getRegistered();
  const currentIds = new Set(registered.map(script => script.id));
  const desiredIds = new Set(enabledScripts.map(script => script.id));
  const toUpdate = enabledScripts
    .filter(script => currentIds.has(script.id))
    .map(toUserScriptRegistration);
  const toRegister = enabledScripts
    .filter(script => !currentIds.has(script.id))
    .map(toUserScriptRegistration);
  const toUnregister = registered
    .filter(script => script.id.startsWith(USER_SCRIPT_ID_PREFIX) && !desiredIds.has(script.id))
    .map(script => script.id);

  if (toUpdate.length > 0) {
    await chrome.userScripts.update(toUpdate);
  }
  if (toRegister.length > 0) {
    await chrome.userScripts.register(toRegister);
  }
  if (toUnregister.length > 0) {
    await chrome.userScripts.unregister(toUnregister);
  }
}
