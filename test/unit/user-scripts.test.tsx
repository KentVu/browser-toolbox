import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Popup from '@pages/popup/Popup';
import { PopupPresenter } from '@src/pages/popup/PopupPresenter';
import { createMockBrowserApi } from './MockBrowser';
import { createMockChromeApi } from './MockChrome';

afterEach(() => {
  cleanup();
});

describe('User Scripts page', () => {
  it('provides an editor for a script source', async () => {
    const presenter = new PopupPresenter(createMockChromeApi(), createMockBrowserApi());
    await presenter.ensureTabListLoaded();
    render(<Popup presenter={presenter} />);

    fireEvent.keyDown(document, { key: 'u' });
    await screen.findByRole('heading', { name: 'Home' });
    fireEvent.keyDown(document, { key: '3' });

    expect(await screen.findByLabelText('JavaScript source')).toBeTruthy();
  });

  it('does not warn when User Scripts is enabled but page access has not been granted', async () => {
    const chrome = createMockChromeApi([], {
      id: 1,
      title: 'Example',
      url: 'https://example.com/page',
    });
    vi.spyOn(chrome.userScripts, 'hasHostPermissions').mockResolvedValue(false);
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());
    await presenter.ensureTabListLoaded();
    render(<Popup presenter={presenter} />);

    fireEvent.keyDown(document, { key: 'u' });
    await screen.findByRole('heading', { name: 'Home' });
    fireEvent.keyDown(document, { key: '3' });

    await waitFor(() => {
      expect(presenter.userScriptsPresenter.s().pagePermissionStatus).toBe('allowed');
    });
    expect(chrome.userScripts.hasHostPermissions).not.toHaveBeenCalled();
    expect(screen.queryByText('User Scripts are not allowed on this page.')).toBeNull();
  });

  it('warns when the User Scripts API is disabled without checking page access', async () => {
    const chrome = createMockChromeApi([], {
      id: 1,
      title: 'Example',
      url: 'https://example.com/page',
    });
    vi.spyOn(chrome.userScripts, 'hasPermission').mockResolvedValue(false);
    vi.spyOn(chrome.userScripts, 'isAvailable').mockReturnValue(false);
    vi.spyOn(chrome.userScripts, 'hasHostPermissions').mockResolvedValue(false);
    const presenter = new PopupPresenter(chrome, createMockBrowserApi());
    await presenter.ensureTabListLoaded();
    render(<Popup presenter={presenter} />);

    fireEvent.keyDown(document, { key: 'u' });
    await screen.findByRole('heading', { name: 'Home' });
    fireEvent.keyDown(document, { key: '3' });

    expect(await screen.findByText('User Scripts are not allowed on this page.')).toBeTruthy();
    expect(chrome.userScripts.hasHostPermissions).not.toHaveBeenCalled();
  });
});
