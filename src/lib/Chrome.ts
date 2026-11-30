import { Tab } from '@src/lib/Tab';
import { sortByLastAccessed } from '@src/lib/Util';
import { GET_VIM_MODE_STATE_MESSAGE, TOGGLE_VIM_MODE_MESSAGE } from '@src/lib/VimMode';

export type MoveTabDirection = 'toTheRight' | 'toTheLeft';

/**
 * Thin wrapper around Chrome extension tab APIs (`chrome.tabs`, `chrome.windows`).
 * Feature code should depend on this instead of calling `chrome.*` directly.
 */
export abstract class ChromeTabApi {
    abstract get(): Promise<Tab[]>;
    abstract getCurrent(): Promise<Tab | undefined>;
    abstract activate(tabId: number): Promise<void>;
    abstract activateWithoutFocus(tabId: number): Promise<void>;
    abstract move(direction: MoveTabDirection, tabId: number): Promise<void>;
    /** Move `tabId` one index left or right inside its own window. */
    abstract shift(direction: MoveTabDirection, tabId: number): Promise<void>;
    abstract breakIntoNewWindow(tabId: number): Promise<void>;
    abstract close(tabId: number): Promise<void>;
    abstract updateUrl(tabId: number, url: string): Promise<void>;
    abstract toggleVimMode(): Promise<boolean>;
    abstract getVimModeEnabled(): Promise<boolean>;

    async getByLastAccessed(): Promise<Tab[]> {
        const chromeTabs = await this.get();
        return sortByLastAccessed(chromeTabs);
    }
}

export interface ChromeStorageApi {
    getLocal<T>(key: string): Promise<T | undefined>;
    setLocal(key: string, value: unknown): Promise<void>;
}

export type UserScriptRegistration = {
    id: string;
    matches: string[];
    js: Array<{ code: string }>;
    runAt: 'document_start' | 'document_end' | 'document_idle';
};

export interface ChromeUserScriptsApi {
    isAvailable(): boolean;
    hasPermission(): Promise<boolean>;
    requestPermission(): Promise<boolean>;
    hasHostPermissions(matches: string[]): Promise<boolean>;
    requestHostPermissions(matches: string[]): Promise<boolean>;
    getRegistered(): Promise<Array<{ id: string }>>;
    register(scripts: UserScriptRegistration[]): Promise<void>;
    update(scripts: UserScriptRegistration[]): Promise<void>;
    unregister(ids: string[]): Promise<void>;
}

export interface ChromeRuntimeApi {
    sendMessage(message: unknown): Promise<unknown>;
    addMessageListener(
        listener: (message: unknown, sendResponse: (response?: unknown) => void) => boolean | void,
    ): void;
}

class DefaultStorage implements ChromeStorageApi {
    async getLocal<T>(key: string): Promise<T | undefined> {
        const values = await chrome.storage.local.get(key);
        return values[key] as T | undefined;
    }

    async setLocal(key: string, value: unknown): Promise<void> {
        await chrome.storage.local.set({ [key]: value });
    }
}

class DefaultUserScripts implements ChromeUserScriptsApi {
    isAvailable(): boolean {
        return typeof chrome.userScripts !== 'undefined';
    }

    private api(): typeof chrome.userScripts {
        if (!this.isAvailable()) {
            throw new Error('The User Scripts API is not available in this browser.');
        }
        return chrome.userScripts;
    }

    async hasPermission(): Promise<boolean> {
        return chrome.permissions.contains({ permissions: ['userScripts'] });
    }

    async requestPermission(): Promise<boolean> {
        return chrome.permissions.request({ permissions: ['userScripts'] });
    }

    async hasHostPermissions(matches: string[]): Promise<boolean> {
        return chrome.permissions.contains({ origins: matches });
    }

    async requestHostPermissions(matches: string[]): Promise<boolean> {
        return chrome.permissions.request({ origins: matches });
    }

    async getRegistered(): Promise<Array<{ id: string }>> {
        return (await this.api().getScripts()).map(script => ({ id: script.id }));
    }

    async register(scripts: UserScriptRegistration[]): Promise<void> {
        await this.api().register(scripts);
    }

    async update(scripts: UserScriptRegistration[]): Promise<void> {
        await this.api().update(scripts);
    }

    async unregister(ids: string[]): Promise<void> {
        await this.api().unregister({ ids });
    }
}

class DefaultRuntime implements ChromeRuntimeApi {
    sendMessage(message: unknown): Promise<unknown> {
        return chrome.runtime.sendMessage(message);
    }

    addMessageListener(
        listener: (message: unknown, sendResponse: (response?: unknown) => void) => boolean | void,
    ): void {
        chrome.runtime.onMessage.addListener((message, _sender, sendResponse) =>
            listener(message, sendResponse));
    }
}

/**
 * Facade over Chrome extension APIs used by this extension.
 *
 * Wraps Chrome-specific surfaces such as `chrome.tabs` / `chrome.windows`
 * (via {@link ChromeTabApi}) and popup lifecycle helpers. Keep web platform
 * APIs (e.g. clipboard) on {@link BrowserApi} instead.
 */
export interface ChromeApi {
    tabs: ChromeTabApi;
    storage: ChromeStorageApi;
    userScripts: ChromeUserScriptsApi;
    runtime: ChromeRuntimeApi;
    closePopup(): void;
}

class DefaultTabs extends ChromeTabApi {
    async get(): Promise<Tab[]> {
        const chromeTabs = await chrome.tabs.query({});
        return chromeTabs 
            .map(tab => this.toTab(tab));
    }
    async getCurrent(): Promise<Tab | undefined> {
        const [currentTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return currentTab ? this.toTab(currentTab) : undefined;
    }
    private toTab(tab: chrome.tabs.Tab): Tab {
        return {
            id: tab.id!,
            windowId: tab.windowId,
            title: tab.title || '',
            url: tab.url,
            lastAccessed: tab.lastAccessed,
            icon: tab.favIconUrl,
            splitViewId: tab.splitViewId,
            active: tab.active,
        };
    }
    private async activateTab(tabId: number, focusWindow: boolean): Promise<void> {
        const tab = await chrome.tabs.get(tabId);
        await chrome.tabs.update(tabId, { active: true });
        if (focusWindow) {
            await chrome.windows.update(tab.windowId, { focused: true });
        }
        // Discarded tabs may stay blank after activation; mirror native tab switching.
        if (tab.discarded) {
            await chrome.tabs.reload(tabId);
        }
    }

    async activate(tabId: number): Promise<void> {
        await this.activateTab(tabId, true);
    }

    async activateWithoutFocus(tabId: number): Promise<void> {
        await this.activateTab(tabId, false);
    }

    async move(direction: MoveTabDirection, tabId: number): Promise<void> {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!activeTab || activeTab.index === undefined || activeTab.windowId === undefined) {
            return;
        }

        // Moving the active tab itself is a simple adjacent shift.
        if (tabId === activeTab.id) {
            await this.shift(direction, tabId);
            return;
        }

        const tab = await chrome.tabs.get(tabId);
        // chrome.tabs.move removes the tab first, then inserts at index.
        // If the tab is currently left of active in the same window, active's
        // index shifts down by 1 before insertion — adjust the target accordingly.
        const movingFromLeftInSameWindow =
            tab.windowId === activeTab.windowId && tab.index < activeTab.index;

        const targetIndex = direction === 'toTheRight'
            ? (movingFromLeftInSameWindow ? activeTab.index : activeTab.index + 1)
            : (movingFromLeftInSameWindow ? Math.max(0, activeTab.index - 1) : activeTab.index);

        await chrome.tabs.move(tabId, {
            index: targetIndex,
            windowId: activeTab.windowId,
        });
    }

    async shift(direction: MoveTabDirection, tabId: number): Promise<void> {
        const tab = await chrome.tabs.get(tabId);
        if (tab.index === undefined || tab.windowId === undefined) {
            return;
        }
        const targetIndex = direction === 'toTheRight'
            ? tab.index + 1
            : Math.max(0, tab.index - 1);
        await chrome.tabs.move(tabId, {
            index: targetIndex,
            windowId: tab.windowId,
        });
    }

    async breakIntoNewWindow(tabId: number): Promise<void> {
        await chrome.windows.create({ tabId });
    }

    async close(tabId: number): Promise<void> {
        await chrome.tabs.remove(tabId);
    }

    async updateUrl(tabId: number, url: string): Promise<void> {
        await chrome.tabs.update(tabId, { url });
    }

    async toggleVimMode(): Promise<boolean> {
        const currentTab = await this.getCurrent();
        if (!currentTab) {
            throw new Error('No active tab is available.');
        }
        return chrome.tabs.sendMessage(currentTab.id, { type: TOGGLE_VIM_MODE_MESSAGE });
    }

    async getVimModeEnabled(): Promise<boolean> {
        const currentTab = await this.getCurrent();
        if (!currentTab) {
            throw new Error('No active tab is available.');
        }
        return chrome.tabs.sendMessage(currentTab.id, { type: GET_VIM_MODE_STATE_MESSAGE });
    }
};

class DefaultChrome implements ChromeApi {
    tabs: ChromeTabApi;
    storage: ChromeStorageApi;
    userScripts: ChromeUserScriptsApi;
    runtime: ChromeRuntimeApi;

    constructor() {
        this.tabs = new DefaultTabs();
        this.storage = new DefaultStorage();
        this.userScripts = new DefaultUserScripts();
        this.runtime = new DefaultRuntime();
    }

    closePopup(): void {
        window.close();
    }
}
export const Chrome = new DefaultChrome();