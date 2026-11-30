import { vi } from 'vitest';
import type { ChromeApi } from '@src/lib/Chrome';
import { ChromeTabApi } from '@src/lib/Chrome';
import type { Tab } from '@src/lib/Tab';
import { sortByLastAccessed } from '@src/lib/Util';

export function createMockChromeApi(tabs: Tab[] = [], currentTab?: Tab): ChromeApi {
  let openTabs = [...tabs];
  const localStorage = new Map<string, unknown>();

  const mockTabs: ChromeTabApi = {
    get: vi.fn().mockImplementation(async () => openTabs),
    getCurrent: vi.fn().mockResolvedValue(currentTab),
    activate: vi.fn().mockResolvedValue(undefined),
    activateWithoutFocus: vi.fn().mockResolvedValue(undefined),
    getByLastAccessed: vi.fn().mockImplementation(async () => sortByLastAccessed(openTabs)),
    move: vi.fn().mockImplementation(async (_direction: 'toTheRight' | 'toTheLeft', tabId: number) => {
      if (currentTab?.windowId !== undefined) {
        openTabs = openTabs.map(tab =>
          tab.id === tabId
            ? { ...tab, windowId: currentTab.windowId, active: false }
            : tab,
        );
      }
    }),
    shift: vi.fn().mockResolvedValue(undefined),
    breakIntoNewWindow: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockImplementation(async (tabId: number) => {
      openTabs = openTabs.filter(tab => tab.id !== tabId);
    }),
    updateUrl: vi.fn().mockResolvedValue(undefined),
    toggleVimMode: vi.fn().mockResolvedValue(true),
    getVimModeEnabled: vi.fn().mockResolvedValue(false),
  };
  return {
    tabs: mockTabs,
    storage: {
      getLocal: async <T>(key: string): Promise<T | undefined> => localStorage.get(key) as T | undefined,
      setLocal: async (key: string, value: unknown): Promise<void> => {
        localStorage.set(key, value);
      },
    },
    userScripts: {
      isAvailable: vi.fn().mockReturnValue(true),
      hasPermission: vi.fn().mockResolvedValue(true),
      requestPermission: vi.fn().mockResolvedValue(true),
      hasHostPermissions: vi.fn().mockResolvedValue(true),
      requestHostPermissions: vi.fn().mockResolvedValue(true),
      getRegistered: vi.fn().mockResolvedValue([]),
      register: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      unregister: vi.fn().mockResolvedValue(undefined),
    },
    runtime: {
      sendMessage: vi.fn().mockResolvedValue({ ok: true }),
      addMessageListener: vi.fn(),
    },
    closePopup: vi.fn(),
  };
}