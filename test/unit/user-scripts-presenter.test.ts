import { describe, expect, it, vi } from 'vitest';
import {
  USER_SCRIPT_ID_PREFIX,
  USER_SCRIPTS_STORAGE_KEY,
  parseStoredUserScripts,
  reconcileUserScripts,
  type UserScriptDefinition,
} from '@src/lib/UserScripts';
import { UserScriptsPresenter } from '@src/pages/popup/UserScriptsPresenter';
import { createMockChromeApi } from './MockChrome';

const draft = {
  name: 'Example helper',
  matches: 'https://example.com/*',
  source: 'document.body.dataset.helper = "installed";',
  runAt: 'document_idle' as const,
};

describe('UserScriptsPresenter', () => {
  it('saves a script and asks the background to register it', async () => {
    const chrome = createMockChromeApi();
    const presenter = new UserScriptsPresenter(chrome);
    await presenter.load();

    expect(await presenter.saveScript(draft)).toBe(true);

    const stored = await chrome.storage.getLocal<UserScriptDefinition[]>(USER_SCRIPTS_STORAGE_KEY);
    expect(stored).toEqual([
      expect.objectContaining({
        name: draft.name,
        matches: ['https://example.com/*'],
        source: draft.source,
        runAt: 'document_idle',
        enabled: true,
        id: expect.stringMatching(new RegExp(`^${USER_SCRIPT_ID_PREFIX}`)),
      }),
    ]);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'userScripts.reconcile' });
  });

  it('rejects invalid match patterns without storing or registering the script', async () => {
    const chrome = createMockChromeApi();
    const presenter = new UserScriptsPresenter(chrome);
    await presenter.load();

    expect(await presenter.saveScript({ ...draft, matches: 'https://bad..example/*' })).toBe(false);

    expect(presenter.s().errorMessage).toContain('HTTP(S) match patterns');
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(await chrome.storage.getLocal(USER_SCRIPTS_STORAGE_KEY)).toBeUndefined();
  });

  it('reports a denied User Scripts permission and leaves the script unsaved', async () => {
    const chrome = createMockChromeApi();
    vi.spyOn(chrome.userScripts, 'hasPermission').mockResolvedValue(false);
    vi.spyOn(chrome.userScripts, 'requestPermission').mockResolvedValue(false);
    const presenter = new UserScriptsPresenter(chrome);
    await presenter.load();

    expect(await presenter.saveScript(draft)).toBe(false);

    expect(presenter.s().errorMessage).toContain('permission was not granted');
    expect(await chrome.storage.getLocal(USER_SCRIPTS_STORAGE_KEY)).toBeUndefined();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('checks page-host access when saving, not during the pre-save status check', async () => {
    const chrome = createMockChromeApi([], {
      id: 1,
      title: 'Example',
      url: 'https://example.com/page',
    });
    vi.spyOn(chrome.userScripts, 'hasHostPermissions').mockResolvedValue(false);
    const presenter = new UserScriptsPresenter(chrome);

    await presenter.checkUserScriptsEnabled();

    expect(presenter.s().userScriptsApiStatus).toBe('enabled');
    expect(chrome.userScripts.hasHostPermissions).not.toHaveBeenCalled();

    expect(await presenter.saveScript(draft)).toBe(true);
    expect(chrome.userScripts.hasHostPermissions).toHaveBeenCalledWith(['https://example.com/*']);
    expect(chrome.userScripts.requestHostPermissions).toHaveBeenCalledWith(['https://example.com/*']);
  });

  it('keeps a saved script visible when background registration fails', async () => {
    const chrome = createMockChromeApi();
    vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({
      ok: false,
      error: 'Allow User Scripts in the extension settings.',
    });
    const presenter = new UserScriptsPresenter(chrome);
    await presenter.load();

    expect(await presenter.saveScript(draft)).toBe(true);

    expect(presenter.s().scripts).toHaveLength(1);
    expect(presenter.s().errorMessage).toContain('Allow User Scripts');
  });
});

describe('stored user scripts', () => {
  it('rejects scripts with blank names or source', () => {
    expect(() => parseStoredUserScripts([{
      id: `${USER_SCRIPT_ID_PREFIX}invalid`,
      name: '  ',
      matches: ['https://example.com/*'],
      source: ' ',
      runAt: 'document_idle',
      enabled: true,
    }])).toThrow('Stored user script 1 is invalid.');
  });
});

describe('reconcileUserScripts', () => {
  it('serializes concurrent reconciliation so a script is registered only once', async () => {
    const chrome = createMockChromeApi();
    const scriptId = `${USER_SCRIPT_ID_PREFIX}concurrent`;
    let registered = false;
    await chrome.storage.setLocal(USER_SCRIPTS_STORAGE_KEY, [{
      id: scriptId,
      name: 'Concurrent',
      matches: ['https://example.com/*'],
      source: 'window.concurrent = true;',
      runAt: 'document_idle',
      enabled: true,
    }]);
    vi.spyOn(chrome.userScripts, 'getRegistered').mockImplementation(async () =>
      registered ? [{ id: scriptId }] : []);
    vi.spyOn(chrome.userScripts, 'register').mockImplementation(async () => {
      registered = true;
    });

    await Promise.all([
      reconcileUserScripts(chrome),
      reconcileUserScripts(chrome),
    ]);

    expect(chrome.userScripts.register).toHaveBeenCalledTimes(1);
    expect(chrome.userScripts.update).toHaveBeenCalledTimes(1);
  });

  it('updates current scripts, registers new scripts, and removes stale owned scripts only', async () => {
    const chrome = createMockChromeApi();
    const existingId = `${USER_SCRIPT_ID_PREFIX}existing`;
    const newId = `${USER_SCRIPT_ID_PREFIX}new`;
    const staleId = `${USER_SCRIPT_ID_PREFIX}stale`;
    const scripts: UserScriptDefinition[] = [
      {
        id: existingId,
        name: 'Existing',
        matches: ['https://example.com/*'],
        source: 'window.existing = true;',
        runAt: 'document_start',
        enabled: true,
      },
      {
        id: newId,
        name: 'New',
        matches: ['https://example.org/*'],
        source: 'window.newScript = true;',
        runAt: 'document_idle',
        enabled: true,
      },
      {
        id: `${USER_SCRIPT_ID_PREFIX}disabled`,
        name: 'Disabled',
        matches: ['https://example.net/*'],
        source: 'window.disabled = true;',
        runAt: 'document_idle',
        enabled: false,
      },
    ];
    await chrome.storage.setLocal(USER_SCRIPTS_STORAGE_KEY, scripts);
    vi.spyOn(chrome.userScripts, 'getRegistered').mockResolvedValue([
      { id: existingId },
      { id: staleId },
      { id: 'another-feature-script' },
    ]);

    await reconcileUserScripts(chrome);

    expect(chrome.userScripts.update).toHaveBeenCalledWith([
      expect.objectContaining({ id: existingId, js: [{ code: 'window.existing = true;' }] }),
    ]);
    expect(chrome.userScripts.register).toHaveBeenCalledWith([
      expect.objectContaining({ id: newId, js: [{ code: 'window.newScript = true;' }] }),
    ]);
    expect(chrome.userScripts.unregister).toHaveBeenCalledWith([staleId]);
  });
});
