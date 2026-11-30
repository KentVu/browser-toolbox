import type { ChromeApi } from '@src/lib/Chrome';
import {
  USER_SCRIPTS_RECONCILE_MESSAGE,
  USER_SCRIPTS_STORAGE_KEY,
  USER_SCRIPT_ID_PREFIX,
  parseMatchPatterns,
  parseStoredUserScripts,
  validateUserScriptDraft,
  type UserScriptDefinition,
  type UserScriptDraft,
} from '@src/lib/UserScripts';

export type UserScriptsState = {
  scripts: UserScriptDefinition[];
  isLoading: boolean;
  pagePermissionStatus: 'checking' | 'allowed' | 'not-allowed';
  errorMessage?: string;
};

export class UserScriptsPresenter {
  private state: UserScriptsState = {
    scripts: [],
    isLoading: false,
    pagePermissionStatus: 'checking',
  };
  private readonly listeners = new Set<() => void>();
  private loadPromise?: Promise<void>;

  constructor(private readonly chrome: ChromeApi) {}

  s = (): UserScriptsState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private setState(state: Partial<UserScriptsState>): void {
    this.state = { ...this.state, ...state };
    for (const listener of this.listeners) {
      listener();
    }
  }

  load = (): Promise<void> => {
    if (!this.loadPromise) {
      this.setState({ isLoading: true, errorMessage: undefined });
      this.loadPromise = this.chrome.storage.getLocal<unknown>(USER_SCRIPTS_STORAGE_KEY)
        .then(value => {
          this.setState({ scripts: parseStoredUserScripts(value), isLoading: false });
        })
        .catch(error => {
          this.setState({
            isLoading: false,
            errorMessage: `Unable to load user scripts: ${errorMessage(error)}`,
          });
        });
    }
    return this.loadPromise;
  };

  async checkPagePermission(): Promise<void> {
    this.setState({ pagePermissionStatus: 'checking' });
    try {
      if (!this.chrome.userScripts.isAvailable()) {
        this.setState({ pagePermissionStatus: 'not-allowed' });
        return;
      }

      const tab = await this.chrome.tabs.getCurrent();
      const pageHostPattern = tab?.url ? pageMatchPattern(tab.url) : undefined;
      if (!pageHostPattern) {
        this.setState({ pagePermissionStatus: 'not-allowed' });
        return;
      }

      const [hasPermission, hasPageHostPermission] = await Promise.all([
        this.chrome.userScripts.hasPermission(),
        this.chrome.userScripts.hasHostPermissions([pageHostPattern]),
      ]);
      this.setState({
        pagePermissionStatus: hasPermission && hasPageHostPermission ? 'allowed' : 'not-allowed',
      });
    } catch (error) {
      this.setState({
        pagePermissionStatus: 'not-allowed',
        errorMessage: `Unable to check whether User Scripts can run on this page: ${errorMessage(error)}`,
      });
    }
  }

  async saveScript(draft: UserScriptDraft, scriptId?: string): Promise<boolean> {
    const validationError = validateUserScriptDraft(draft);
    if (validationError) {
      this.setState({ errorMessage: validationError });
      return false;
    }

    const existing = scriptId
      ? this.state.scripts.find(script => script.id === scriptId)
      : undefined;
    if (scriptId && !existing) {
      this.setState({ errorMessage: 'The selected user script no longer exists.' });
      return false;
    }

    const script: UserScriptDefinition = {
      id: existing?.id ?? `${USER_SCRIPT_ID_PREFIX}${crypto.randomUUID()}`,
      name: draft.name.trim(),
      matches: parseMatchPatterns(draft.matches),
      source: draft.source,
      runAt: draft.runAt,
      enabled: existing?.enabled ?? true,
    };

    try {
      if (script.enabled) {
        await this.ensurePermissions(script.matches);
      }
      const scripts = existing
        ? this.state.scripts.map(item => item.id === existing.id ? script : item)
        : [...this.state.scripts, script];
      await this.chrome.storage.setLocal(USER_SCRIPTS_STORAGE_KEY, scripts);
      this.setState({ scripts, errorMessage: undefined });
    } catch (error) {
      this.setState({ errorMessage: `Unable to save user script: ${errorMessage(error)}` });
      return false;
    }

    try {
      await this.reconcile();
    } catch (error) {
      this.setState({
        errorMessage: `Script saved, but registration failed: ${errorMessage(error)}`,
      });
    }
    return true;
  }

  async setEnabled(scriptId: string, enabled: boolean): Promise<void> {
    const script = this.state.scripts.find(item => item.id === scriptId);
    if (!script) {
      this.setState({ errorMessage: 'The selected user script no longer exists.' });
      return;
    }

    try {
      if (enabled) {
        await this.ensurePermissions(script.matches);
      }
      await this.persistAndReconcile(
        this.state.scripts.map(item => item.id === scriptId ? { ...item, enabled } : item),
      );
    } catch (error) {
      this.setState({ errorMessage: `Unable to update user script: ${errorMessage(error)}` });
    }
  }

  async deleteScript(scriptId: string): Promise<void> {
    if (!this.state.scripts.some(script => script.id === scriptId)) {
      this.setState({ errorMessage: 'The selected user script no longer exists.' });
      return;
    }

    try {
      await this.persistAndReconcile(this.state.scripts.filter(script => script.id !== scriptId));
    } catch (error) {
      this.setState({ errorMessage: `Unable to delete user script: ${errorMessage(error)}` });
    }
  }

  private async ensurePermissions(matches: string[]): Promise<void> {
    if (!await this.chrome.userScripts.hasPermission()
      && !await this.chrome.userScripts.requestPermission()) {
      throw new Error('User Scripts permission was not granted.');
    }
    if (!this.chrome.userScripts.isAvailable()) {
      throw new Error('The User Scripts API is not available in this browser.');
    }
    if (!await this.chrome.userScripts.hasHostPermissions(matches)
      && !await this.chrome.userScripts.requestHostPermissions(matches)) {
      throw new Error('Website access was not granted for the selected match patterns.');
    }
  }

  private async persistAndReconcile(scripts: UserScriptDefinition[]): Promise<void> {
    await this.chrome.storage.setLocal(USER_SCRIPTS_STORAGE_KEY, scripts);
    this.setState({ scripts, errorMessage: undefined });
    await this.reconcile();
  }

  private async reconcile(): Promise<void> {
    const response = await this.chrome.runtime.sendMessage({
      type: USER_SCRIPTS_RECONCILE_MESSAGE,
    });
    if (!response || typeof response !== 'object' || !('ok' in response) || response.ok !== true) {
      const detail = response && typeof response === 'object' && 'error' in response
        ? String(response.error)
        : 'The background did not confirm registration.';
      throw new Error(detail);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pageMatchPattern(pageUrl: string): string | undefined {
  try {
    const url = new URL(pageUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
      return undefined;
    }
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return undefined;
  }
}
