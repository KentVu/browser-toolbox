import { useEffect } from 'preact/hooks';
import Home from './Home';
import Settings from './Settings';
import { TabManagement } from './TabManagement';
import { PopupPresenter } from './PopupPresenter';
import UserScripts from './UserScripts';

interface PopupProps {
  presenter: PopupPresenter;
}

export default function Popup({ presenter }: PopupProps) {
  const { page } = presenter.useNavigationState();

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"]')) {
        return;
      }

      const pressed = event.key.toLowerCase();
      let key: string;
      if (event.ctrlKey) {
        key = `ctrl+${pressed}`;
      } else if (event.altKey) {
        key = `alt+${pressed}`;
      } else if (event.shiftKey && pressed === 'enter') {
        key = 'shift+enter';
      } else if (event.shiftKey) {
        // Preserve existing uppercase letter shortcuts such as J and K.
        key = event.key;
      } else {
        key = pressed;
      }
      if (page === 'tabManagement') {
        const { showInstructions, searchQuery } = presenter.tabManagementPresenter.s();
        if (pressed === 'escape' && (showInstructions || searchQuery !== undefined)) {
          event.preventDefault();
        }
        const keysNeedingPreventDefault = new Set([
          'ctrl+w',
          'ctrl+c',
          'ctrl+v',
          'ctrl+backspace',
          'alt+]',
          'alt+[',
        ]);
        if (keysNeedingPreventDefault.has(key)) {
          event.preventDefault();
        }
      }
      void presenter.onKeyPress(key);
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [page, presenter]);

  return (
    <div className="w-[360px] min-h-[480px] p-2.5 bg-[#111113] text-white font-sans text-[13px] leading-tight">
      {page === 'tabManagement' && (
        <>
          <div className="mb-2 px-1 text-center">
            <p className="text-sm font-medium tracking-wide text-gray-200">Tab management</p>
          </div>
          <TabManagement presenter={presenter.tabManagementPresenter} />
        </>
      )}
      {page === 'home' && <Home presenter={presenter} />}
      {page === 'settings' && (
        <Settings
          presenter={presenter.settingsPresenter}
          onUpOneLevel={() => presenter.goUpOneLevel()}
        />
      )}
      {page === 'userScripts' && (
        <UserScripts
          presenter={presenter.userScriptsPresenter}
          onUpOneLevel={() => presenter.goUpOneLevel()}
        />
      )}
    </div>
  );
}
