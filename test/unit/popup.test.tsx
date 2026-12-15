import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Popup from '@pages/popup/Popup';
import { PAGE_SIZE, shortcutKeys } from '@src/lib/constants';
import type { Tab } from '@src/lib/Tab';
import { LAST_TAB_LIST_KEY, PopupPresenter, resolveShortcutAction } from '@src/pages/popup/PopupPresenter';
import { createMockBrowserApi } from './MockBrowser';
import { createMockChromeApi } from './MockChrome';

afterEach(() => {
  cleanup();
});

describe('Popup shortcut actions', () => {
  it('resolves key aliases to the same named action', () => {
    expect(resolveShortcutAction(',')).toBe('previousPage');
    expect(resolveShortcutAction('arrowleft')).toBe('previousPage');
    expect(resolveShortcutAction('j')).toBe('moveSelectionDown');
    expect(resolveShortcutAction('arrowdown')).toBe('moveSelectionDown');
    expect(resolveShortcutAction('x')).toBe('closeSelectedTab');
    expect(resolveShortcutAction('ctrl+w')).toBe('closeSelectedTab');
    expect(resolveShortcutAction('v')).toBe('toggleVimMode');
    expect(resolveShortcutAction('alt+]')).toBe('moveSelectedBesideActiveRight');
    expect(resolveShortcutAction('alt+[')).toBe('moveSelectedBesideActiveLeft');
    expect(resolveShortcutAction('shift+enter')).toBe('activateSelectedTabWithoutFocus');
    expect(resolveShortcutAction('Enter')).toBeUndefined();
    expect(resolveShortcutAction('g')).toBe('toggleHostnameGrouping');
  });

  it('allows n to select its assigned tab when there is no saved search', async () => {
    const tab: Tab = { id: 1, title: 'Docs', url: 'https://docs.example.com', lastAccessed: 1 };
    const presenter = new PopupPresenter(
      createMockChromeApi([tab]),
      createMockBrowserApi(),
    );
    presenter.tabManagementPresenter.setState({ tabList: [tab], tabKeyMap: new Map([[tab.id, 'n']]) });

    await presenter.onKeyPress('n');

    expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tab.id);
  });

  it('enables Vim mode on the active page and closes the popup', async () => {
    const chrome = createMockChromeApi();
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    await presenter.onKeyPress('v');

    expect(chrome.tabs.toggleVimMode).toHaveBeenCalledOnce();
    expect(chrome.closePopup).toHaveBeenCalledOnce();
    expect(presenter.tabManagementPresenter.s().errorMessage).toBeUndefined();
  });

  it('shows an error and keeps the popup open when Vim mode cannot be enabled', async () => {
    const chrome = createMockChromeApi();
    vi.mocked(chrome.tabs.toggleVimMode).mockRejectedValue(new Error('Restricted page'));
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    await presenter.onKeyPress('v');

    expect(presenter.tabManagementPresenter.s().errorMessage).toContain('Restricted page');
    expect(chrome.closePopup).not.toHaveBeenCalled();
  });

  it('shows the next Vim mode operation based on the active page state', async () => {
    const chrome = createMockChromeApi();
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());
    render(<Popup presenter={presenter} />);

    expect(screen.getByLabelText('Vim mode state unavailable')).toBeTruthy();
    await presenter.tabManagementPresenter.refreshVimModeState();
    expect(screen.getByLabelText('Turn Vim mode on').textContent).toContain('turn Vim mode on');

    vi.mocked(chrome.tabs.getVimModeEnabled).mockResolvedValue(true);
    await presenter.tabManagementPresenter.refreshVimModeState();
    expect(screen.getByLabelText('Turn Vim mode off').textContent).toContain('turn Vim mode off');
  });

  it('loads the tab list once when ensureTabListLoaded is called twice', async () => {
    const tab: Tab = { id: 1, title: 'Docs', url: 'https://docs.example.com', lastAccessed: 1 };
    const chrome = createMockChromeApi([tab]);
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    await Promise.all([presenter.ensureTabListLoaded(), presenter.ensureTabListLoaded()]);

    expect(chrome.tabs.getByLastAccessed).toHaveBeenCalledTimes(1);
    expect(presenter.tabManagementPresenter.s().tabList).toEqual([tab]);
  });

  it('paints the popup shell before the tab list resolves', async () => {
    let resolveTabs!: (tabs: Tab[]) => void;
    const tabsPromise = new Promise<Tab[]>(resolve => {
      resolveTabs = resolve;
    });
    const chrome = createMockChromeApi();
    vi.mocked(chrome.tabs.getByLastAccessed).mockReturnValue(tabsPromise);
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    void presenter.ensureTabListLoaded();
    render(<Popup presenter={presenter} />);

    expect(screen.getByText('Tab management')).toBeTruthy();
    expect(screen.queryByText('No open tabs')).toBeNull();
    expect(screen.queryByText('Docs')).toBeNull();

    resolveTabs([{ id: 1, title: 'Docs', url: 'https://docs.example.com', lastAccessed: 1 }]);
    expect(await screen.findByText('Docs')).toBeTruthy();
  });

  it('shows no open tabs after an empty list loads', async () => {
    const presenter = new PopupPresenter(createMockChromeApi([]), createMockBrowserApi());

    void presenter.ensureTabListLoaded();
    render(<Popup presenter={presenter} />);

    expect(await screen.findByText('No open tabs')).toBeTruthy();
  });

  it('persists the last tab list after a live fetch', async () => {
    const tab: Tab = { id: 1, title: 'Docs', url: 'https://docs.example.com', lastAccessed: 1, windowId: 10 };
    const chrome = createMockChromeApi([tab], tab);
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    await presenter.ensureTabListLoaded();

    expect(await chrome.storage.getLocal(LAST_TAB_LIST_KEY)).toEqual({
      tabList: [tab],
      currentTabId: tab.id,
      currentWindowId: tab.windowId,
    });
  });

  it('shows cached tabs while the live fetch is pending', async () => {
    const cachedTab: Tab = { id: 1, title: 'Cached', url: 'https://cached.example.com', lastAccessed: 1 };
    const liveTab: Tab = { id: 2, title: 'Live', url: 'https://live.example.com', lastAccessed: 2 };
    const chrome = createMockChromeApi([liveTab]);
    await chrome.storage.setLocal(LAST_TAB_LIST_KEY, {
      tabList: [cachedTab],
      currentTabId: cachedTab.id,
    });
    let resolveLive!: (tabs: Tab[]) => void;
    vi.mocked(chrome.tabs.getByLastAccessed).mockReturnValue(new Promise(resolve => {
      resolveLive = resolve;
    }));
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    void presenter.ensureTabListLoaded();
    render(<Popup presenter={presenter} />);

    expect(await screen.findByText('Cached')).toBeTruthy();
    expect(screen.queryByText('Live')).toBeNull();

    resolveLive([liveTab]);
    expect(await screen.findByText('Live')).toBeTruthy();
    expect(screen.queryByText('Cached')).toBeNull();
  });

  it('does not let a stale cache overwrite a live tab list', async () => {
    const liveTab: Tab = { id: 2, title: 'Live', url: 'https://live.example.com', lastAccessed: 2 };
    const staleTab: Tab = { id: 1, title: 'Stale', url: 'https://stale.example.com', lastAccessed: 1 };
    const chrome = createMockChromeApi([liveTab]);
    const originalGetLocal = chrome.storage.getLocal.bind(chrome.storage);
    let resolveCache!: (value: unknown) => void;
    const cachePromise = new Promise(resolve => {
      resolveCache = resolve;
    });
    chrome.storage.getLocal = (async (key: string) => {
      if (key === LAST_TAB_LIST_KEY) {
        return cachePromise;
      }
      return originalGetLocal(key);
    }) as typeof chrome.storage.getLocal;
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());

    await presenter.ensureTabListLoaded();
    expect(presenter.tabManagementPresenter.s().tabList).toEqual([liveTab]);

    resolveCache({ tabList: [staleTab], currentTabId: staleTab.id });
    await cachePromise;
    await Promise.resolve();
    expect(presenter.tabManagementPresenter.s().tabList).toEqual([liveTab]);
  });
});

describe('Popup', () => {
  describe('Tablist', () => {
    const tabList: Tab[] = [
      { id: 1, title: 'Docs', url: 'https://docs.example.com/page', lastAccessed: 1000, icon: 'https://docs.example.com/favicon.ico', splitViewId: 900000001 },
      { id: 3, title: 'game', url: 'https://game.example.com/inbox', lastAccessed: 2000, icon: 'https://game.example.com/favicon.ico', splitViewId: 900000002 },
    ];
    // TODO: make these 3 setup's return object members.
    let chrome: ReturnType<typeof createMockChromeApi>;
    let browser: ReturnType<typeof createMockBrowserApi>;
    let presenter: PopupPresenter;

    function setup(tabs: Tab[] = tabList, currentTab?: Tab) {
      chrome = createMockChromeApi(tabs, currentTab);
      browser = createMockBrowserApi();
      presenter = new PopupPresenter(chrome, browser);
    }

    it('lists all tabs in all windows sorted by last accessed', async () => {
      setup();

      await renderAndWait(presenter);

      // Most recent tab (higher lastAccessed) should be listed first
      const items = await screen.findAllByRole('listitem') as HTMLLIElement[];
      const state = presenter.tabManagementPresenter.s();
      await expectTabItem(items[0], 'game', 'game.example.com', state.tabKeyMap.get(tabList[1].id)!, tabList[1].icon);
      await expectTabItem(items[1], 'Docs', 'docs.example.com', state.tabKeyMap.get(tabList[0].id)!, tabList[0].icon);
    });

    describe('hostname grouping', () => {
      const docsNew: Tab = { id: 3, title: 'Docs new', url: 'https://docs.example.com/new', lastAccessed: 40 };
      const docsOld: Tab = { id: 1, title: 'Docs old', url: 'https://Docs.Example.com/old', lastAccessed: 10 };
      const news: Tab = { id: 2, title: 'News', url: 'https://news.example.com/', lastAccessed: 30 };
      const newsOld: Tab = { id: 4, title: 'News old', url: 'https://news.example.com/old', lastAccessed: 20 };
      const wwwDocs: Tab = { id: 6, title: 'WWW docs', url: 'https://www.docs.example.com/', lastAccessed: 15 };
      const blank: Tab = { id: 5, title: 'Blank', url: 'about:blank', lastAccessed: 5 };
      const groupedTabs = [docsNew, news, newsOld, wwwDocs, docsOld, blank];

      function tabTitles(): string[] {
        return (screen.getAllByRole('listitem') as HTMLLIElement[])
          .filter(item => !item.getAttribute('aria-label')?.startsWith('Host '))
          .map(item => item.querySelector('.text-xs')?.textContent ?? '');
      }

      it('suggests g to group tabs by hostname, most recent host first', async () => {
        setup(groupedTabs, docsNew);

        await renderAndWaitForTitle(presenter, 'Docs new');

        const hint = screen.getByLabelText('Group by hostname');
        expect(within(hint).getByText('g')).toBeTruthy();
        expect(hint.textContent).toContain('group by host');
        expect([...presenter.tabManagementPresenter.s().tabKeyMap.values()]).not.toContain('g');

        const selectedTabId = presenter.tabManagementPresenter.s().selectedTabId;
        fireEvent.keyDown(document, { key: 'g' });

        expect(presenter.tabManagementPresenter.s().groupByHostname).toBe(true);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(selectedTabId);
        expect(presenter.tabManagementPresenter.s().tabList.map(tab => tab.id)).toEqual([3, 1, 2, 4, 6, 5]);
        expect(tabTitles()).toEqual(['Docs new', 'Docs old', 'News', 'News old', 'WWW docs', 'Blank']);
        expect(screen.getAllByRole('listitem', { name: /^Host / }).map(item => item.textContent)).toEqual([
          'docs.example.com',
          'news.example.com',
          'www.docs.example.com',
          'no hostname',
        ]);
        expect(screen.getByLabelText('Grouped by hostname').textContent).toContain('g');
        expect(chrome.closePopup).not.toHaveBeenCalled();

        fireEvent.keyDown(document, { key: '?', shiftKey: true });
        const helpItem = within(await screen.findByRole('dialog', { name: 'Shortcut help' }))
          .getByText(/Group tabs by hostname, most recent host first/)
          .closest('li')!;
        expect(within(helpItem).getByText('g')).toBeTruthy();

        fireEvent.keyDown(document, { key: 'g' });

        expect(presenter.tabManagementPresenter.s().groupByHostname).toBe(false);
        expect(presenter.tabManagementPresenter.s().tabList.map(tab => tab.id)).toEqual([3, 2, 4, 6, 1, 5]);
        expect(screen.queryByRole('listitem', { name: /^Host / })).toBeNull();
        expect(screen.getByLabelText('Group by hostname')).toBeTruthy();
      });

      it('keeps hostname grouping when the tab list is refreshed', async () => {
        setup(groupedTabs, docsNew);
        await renderAndWaitForTitle(presenter, 'Docs new');

        fireEvent.keyDown(document, { key: 'g' });
        await presenter.tabManagementPresenter.fetchTabList({ preservePage: true });

        expect(presenter.tabManagementPresenter.s().groupByHostname).toBe(true);
        expect(presenter.tabManagementPresenter.s().tabList.map(tab => tab.id)).toEqual([3, 1, 2, 4, 6, 5]);
      });

      it('follows the selected tab onto its new page when grouping moves it', async () => {
        const bigTabs: Tab[] = [
          { id: 1, title: 'Big 1', url: 'https://big.example/1', lastAccessed: 200 },
          ...Array.from({ length: 10 }, (_, index) => ({
            id: index + 2,
            title: `Big ${index + 2}`,
            url: `https://big.example/${index + 2}`,
            lastAccessed: 80 - index,
          })),
        ];
        const late: Tab = { id: 100, title: 'Late', url: 'https://late.example/', lastAccessed: 99 };
        setup([late, ...bigTabs], bigTabs[0]);

        await renderAndWaitForTitle(presenter, 'Big 1');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(late.id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);

        fireEvent.keyDown(document, { key: 'g' });

        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(late.id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expect(await screen.findByText('Late')).toBeTruthy();
        expect(screen.queryByText('Big 1')).toBeNull();
        expect(screen.getByRole('listitem', { name: 'Host late.example' })).toBeTruthy();

        fireEvent.keyDown(document, { key: 'g' });

        expect(presenter.tabManagementPresenter.s().groupByHostname).toBe(false);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expect(await screen.findByText('Big 1')).toBeTruthy();
        expect(screen.getByText('Late')).toBeTruthy();
      });

      it('repeats the hostname header when a group continues on the next page', async () => {
        const tabs = makeTabs(PAGE_SIZE + 1);
        setup(tabs, tabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');
        fireEvent.keyDown(document, { key: 'g' });

        expect(screen.getByRole('listitem', { name: 'Host example.com' })).toBeTruthy();

        fireEvent.keyDown(document, { key: '.' });

        expect(await screen.findByText('Tab 11')).toBeTruthy();
        expect(screen.getByRole('listitem', { name: 'Host example.com' })).toBeTruthy();
      });
    });

    it('displays a link icon and split view ID next to the hostname', async () => {
      setup();

      await renderAndWait(presenter);

      const items = await screen.findAllByRole('listitem') as HTMLLIElement[];
      expect(within(items[0]).getByLabelText('Split view 2').textContent).toBe('🔗2');
      expect(within(items[1]).getByLabelText('Split view 1').textContent).toBe('🔗1');
    });

    it('does not display the split view none sentinel', async () => {
      const tabs = [{ ...tabList[0], splitViewId: -1 }];
      setup(tabs);

      await renderAndWaitForTitle(presenter, 'Docs');

      const item = (await screen.findByText('Docs')).closest('li')!;
      expect(within(item).queryByLabelText('Split view -1')).toBeNull();
      expect(within(item).getByText('docs.example.com')).toBeTruthy();
    });

    it('displays each tab icon when available', async () => {
      setup();

      await renderAndWait(presenter);

      const items = await screen.findAllByRole('listitem') as HTMLLIElement[];
      expect((items[0].querySelector('img') as HTMLImageElement).src).toBe(tabList[1].icon);
      expect((items[1].querySelector('img') as HTMLImageElement).src).toBe(tabList[0].icon);
    });

    it('displays the window ID for tabs in a different window', async () => {
      const tabs = [
        { ...tabList[0], windowId: 10 },
        { ...tabList[1], windowId: 20 },
      ];
      setup(tabs, tabs[1]);

      await renderAndWaitForTitle(presenter, 'game');

      expect(screen.getByLabelText('Window 1').textContent).toBe('🪟1');
      expect(screen.queryByLabelText('Window 2')).toBeNull();
    });

    it('displays a duplicate indicator ordered by older tab first', async () => {
      const tabs = [
        { id: 10, title: 'New copy', url: 'https://docs.example.com/page#later', lastAccessed: 3000 },
        { id: 2, title: 'Old copy', url: 'https://docs.example.com/page#earlier', lastAccessed: 1000 },
        { id: 5, title: 'Unique', url: 'https://unique.example.com/', lastAccessed: 2000 },
      ];
      setup(tabs);

      await renderAndWaitForTitle(presenter, 'New copy');

      const oldCopy = (await screen.findByText('Old copy')).closest('li')!;
      const newCopy = (await screen.findByText('New copy')).closest('li')!;
      const unique = (await screen.findByText('Unique')).closest('li')!;

      expect(within(oldCopy).getByLabelText('Duplicate 1').textContent).toBe('⧉1');
      expect(within(newCopy).getByLabelText('Duplicate 2').textContent).toBe('⧉2');
      expect(within(unique).queryByLabelText(/Duplicate/)).toBeNull();
    });

    it('treats URLs that differ only by fragment as duplicates', async () => {
      const tabs = [
        { id: 1, title: 'With fragment', url: 'https://example.com/a#section', lastAccessed: 2000 },
        { id: 2, title: 'Without fragment', url: 'https://example.com/a', lastAccessed: 1000 },
      ];
      setup(tabs);

      await renderAndWaitForTitle(presenter, 'With fragment');

      expect(screen.getByLabelText('Duplicate 1').textContent).toBe('⧉1');
      expect(screen.getByLabelText('Duplicate 2').textContent).toBe('⧉2');
    });

    it('shows duplicate indicators using the full tab list across pages', async () => {
      const pageTabs = makeTabs(PAGE_SIZE - 1);
      const tabs = [
        { id: 100, title: 'Dup A', url: 'https://dup.example.com/page#one', lastAccessed: 2000 },
        ...pageTabs,
        { id: 101, title: 'Dup B', url: 'https://dup.example.com/page#two', lastAccessed: 1 },
      ];
      setup(tabs);

      await renderAndWaitForTitle(presenter, 'Dup A');
      expect(within((await screen.findByText('Dup A')).closest('li')!).getByLabelText('Duplicate 1').textContent).toBe('⧉1');

      fireEvent.keyDown(document, { key: '.' });
      expect(within((await screen.findByText('Dup B')).closest('li')!).getByLabelText('Duplicate 2').textContent).toBe('⧉2');
    });

    it('shows a footer legend only for indicators visible on the current page', async () => {
      const tabs = [
        { id: 1, title: 'Docs', url: 'https://docs.example.com/page', lastAccessed: 1000, windowId: 10, splitViewId: 900000001 },
        { id: 2, title: 'Docs copy', url: 'https://docs.example.com/page#copy', lastAccessed: 3000, windowId: 10 },
        { id: 3, title: 'Other window', url: 'https://other.example.com/', lastAccessed: 2000, windowId: 20 },
      ];
      setup(tabs, tabs[0]);

      await renderAndWaitForTitle(presenter, 'Docs copy');

      const legend = screen.getByLabelText('Indicator legend');
      expect(legend.textContent).toContain('● current');
      expect(legend.textContent).toContain('🪟 other window');
      expect(legend.textContent).toContain('🔗 split view');
      expect(legend.textContent).toContain('⧉ duplicate');
    });

    it('hides footer legend entries for indicators not visible on the current page', async () => {
      const tabs = [
        { id: 1, title: 'Unique', url: 'https://unique.example.com/', lastAccessed: 1000, windowId: 10 },
      ];
      setup(tabs, tabs[0]);

      await renderAndWaitForTitle(presenter, 'Unique');

      const legend = screen.getByLabelText('Indicator legend');
      expect(legend.textContent).toContain('● current');
      expect(legend.textContent).not.toContain('other window');
      expect(legend.textContent).not.toContain('split view');
      expect(legend.textContent).not.toContain('duplicate');
    });

    it('selects the correct tab when a key is pressed', async () => {
      setup();

      await renderAndWait(presenter);
      const secondTabKey = presenter.tabManagementPresenter.s().tabKeyMap.get(tabList[1].id);
      fireEvent.keyDown(document, { key: secondTabKey });
      const item = (await screen.findByText(tabList[1].title)).closest('li')!;
      expect(item.classList.contains('selected')).toBe(true);
    });

    it('moves selection with the up and down arrow keys', async () => {
      setup();

      await renderAndWaitForTitle(presenter, 'game');

      fireEvent.keyDown(document, { key: 'ArrowDown' });
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabList[0].id);

      fireEvent.keyDown(document, { key: 'ArrowUp' });
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabList[1].id);
    });

    it('selects a tab when its row is clicked', async () => {
      setup();

      await renderAndWaitForTitle(presenter, 'game');

      const docsItem = (await screen.findByText(tabList[0].title)).closest('li')!;
      fireEvent.click(docsItem);

      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabList[0].id);
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
    });

    it('selects the previously visited tab after loading', async () => {
      const currentTab = tabList[1]; // most recently accessed
      const previousTab = tabList[0]; // visited before current
      setup(tabList, currentTab);

      await renderAndWait(presenter);

      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(previousTab.id);
    });

    it('emphasizes the current tab without selecting it by default', async () => {
      const currentTab = tabList[1];
      const previousTab = tabList[0];
      setup(tabList, currentTab);

      await renderAndWait(presenter);

      const currentItem = (await screen.findByText(currentTab.title)).closest('li')!;
      const previousItem = (await screen.findByText(previousTab.title)).closest('li')!;

      expect(currentItem.getAttribute('aria-current')).toBe('true');
      expect(currentItem.classList.contains('current')).toBe(true);
      expect(currentItem.classList.contains('selected')).toBe(false);
      expect(within(currentItem).getByLabelText('Current tab').textContent).toBe('●');

      expect(previousItem.getAttribute('aria-current')).toBeNull();
      expect(previousItem.classList.contains('current')).toBe(false);
      expect(previousItem.classList.contains('selected')).toBe(true);
      expect(within(previousItem).queryByLabelText('Current tab')).toBeNull();
    });

    it('shows a dimmer indicator for a tab that is active in another window', async () => {
      const here = { id: 1, title: 'Here', url: 'https://here.example.com/', lastAccessed: 3000, windowId: 10, active: true };
      const there = { id: 2, title: 'There', url: 'https://there.example.com/', lastAccessed: 2000, windowId: 20, active: true };
      const background = { id: 3, title: 'Background', url: 'https://bg.example.com/', lastAccessed: 1000, windowId: 20, active: false };
      setup([here, there, background], here);

      await renderAndWaitForTitle(presenter, 'Here');

      const hereItem = (await screen.findByText('Here')).closest('li')!;
      const thereItem = (await screen.findByText('There')).closest('li')!;
      const backgroundItem = (await screen.findByText('Background')).closest('li')!;

      const current = within(hereItem).getByLabelText('Current tab');
      expect(current.textContent).toBe('●');
      expect(current.classList.contains('text-cyan-300')).toBe(true);
      expect(current.classList.contains('text-cyan-300/40')).toBe(false);
      expect(hereItem.classList.contains('current')).toBe(true);
      expect(hereItem.classList.contains('active-elsewhere')).toBe(false);
      expect(within(hereItem).queryByLabelText('Active in other window')).toBeNull();

      const elsewhere = within(thereItem).getByLabelText('Active in other window');
      expect(elsewhere.textContent).toBe('●');
      expect(elsewhere.classList.contains('text-cyan-300/40')).toBe(true);
      expect(thereItem.classList.contains('current')).toBe(false);
      expect(thereItem.classList.contains('active-elsewhere')).toBe(true);
      expect(within(thereItem).queryByLabelText('Current tab')).toBeNull();
      expect(within(thereItem).getByLabelText('Window 2').textContent).toBe('🪟2');

      expect(within(backgroundItem).queryByLabelText('Active in other window')).toBeNull();
      expect(within(backgroundItem).queryByLabelText('Current tab')).toBeNull();
      expect(backgroundItem.classList.contains('active-elsewhere')).toBe(false);

      expect(screen.getByLabelText('Indicator legend').textContent).toContain('● active elsewhere');

      const popupCss = readFileSync(resolve('src/pages/popup/index.css'), 'utf8');
      expect(popupCss).toMatch(/\.current\s*\{[^}]*box-shadow:\s*inset 3px 0 0 0 rgb\(34 211 238\);/);
      expect(popupCss).toMatch(/\.active-elsewhere\s*\{[^}]*box-shadow:\s*inset 3px 0 0 0 rgb\(34 211 238 \/ 0\.4\);/);
    });

    it('keeps current emphasis when that tab is also selected', async () => {
      setup(tabList, tabList[1]);

      await renderAndWait(presenter);
      fireEvent.keyDown(document, { key: presenter.tabManagementPresenter.s().tabKeyMap.get(tabList[1].id) });

      const currentItem = (await screen.findByText(tabList[1].title)).closest('li')!;
      expect(currentItem.classList.contains('current')).toBe(true);
      expect(currentItem.classList.contains('selected')).toBe(true);
    });

    it('hides the current indicator when that tab is on another page', async () => {
      const currentTab = { id: 99, title: 'Current far away', url: 'https://current.example.com/', lastAccessed: 1 };
      setup([...makeTabs(PAGE_SIZE), currentTab], currentTab);

      await renderAndWaitForTitle(presenter, 'Tab 1');

      expect(screen.queryByLabelText('Current tab')).toBeNull();
      expect(screen.queryByLabelText('Indicator legend')).toBeNull();

      fireEvent.keyDown(document, { key: '.' });

      const currentItem = (await screen.findByText(currentTab.title)).closest('li')!;
      expect(currentItem.classList.contains('current')).toBe(true);
      expect(within(currentItem).getByLabelText('Current tab').textContent).toBe('●');
      expect(screen.getByLabelText('Indicator legend').textContent).toContain('● current');
    });

    it('shows a compact ? help hint and keeps full instructions hidden by default', async () => {
      setup();

      await renderAndWait(presenter);

      expect(screen.getByLabelText('Toggle shortcut help')).toBeTruthy();
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();
      expect(screen.queryByText('Select next action:')).toBeNull();
    });

    it('toggles floating shortcut help with ?', async () => {
      setup();

      await renderAndWait(presenter);

      fireEvent.keyDown(document, { key: '?', shiftKey: true });

      const help = await screen.findByRole('dialog', { name: 'Shortcut help' });
      expect(within(help).getByText('Select next action:')).toBeTruthy();
      expect(within(help).getByText(/Move selection down\/up \(pages at edges\)/)).toBeTruthy();
      expect(within(help).getByText(/Enter search mode/)).toBeTruthy();
      expect(within(help).getByText(/Jump to next search match/)).toBeTruthy();
      const moveHelp = within(help).getByText(/Move selected tab to the right\/left of current tab/).closest('li')!;
      const keyLabel = within(moveHelp).getByText((content, element) =>
        element?.tagName === 'KBD' && element.textContent === ']'
      );
      expect(keyLabel.classList.contains('text-cyan-200')).toBe(true);
      expect(within(keyLabel.closest('li')!).getByText(/Move selected tab to the right\/left of current tab/)).toBeTruthy();

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();
    });

    it('closes floating help with Escape without dismissing the popup', async () => {
      setup();

      await renderAndWait(presenter);
      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(await screen.findByRole('dialog', { name: 'Shortcut help' })).toBeTruthy();

      const escapeEvent = createEvent.keyDown(document, { key: 'Escape' });
      fireEvent(document, escapeEvent);

      expect(escapeEvent.defaultPrevented).toBe(true);
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('closes floating help on selection change, page change, or search', async () => {
      const manyTabs = makeTabs(15);
      setup(manyTabs, manyTabs[0]);

      await renderAndWaitForTitle(presenter, 'Tab 1');
      // Current is Tab 1 → previous (pre-selected) is Tab 2
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(await screen.findByRole('dialog', { name: 'Shortcut help' })).toBeTruthy();

      const tabKey = presenter.tabManagementPresenter.s().tabKeyMap.get(manyTabs[0].id)!;
      fireEvent.keyDown(document, { key: tabKey });
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[0].id);
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(await screen.findByRole('dialog', { name: 'Shortcut help' })).toBeTruthy();

      fireEvent.keyDown(document, { key: 'j' });
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(await screen.findByRole('dialog', { name: 'Shortcut help' })).toBeTruthy();

      fireEvent.keyDown(document, { key: '.' });
      expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(await screen.findByRole('dialog', { name: 'Shortcut help' })).toBeTruthy();

      fireEvent.keyDown(document, { key: ',' });
      expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      expect(await screen.findByRole('dialog', { name: 'Shortcut help' })).toBeTruthy();

      fireEvent.keyDown(document, { key: '/' });
      expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');
      expect(screen.queryByRole('dialog', { name: 'Shortcut help' })).toBeNull();
    });

    it('activates the selected tab when Enter is pressed', async () => {
      setup();

      await renderAndWait(presenter);
      const state = presenter.tabManagementPresenter.s();
      fireEvent.keyDown(document, { key: state.tabKeyMap.get(tabList[1].id)! });
      fireEvent.keyDown(document, { key: 'Enter' });

      expect(chrome.tabs.activate).toHaveBeenCalledWith(tabList[1].id);
      await waitFor(() => expect(chrome.closePopup).toHaveBeenCalled());
    });

    it('shows the selected tab in its window on Shift+Enter without focusing or closing the popup', async () => {
      setup();

      await renderAndWait(presenter);
      const state = presenter.tabManagementPresenter.s();
      fireEvent.keyDown(document, { key: state.tabKeyMap.get(tabList[1].id)! });
      fireEvent.keyDown(document, { key: 'Enter', shiftKey: true });

      await waitFor(() => {
        expect(chrome.tabs.activateWithoutFocus).toHaveBeenCalledWith(tabList[1].id);
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('does not show the selected tab when Shift+Enter is pressed in search mode', async () => {
      setup();

      await renderAndWait(presenter);
      fireEvent.keyDown(document, { key: '/' });
      fireEvent.keyDown(document, { key: 'Enter', shiftKey: true });

      expect(chrome.tabs.activateWithoutFocus).not.toHaveBeenCalled();
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('documents Shift+Enter as showing the selected tab without focusing its window', async () => {
      setup();

      await renderAndWait(presenter);
      fireEvent.keyDown(document, { key: '?', shiftKey: true });

      const help = within(await screen.findByRole('dialog', { name: 'Shortcut help' }))
        .getByText(/Show the selected tab in its window without focusing it/)
        .closest('li')!;
      expect(within(help).getByText('Shift')).toBeTruthy();
      expect(within(help).getByText('Enter')).toBeTruthy();
    });

    it('closes the selected tab when Ctrl-W is pressed and refreshes the list', async () => {
      const tabs = makeTabs(3);
      setup(tabs, tabs[0]);
      const closedTab = tabs[1]; // pre-selected: previously visited

      await renderAndWaitForTitle(presenter, 'Tab 1');
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(closedTab.id);

      fireEvent.keyDown(document, { key: 'w', ctrlKey: true });

      expect(chrome.tabs.close).toHaveBeenCalledWith(closedTab.id);
      expect(chrome.closePopup).not.toHaveBeenCalled();
      await screen.findByText('Tab 3');
      expect(screen.queryByText(closedTab.title)).toBeNull();
      expect(presenter.tabManagementPresenter.s().tabList.map(tab => tab.id)).toEqual([1, 3]);
    });

    it('closes the selected tab when x is pressed, same as Ctrl-W', async () => {
      const tabs = makeTabs(3);
      setup(tabs, tabs[0]);
      const closedTab = tabs[1];

      await renderAndWaitForTitle(presenter, 'Tab 1');
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(closedTab.id);

      fireEvent.keyDown(document, { key: 'x' });

      expect(chrome.tabs.close).toHaveBeenCalledWith(closedTab.id);
      expect(chrome.closePopup).not.toHaveBeenCalled();
      await screen.findByText('Tab 3');
      expect(screen.queryByText(closedTab.title)).toBeNull();
      expect(presenter.tabManagementPresenter.s().tabList.map(tab => tab.id)).toEqual([1, 3]);

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      const help = await screen.findByRole('dialog', { name: 'Shortcut help' });
      expect(within(help).getByText(/Close selected tab/)).toBeTruthy();
      expect(within(help).getByText('x')).toBeTruthy();
    });

    it('retains the current page after closing a tab with Ctrl-W', async () => {
      const manyTabs = makeTabs(15);
      setup(manyTabs, manyTabs[0]);

      await renderAndWaitForTitle(presenter, 'Tab 1');

      fireEvent.keyDown(document, { key: '.' });
      expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);

      // Selection is still on page 1; j selects the first item on the current page.
      fireEvent.keyDown(document, { key: 'j' });
      const closedTab = manyTabs[10];
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(closedTab.id);

      fireEvent.keyDown(document, { key: 'w', ctrlKey: true });

      await waitFor(() => {
        expect(chrome.tabs.close).toHaveBeenCalledWith(closedTab.id);
        expect(presenter.tabManagementPresenter.s().tabList).toHaveLength(14);
      });
      expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
      expect(screen.queryByText(closedTab.title)).toBeNull();
      expect(await screen.findByText('Tab 12')).toBeTruthy();
    });

    it('copies the selected tab URL when Ctrl-C is pressed', async () => {
      const tabs = makeTabs(3);
      setup(tabs, tabs[0]);

      await renderAndWaitForTitle(presenter, 'Tab 1');
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[1].id);

      fireEvent.keyDown(document, { key: 'c', ctrlKey: true });

      await waitFor(() => expect(browser.clipboard.writeText).toHaveBeenCalledWith(tabs[1].url));
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('pastes a clipboard URL into the selected tab when Ctrl-V is pressed', async () => {
      const tabs = makeTabs(3);
      setup(tabs, tabs[0]);
      vi.mocked(browser.clipboard.readText).mockResolvedValue('https://pasted.example.com/page');

      await renderAndWaitForTitle(presenter, 'Tab 1');
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[1].id);

      fireEvent.keyDown(document, { key: 'v', ctrlKey: true });

      await waitFor(() => {
        expect(browser.clipboard.readText).toHaveBeenCalled();
        expect(chrome.tabs.updateUrl).toHaveBeenCalledWith(tabs[1].id, 'https://pasted.example.com/page');
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('pasted.example.com')).toBeTruthy();
    });

    it('shows a footer error when Ctrl-V clipboard text is not a URL', async () => {
      const tabs = makeTabs(3);
      setup(tabs, tabs[0]);
      vi.mocked(browser.clipboard.readText).mockResolvedValue('not a url');

      await renderAndWaitForTitle(presenter, 'Tab 1');

      fireEvent.keyDown(document, { key: 'v', ctrlKey: true });

      expect((await screen.findByRole('alert')).textContent).toBe('Not a URL to paste!');
      expect(chrome.tabs.updateUrl).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('shows a footer error when Ctrl-V clipboard text is empty', async () => {
      const tabs = makeTabs(3);
      setup(tabs, tabs[0]);
      vi.mocked(browser.clipboard.readText).mockResolvedValue('   ');

      await renderAndWaitForTitle(presenter, 'Tab 1');

      fireEvent.keyDown(document, { key: 'v', ctrlKey: true });

      expect((await screen.findByRole('alert')).textContent).toBe('Not a URL to paste!');
      expect(chrome.tabs.updateUrl).not.toHaveBeenCalled();
    });

    it('move selected tab to the right of current tab', async () => {
      await expectMoveSelectedTab(']', 'toTheRight');
    });

    it('move selected tab to the left of current tab', async () => {
      await expectMoveSelectedTab('[', 'toTheLeft');
    });

    it('brings the selected tab next to the active tab with Alt-] and Alt-[ without activating it', async () => {
      const _tabList: Tab[] = [...tabList,
        { id: 4, title: 'Music', url: 'https://music.example.com', lastAccessed: 1500 }
      ];
      setup(_tabList);

      await renderAndWait(presenter);
      const state = presenter.tabManagementPresenter.s();
      fireEvent.keyDown(document, { key: state.tabKeyMap.get(_tabList[2].id)! });

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      const help = within(await screen.findByRole('dialog', { name: 'Shortcut help' }))
        .getByText(/next to the active tab without activating it/)
        .closest('li')!;
      const altLabels = within(help).getAllByText('Alt');
      expect(altLabels.length).toBe(2);
      expect(within(help).getByText(']')).toBeTruthy();
      expect(within(help).getByText('[')).toBeTruthy();

      fireEvent.keyDown(document, { key: ']', altKey: true });
      await waitFor(() => {
        expect(chrome.tabs.move).toHaveBeenCalledWith('toTheRight', _tabList[2].id);
      });
      expect(chrome.tabs.shift).not.toHaveBeenCalled();
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();

      fireEvent.keyDown(document, { key: '[', altKey: true });
      await waitFor(() => {
        expect(chrome.tabs.move).toHaveBeenLastCalledWith('toTheLeft', _tabList[2].id);
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
      expect(chrome.tabs.move).toHaveBeenCalledTimes(2);
    });

    it('removes other-window indicators after an Alt-move from another window', async () => {
      const here = { id: 1, title: 'Here', url: 'https://here.example.com/', lastAccessed: 3000, windowId: 10, active: true };
      const there = { id: 2, title: 'There', url: 'https://there.example.com/', lastAccessed: 2000, windowId: 20, active: true };
      setup([here, there], here);

      await renderAndWaitForTitle(presenter, 'Here');
      fireEvent.keyDown(document, { key: presenter.tabManagementPresenter.s().tabKeyMap.get(there.id)! });
      fireEvent.keyDown(document, { key: ']', altKey: true });

      await waitFor(() => {
        const movedTab = presenter.tabManagementPresenter.s().tabList.find(tab => tab.id === there.id);
        expect(movedTab?.windowId).toBe(here.windowId);
      });

      const movedItem = (await screen.findByText('There')).closest('li')!;
      expect(within(movedItem).queryByLabelText('Window 2')).toBeNull();
      expect(within(movedItem).queryByLabelText('Active in other window')).toBeNull();
      expect(movedItem.classList.contains('active-elsewhere')).toBe(false);
    });

    it('moves the already active tab with Alt-] without activating or closing the popup', async () => {
      const currentTab = tabList[1];
      setup(tabList, currentTab);

      await renderAndWaitForTitle(presenter, 'game');
      fireEvent.keyDown(document, { key: presenter.tabManagementPresenter.s().tabKeyMap.get(currentTab.id)! });
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(currentTab.id);

      fireEvent.keyDown(document, { key: ']', altKey: true });
      await waitFor(() => {
        expect(chrome.tabs.move).toHaveBeenCalledWith('toTheRight', currentTab.id);
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('does not move or append text when Alt-] is pressed in search mode', async () => {
      setup();

      await renderAndWait(presenter);
      fireEvent.keyDown(document, { key: '/' });
      fireEvent.keyDown(document, { key: ']', altKey: true });

      expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');
      expect(chrome.tabs.move).not.toHaveBeenCalled();
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('moves the selected tab left and right with } and { without closing the popup', async () => {
      const _tabList: Tab[] = [...tabList,
        { id: 4, title: 'Music', url: 'https://music.example.com', lastAccessed: 1500 }
      ];
      setup(_tabList);

      await renderAndWait(presenter);
      const state = presenter.tabManagementPresenter.s();
      fireEvent.keyDown(document, { key: state.tabKeyMap.get(_tabList[2].id)! });

      fireEvent.keyDown(document, { key: '}', shiftKey: true });
      await waitFor(() => {
        expect(chrome.tabs.shift).toHaveBeenCalledWith('toTheRight', _tabList[2].id);
      });
      expect(chrome.tabs.move).not.toHaveBeenCalled();
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();

      fireEvent.keyDown(document, { key: '{', shiftKey: true });
      await waitFor(() => {
        expect(chrome.tabs.shift).toHaveBeenLastCalledWith('toTheLeft', _tabList[2].id);
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
      expect(chrome.tabs.shift).toHaveBeenCalledTimes(2);
    });

    it('moves the selected tab with } and { when it is already the active tab', async () => {
      const currentTab = tabList[1];
      setup(tabList, currentTab);

      await renderAndWaitForTitle(presenter, 'game');
      fireEvent.keyDown(document, { key: presenter.tabManagementPresenter.s().tabKeyMap.get(currentTab.id)! });
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(currentTab.id);

      fireEvent.keyDown(document, { key: '?', shiftKey: true });
      const moveHelp = within(await screen.findByRole('dialog', { name: 'Shortcut help' }))
        .getByText(/Move the selected tab right\/left without closing the popup/);
      expect(moveHelp.closest('li')?.getAttribute('aria-disabled')).not.toBe('true');

      fireEvent.keyDown(document, { key: '}', shiftKey: true });
      await waitFor(() => {
        expect(chrome.tabs.shift).toHaveBeenCalledWith('toTheRight', currentTab.id);
      });
      fireEvent.keyDown(document, { key: '{', shiftKey: true });
      await waitFor(() => {
        expect(chrome.tabs.shift).toHaveBeenLastCalledWith('toTheLeft', currentTab.id);
      });
      expect(chrome.tabs.move).not.toHaveBeenCalled();
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
    });

    it('moves the current active tab left and right with < and > without closing the popup', async () => {
      const currentTab = tabList[1];
      const selectedTab = tabList[0];
      setup(tabList, currentTab);

      await renderAndWaitForTitle(presenter, 'game');
      expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(selectedTab.id);

      fireEvent.keyDown(document, { key: '>' });
      await waitFor(() => {
        expect(chrome.tabs.move).toHaveBeenCalledWith('toTheRight', currentTab.id);
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();

      fireEvent.keyDown(document, { key: '<' });
      await waitFor(() => {
        expect(chrome.tabs.move).toHaveBeenLastCalledWith('toTheLeft', currentTab.id);
      });
      expect(chrome.tabs.activate).not.toHaveBeenCalled();
      expect(chrome.closePopup).not.toHaveBeenCalled();
      expect(chrome.tabs.move).toHaveBeenCalledTimes(2);
    });

    it('breaks the selected tab into a new window when ! is pressed', async () => {
      const _tabList: Tab[] = [...tabList,
        { id: 4, title: 'Music', url: 'https://music.example.com', lastAccessed: 1500 }
      ];
      setup(_tabList);

      await renderAndWait(presenter);
      const state = presenter.tabManagementPresenter.s();
      fireEvent.keyDown(document, { key: state.tabKeyMap.get(_tabList[2].id)! });
      fireEvent.keyDown(document, { key: '!', shiftKey: true });

      expect(chrome.tabs.breakIntoNewWindow).toHaveBeenCalledWith(_tabList[2].id);
      await waitFor(() => {
        expect(chrome.closePopup).toHaveBeenCalled();
      });
    });

    describe('j/k item navigation', () => {
      it('moves selection down with j and up with k within the visible page', async () => {
        const tabs = makeTabs(3);
        setup(tabs, tabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');

        // Current is Tab 1 → previous (pre-selected) is Tab 2
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[1].id);

        fireEvent.keyDown(document, { key: 'j' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[2].id);

        fireEvent.keyDown(document, { key: 'k' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[1].id);

        fireEvent.keyDown(document, { key: 'k' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[0].id);
      });

      it('clamps selection at the ends when there is no adjacent page', async () => {
        const tabs = makeTabs(3);
        setup(tabs, tabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');

        fireEvent.keyDown(document, { key: 'k' }); // Tab 2 → Tab 1
        fireEvent.keyDown(document, { key: 'k' }); // already first page/item
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[0].id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);

        fireEvent.keyDown(document, { key: 'j' });
        fireEvent.keyDown(document, { key: 'j' });
        fireEvent.keyDown(document, { key: 'j' }); // already last page/item
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(tabs[2].id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
      });

      it('jumps to page edges with J/K and changes page at the edge', async () => {
        const manyTabs = makeTabs(15);
        setup(manyTabs, manyTabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');
        // Current is Tab 1 → previous (pre-selected) is Tab 2
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);

        fireEvent.keyDown(document, { key: 'J', shiftKey: true });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[9].id);

        fireEvent.keyDown(document, { key: 'PageDown' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);

        fireEvent.keyDown(document, { key: 'J', shiftKey: true });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[14].id);

        fireEvent.keyDown(document, { key: 'K', shiftKey: true });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[10].id);

        fireEvent.keyDown(document, { key: 'PageUp' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
      });

      it('selects the nearest visible item with J/K when selection is off-page', async () => {
        const manyTabs = makeTabs(11);
        setup(manyTabs, manyTabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');

        fireEvent.keyDown(document, { key: '.' }); // move to next page
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);

        // Selection may still point at a previous-page tab; J selects the last visible item
        fireEvent.keyDown(document, { key: 'J', shiftKey: true });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[10].id);

        fireEvent.keyDown(document, { key: 'J', shiftKey: true });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[10].id); // last page — no further page
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
      });
    });

    describe('pagination', () => {
      it('reserves j, k, and x for navigation and close', () => {
        expect(shortcutKeys).not.toContain('j');
        expect(shortcutKeys).not.toContain('k');
        expect(shortcutKeys).not.toContain('x');
        expect(shortcutKeys.length).toBeGreaterThan(PAGE_SIZE);
      });

      it('shows at most 10 tabs on the first page', async () => {
        const manyTabs = makeTabs(11);
        setup(manyTabs);

        await renderAndWaitForTitle(presenter, 'Tab 1');

        expect(screen.getByText('Tab 1')).toBeTruthy();
        expect(screen.getByText('Tab 10')).toBeTruthy();
        expect(screen.queryByText('Tab 11')).toBeNull();
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
      });

      it('uses ., `,`, ArrowRight, and ArrowLeft for next and previous page', async () => {
        const manyTabs = makeTabs(15);
        setup(manyTabs, manyTabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');
        // Current is Tab 1 → previous (pre-selected) is Tab 2
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);

        fireEvent.keyDown(document, { key: '.' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);

        fireEvent.keyDown(document, { key: ',' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);

        fireEvent.keyDown(document, { key: 'ArrowRight' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);

        fireEvent.keyDown(document, { key: 'ArrowLeft' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[1].id);
      });

      it('navigates pages with . and , while keeping slot shortcut keys stable', async () => {
        const manyTabs = makeTabs(11);
        setup(manyTabs);

        await renderAndWaitForTitle(presenter, 'Tab 1');

        const firstPageFirstKey = presenter.tabManagementPresenter.s().tabKeyMap.get(manyTabs[0].id);
        expect(firstPageFirstKey).toBeTruthy();

        // . advances directly to the next page.
        fireEvent.keyDown(document, { key: '.' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[0].id);
        expect(screen.queryByText('Tab 1')).toBeNull();
        expect(await screen.findByText('Tab 11')).toBeTruthy();
        expect(presenter.tabManagementPresenter.s().tabKeyMap.get(manyTabs[10].id)).toBe(firstPageFirstKey);

        // , returns directly to the previous page without changing selection.
        fireEvent.keyDown(document, { key: ',' });
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[0].id);
        expect(await screen.findByText('Tab 1')).toBeTruthy();
        expect(presenter.tabManagementPresenter.s().tabKeyMap.get(manyTabs[0].id)).toBe(firstPageFirstKey);
      });
    });

    describe('search flow', () => {
      const searchTabs: Tab[] = [
        { id: 1, title: 'React Docs', url: 'https://react.example.com/docs', lastAccessed: 3000 },
        { id: 2, title: 'Game Hub', url: 'https://game.example.com', lastAccessed: 2000 },
        { id: 3, title: 'react patterns', url: 'https://patterns.example.com', lastAccessed: 1000 },
      ];

      it('enters search mode with / and shows a vim-style indicator', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });

        const indicator = screen.getByLabelText('Search');
        expect(indicator.textContent).toBe('/');
      });

      it('shows a no-matches indicator when the search query matches nothing', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        expect(screen.queryByLabelText('No search matches')).toBeNull();

        fireEvent.keyDown(document, { key: 'z' });
        expect(screen.getByLabelText('Search').textContent).toBe('/z');
        expect(screen.getByLabelText('No search matches').textContent).toContain('no matches');

        fireEvent.keyDown(document, { key: 'Backspace' });
        expect(screen.getByLabelText('Search').textContent).toBe('/');
        expect(screen.queryByLabelText('No search matches')).toBeNull();

        for (const key of ['g', 'a', 'm', 'e']) {
          fireEvent.keyDown(document, { key });
        }
        expect(screen.queryByLabelText('No search matches')).toBeNull();

        fireEvent.keyDown(document, { key: 'z' });
        expect(screen.getByLabelText('Search').textContent).toBe('/gamez');
        expect(screen.getByLabelText('No search matches').textContent).toContain('no matches');
      });

      it('updates the indicator while typing, selects the first match, and highlights it', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        fireEvent.keyDown(document, { key: 'g' });
        fireEvent.keyDown(document, { key: 'a' });
        fireEvent.keyDown(document, { key: 'm' });
        fireEvent.keyDown(document, { key: 'e' });

        expect(screen.getByLabelText('Search').textContent).toBe('/game');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);

        const item = await findHighlightedItem('game');
        expect(item.classList.contains('selected')).toBe(true);
        expect(item.textContent).toContain('Game Hub');
      });

      it('shows the inline search shortcuts while search mode is active', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        fireEvent.keyDown(document, { key: 'g' });

        const shortcuts = screen.getByLabelText('Search shortcuts');
        expect(shortcuts.textContent).toContain('Esc');
        expect(shortcuts.textContent).toContain('Enter');
        expect(shortcuts.textContent).toContain('keep');
        expect(shortcuts.textContent).toContain('copy');
        expect(shortcuts.textContent).toContain('Ctrl');
        expect(shortcuts.textContent).toContain('paste');
        expect(shortcuts.textContent).toContain('Backspace');
        expect(shortcuts.textContent).toContain('clear');
      });

      it('shows Enter last in the footer when the search prompt is empty and a last query exists', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }
        fireEvent.keyDown(document, { key: 'Enter' });
        fireEvent.keyDown(document, { key: '/' });

        const shortcuts = screen.getByLabelText('Search shortcuts');
        expect(shortcuts.textContent).toContain('last');
        expect(shortcuts.textContent).not.toContain('keep');
      });

      it('matches tab titles case-insensitively', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }

        expect(screen.getByLabelText('Search').textContent).toBe('/react');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);

        expectSelectedHighlight('react');
      });

      it('ends search mode on Enter without activating the selected tab', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);

        fireEvent.keyDown(document, { key: 'Enter' });

        expect(screen.queryByLabelText('Search')).toBeNull();
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);
        expect(chrome.tabs.activate).not.toHaveBeenCalled();
        expect(chrome.closePopup).not.toHaveBeenCalled();
      });

      it('prevents the browser default escape action while search mode is active', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        fireEvent.keyDown(document, { key: 'g' });

        const escapeEvent = createEvent.keyDown(document, { key: 'Escape' });
        fireEvent(document, escapeEvent);

        expect(escapeEvent.defaultPrevented).toBe(true);
        expect(screen.queryByLabelText('Search')).toBeNull();
        expect(chrome.closePopup).not.toHaveBeenCalled();
      });

      it('activates the first matching tab on Ctrl+Enter', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }

        fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true });

        expect(screen.queryByLabelText('Search')).toBeNull();
        await waitFor(() => {
          expect(chrome.tabs.activate).toHaveBeenCalledWith(searchTabs[0].id);
          expect(chrome.closePopup).toHaveBeenCalled();
        });
      });

      it.each([
        { key: 'w', label: 'Ctrl-W' },
        { key: 'Backspace', label: 'Ctrl-Backspace' },
      ])('clears the query with $label without closing the selected tab', async ({ key }) => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const typed of ['g', 'a', 'm', 'e']) {
          fireEvent.keyDown(document, { key: typed });
        }
        expect(screen.getByLabelText('Search').textContent).toBe('/game');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);

        const event = createEvent.keyDown(document, { key, ctrlKey: true });
        fireEvent(document, event);

        expect(event.defaultPrevented).toBe(true);
        expect(screen.getByLabelText('Search').textContent).toBe('/');
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');
        expect(presenter.tabManagementPresenter.s().lastSearchQuery).toBeUndefined();
        expect(presenter.tabManagementPresenter.s().highlightQuery).toBeUndefined();
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);
        expect(chrome.tabs.close).not.toHaveBeenCalled();
        expect(chrome.closePopup).not.toHaveBeenCalled();

        const reopenedPresenter = new PopupPresenter(chrome, browser);
        await reopenedPresenter.tabManagementPresenter.fetchTabList();
        await reopenedPresenter.onKeyPress('/');
        expect(reopenedPresenter.tabManagementPresenter.s().searchQuery).toBe('');
      });

      it('types x into the search query instead of closing a tab', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        fireEvent.keyDown(document, { key: 'x' });

        expect(screen.getByLabelText('Search').textContent).toBe('/x');
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('x');
        expect(chrome.tabs.close).not.toHaveBeenCalled();
      });

      it('pastes clipboard text into the search query with Ctrl-V', async () => {
        setup(searchTabs, searchTabs[0]);
        vi.mocked(browser.clipboard.readText).mockResolvedValue('game');

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        const pasteEvent = createEvent.keyDown(document, { key: 'v', ctrlKey: true });
        fireEvent(document, pasteEvent);

        await waitFor(() => {
          expect(screen.getByLabelText('Search').textContent).toBe('/game');
          expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);
        });
        expect(pasteEvent.defaultPrevented).toBe(true);
        expect(browser.clipboard.readText).toHaveBeenCalledOnce();
        expect(chrome.tabs.updateUrl).not.toHaveBeenCalled();
      });

      it('copies the current search query with Ctrl-C', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['g', 'a', 'm', 'e']) {
          fireEvent.keyDown(document, { key });
        }
        const copyEvent = createEvent.keyDown(document, { key: 'c', ctrlKey: true });
        fireEvent(document, copyEvent);

        await waitFor(() => {
          expect(browser.clipboard.writeText).toHaveBeenCalledWith('game');
        });
        expect(copyEvent.defaultPrevented).toBe(true);
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('game');
        expect(chrome.tabs.close).not.toHaveBeenCalled();
      });

      it('shows an error when the search query cannot be copied', async () => {
        setup(searchTabs, searchTabs[0]);
        vi.mocked(browser.clipboard.writeText).mockRejectedValue(new Error('Clipboard unavailable'));

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        fireEvent.keyDown(document, { key: 'g' });
        fireEvent.keyDown(document, { key: 'c', ctrlKey: true });

        expect(await screen.findByRole('alert')).toHaveProperty(
          'textContent',
          'Unable to copy search query: Clipboard unavailable',
        );
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('g');
      });

      it('shows an error when clipboard text cannot be read in search mode', async () => {
        setup(searchTabs, searchTabs[0]);
        vi.mocked(browser.clipboard.readText).mockRejectedValue(new Error('Clipboard unavailable'));

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        fireEvent.keyDown(document, { key: 'v', ctrlKey: true });

        expect(await screen.findByRole('alert')).toHaveProperty(
          'textContent',
          'Unable to paste search query: Clipboard unavailable',
        );
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');
      });

      it('does not close a tab when Ctrl-W is pressed on an empty search query', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');

        fireEvent.keyDown(document, { key: 'w', ctrlKey: true });

        expect(screen.getByLabelText('Search').textContent).toBe('/');
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');
        expect(chrome.tabs.close).not.toHaveBeenCalled();
      });

      it('deletes the last query character with Backspace and exits when empty', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['g', 'a', 'm', 'e']) {
          fireEvent.keyDown(document, { key });
        }
        expect(screen.getByLabelText('Search').textContent).toBe('/game');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);

        fireEvent.keyDown(document, { key: 'Backspace' });
        expect(screen.getByLabelText('Search').textContent).toBe('/gam');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);
        expectSelectedHighlight('gam');

        fireEvent.keyDown(document, { key: 'Backspace' });
        fireEvent.keyDown(document, { key: 'Backspace' });
        fireEvent.keyDown(document, { key: 'Backspace' });
        expect(screen.getByLabelText('Search').textContent).toBe('/');

        fireEvent.keyDown(document, { key: 'Backspace' });
        expect(screen.queryByLabelText('Search')).toBeNull();
        expect(presenter.tabManagementPresenter.s().lastSearchQuery).toBeUndefined();
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);
      });

      it('does not prefill the last search when entering search with /', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }
        fireEvent.keyDown(document, { key: 'Enter' });
        expect(presenter.tabManagementPresenter.s().lastSearchQuery).toBe('react');

        fireEvent.keyDown(document, { key: '/' });
        expect(screen.getByLabelText('Search').textContent).toBe('/');
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('');
      });

      it('fills the last search query when Enter is pressed on an empty search prompt', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }
        fireEvent.keyDown(document, { key: 'Enter' });
        expect(presenter.tabManagementPresenter.s().lastSearchQuery).toBe('react');

        fireEvent.keyDown(document, { key: '/' });
        expect(screen.getByLabelText('Search').textContent).toBe('/');

        fireEvent.keyDown(document, { key: 'Enter' });
        expect(screen.getByLabelText('Search').textContent).toBe('/react');
        expect(presenter.tabManagementPresenter.s().searchQuery).toBe('react');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);
        expectSelectedHighlight('react');
        expect(chrome.tabs.activate).not.toHaveBeenCalled();
        expect(chrome.closePopup).not.toHaveBeenCalled();
      });

      it('jumps to the next title match with n, highlights it, and wraps around', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByLabelText('Search')).toBeNull();
        expect(chrome.tabs.activate).not.toHaveBeenCalled();

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[2].id);
        expectSelectedHighlight('react');

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);
        expectSelectedHighlight('react');
      });

      it('restores the last search phrase when the popup is reopened', async () => {
        setup(searchTabs, searchTabs[0]);
        await presenter.tabManagementPresenter.fetchTabList();
        await presenter.onKeyPress('/');
        for (const key of 'react') {
          await presenter.onKeyPress(key);
        }

        const reopenedPresenter = new PopupPresenter(chrome, browser);
        await reopenedPresenter.tabManagementPresenter.fetchTabList();
        await reopenedPresenter.onKeyPress('/');

        expect(reopenedPresenter.tabManagementPresenter.s().searchQuery).toBe('');
        expect(reopenedPresenter.tabManagementPresenter.s().lastSearchQuery).toBe('react');

        await reopenedPresenter.onKeyPress('enter');
        expect(reopenedPresenter.tabManagementPresenter.s().searchQuery).toBe('react');

        await reopenedPresenter.onKeyPress('enter');
        await reopenedPresenter.onKeyPress('n');

        expect(reopenedPresenter.tabManagementPresenter.s().lastSearchQuery).toBe('react');
        expect(reopenedPresenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[2].id);
      });

      it('clears the highlight when another key changes selection but keeps the last search query', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of ['r', 'e', 'a', 'c', 't']) {
          fireEvent.keyDown(document, { key });
        }
        fireEvent.keyDown(document, { key: 'Enter' });

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[2].id);
        expectSelectedHighlight('react');

        fireEvent.keyDown(document, { key: 'k' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);
        expect(screen.queryByText((_, el) => el?.tagName === 'MARK')).toBeNull();

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[2].id);
        expectSelectedHighlight('react');
      });

      it('switches to the page that contains a typed search match', async () => {
        const manyTabs = makeTabs(PAGE_SIZE + 2);
        manyTabs[PAGE_SIZE].title = 'Unique Match Tab';
        setup(manyTabs, manyTabs[0]);

        await renderAndWaitForTitle(presenter, 'Tab 1');
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expect(screen.queryByText('Unique Match Tab')).toBeNull();

        fireEvent.keyDown(document, { key: '/' });
        for (const key of 'unique') {
          fireEvent.keyDown(document, { key });
        }

        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[PAGE_SIZE].id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        const item = await findHighlightedItem('unique');
        expect(item.classList.contains('selected')).toBe(true);
        expect(item.textContent).toContain('Unique Match Tab');
      });

      it('switches page when n jumps to a match on another page, including wrap-around', async () => {
        const manyTabs = makeTabs(PAGE_SIZE + 2);
        manyTabs[0].title = 'React Docs';
        manyTabs[PAGE_SIZE].title = 'react patterns';
        setup(manyTabs, manyTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);

        fireEvent.keyDown(document, { key: '/' });
        for (const key of 'react') {
          fireEvent.keyDown(document, { key });
        }
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[0].id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);

        fireEvent.keyDown(document, { key: 'Enter' });

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[PAGE_SIZE].id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(1);
        expectSelectedHighlight('react');

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(manyTabs[0].id);
        expect(presenter.tabManagementPresenter.s().pageIndex).toBe(0);
        expectSelectedHighlight('react');
      });

      it('matches hostname text and highlights the hostname', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of 'patterns.example') {
          fireEvent.keyDown(document, { key });
        }

        expect(screen.getByLabelText('Search').textContent).toBe('/patterns.example');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[2].id);

        const item = await findHighlightedItem('patterns.example');
        expect(item.classList.contains('selected')).toBe(true);
        expect(item.textContent).toContain('react patterns');
        expect(item.textContent).toContain('patterns.example.com');
      });

      it('matches hostnames case-insensitively', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const char of 'game.example') {
          const isLetter = /[a-z]/.test(char);
          fireEvent.keyDown(document, {
            key: isLetter ? char.toUpperCase() : char,
            shiftKey: isLetter,
          });
        }

        expect(screen.getByLabelText('Search').textContent).toBe('/GAME.EXAMPLE');
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[1].id);
        expectSelectedHighlight('GAME.EXAMPLE');
      });

      it('jumps to the next hostname match with n', async () => {
        const hostnameTabs: Tab[] = [
          { id: 1, title: 'Home', url: 'https://docs.example.com', lastAccessed: 3000 },
          { id: 2, title: 'Blog', url: 'https://blog.example.com', lastAccessed: 2000 },
          { id: 3, title: 'Shop', url: 'https://shop.example.com', lastAccessed: 1000 },
        ];
        setup(hostnameTabs, hostnameTabs[0]);

        await renderAndWaitForTitle(presenter, 'Home');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of 'example.com') {
          fireEvent.keyDown(document, { key });
        }
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(hostnameTabs[0].id);

        fireEvent.keyDown(document, { key: 'Enter' });

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(hostnameTabs[1].id);
        expectSelectedHighlight('example.com');

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(hostnameTabs[2].id);
        expectSelectedHighlight('example.com');

        fireEvent.keyDown(document, { key: 'n' });
        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(hostnameTabs[0].id);
        expectSelectedHighlight('example.com');
      });

      it('highlights title and hostname when both match', async () => {
        setup(searchTabs, searchTabs[0]);

        await renderAndWaitForTitle(presenter, 'React Docs');

        fireEvent.keyDown(document, { key: '/' });
        for (const key of 'react') {
          fireEvent.keyDown(document, { key });
        }

        expect(presenter.tabManagementPresenter.s().selectedTabId).toBe(searchTabs[0].id);
        const marks = screen.getAllByText(isHighlightMark('react'));
        expect(marks.length).toBeGreaterThanOrEqual(2);
        expect(marks.every(mark => mark.closest('li')?.classList.contains('selected'))).toBe(true);
      });
    });

    async function expectMoveSelectedTab(
      actionKey: string,
      direction: 'toTheRight' | 'toTheLeft',
    ) {
      const _tabList: Tab[] = [...tabList,
        { id: 4, title: 'Music', url: 'https://music.example.com', lastAccessed: 1500 }
      ];
      setup(_tabList);

      await renderAndWait(presenter);
      const state = presenter.tabManagementPresenter.s();
      fireEvent.keyDown(document, { key: state.tabKeyMap.get(_tabList[2].id)! });
      fireEvent.keyDown(document, { key: actionKey });

      expect(chrome.tabs.move).toHaveBeenCalledWith(direction, _tabList[2].id);
      await waitFor(() => {
        expect(chrome.tabs.activate).toHaveBeenCalledWith(_tabList[2].id);
        expect(chrome.closePopup).toHaveBeenCalled();
      });
      expect(vi.mocked(chrome.tabs.move).mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(chrome.tabs.activate).mock.invocationCallOrder[0]);
    }
  });
});

async function renderAndWait(
  presenter: PopupPresenter,
) {
  await renderAndWaitForTitle(presenter, 'game');
}

async function renderAndWaitForTitle(
  presenter: PopupPresenter,
  title: string,
) {
  void presenter.ensureTabListLoaded();
  render(<Popup presenter={presenter} />);
  await screen.findByText(title);
}

async function expectTabItem(item: HTMLLIElement, title: string, hostname: string, shortcut: string, icon?: string) {
  expect(within(item).getByText(title)).toBeTruthy();
  expect(within(item).getByText(hostname)).toBeTruthy();
  // Matcher requires the key label's full text to equal the shortcut (not a substring).
  within(item).getByText((text, el) => el?.tagName === 'KBD' && text === shortcut);
  if (icon) {
    const img = item.querySelector('img') as HTMLImageElement | null;
    expect(img).toBeTruthy();
    expect(img!.src).toBe(icon);
  }
}

function makeTabs(count: number): Tab[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    title: `Tab ${i + 1}`,
    url: `https://example.com/${i + 1}`,
    lastAccessed: 1000 - i,
  }));
}

function isHighlightMark(query: string) {
  const needle = query.toLowerCase();
  return (_: string, el: Element | null) =>
    el?.tagName === 'MARK' && el.textContent?.toLowerCase() === needle;
}

function expectSelectedHighlight(query: string) {
  const marks = screen.getAllByText(isHighlightMark(query));
  expect(marks.length).toBeGreaterThan(0);
  expect(marks.every(mark => mark.closest('li')?.classList.contains('selected'))).toBe(true);
}

async function findHighlightedItem(query: string): Promise<HTMLLIElement> {
  const marks = await screen.findAllByText(isHighlightMark(query));
  return marks[0].closest('li')!;
}
