import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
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
});
