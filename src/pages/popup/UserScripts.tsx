import { useEffect, useState } from 'preact/hooks';
import type { UserScriptDraft, UserScriptRunAt } from '@src/lib/UserScripts';
import type { UserScriptsPresenter } from './UserScriptsPresenter';

type UserScriptsProps = {
  presenter: UserScriptsPresenter;
  onUpOneLevel: () => void;
};

const EMPTY_DRAFT: UserScriptDraft = {
  name: '',
  matches: '',
  source: '',
  runAt: 'document_idle',
};

export default function UserScripts({ presenter, onUpOneLevel }: UserScriptsProps) {
  const state = useUserScriptsState(presenter);
  const [draft, setDraft] = useState<UserScriptDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);

  async function submit(event: Event) {
    event.preventDefault();
    setIsSaving(true);
    try {
      if (await presenter.saveScript(draft, editingId)) {
        setDraft(EMPTY_DRAFT);
        setEditingId(undefined);
      }
    } finally {
      setIsSaving(false);
    }
  }

  function editScript(scriptId: string) {
    const script = state.scripts.find(item => item.id === scriptId);
    if (!script) {
      return;
    }
    setEditingId(script.id);
    setDraft({
      name: script.name,
      matches: script.matches.join('\n'),
      source: script.source,
      runAt: script.runAt,
    });
  }

  return (
    <main className="mt-4 px-1">
      <button
        type="button"
        onClick={onUpOneLevel}
        className="mb-3 text-xs text-cyan-200 hover:text-cyan-100"
        aria-label="Up 1 level"
      >
        <kbd className="mr-1 rounded border border-cyan-400/60 px-1 font-mono">u</kbd>
        Up 1 level
      </button>
      <h1 className="mb-2 text-base font-semibold text-gray-100">User Scripts</h1>
      <p className="mb-3 text-[10px] text-gray-400">
        Scripts run on the listed websites. Review their source before saving.
      </p>
      {state.userScriptsApiStatus === 'disabled' && (
        <p role="status" className="mb-3 text-xs text-amber-300">
          User Scripts are not enabled. Enable them in extension settings.
        </p>
      )}

      <form onSubmit={event => void submit(event)} className="space-y-2 rounded-md border border-gray-700 bg-gray-800/50 p-2">
        <label className="flex flex-col gap-1 text-xs text-gray-300" htmlFor="user-script-name">
          Name
          <input
            id="user-script-name"
            required
            value={draft.name}
            onInput={event => setDraft({ ...draft, name: event.currentTarget.value })}
            className="rounded border border-gray-700 bg-gray-900 px-2 py-1.5 text-gray-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-300" htmlFor="user-script-matches">
          Website match patterns (one per line)
          <textarea
            id="user-script-matches"
            required
            rows={2}
            placeholder="https://example.com/*"
            value={draft.matches}
            onInput={event => setDraft({ ...draft, matches: event.currentTarget.value })}
            className="resize-y rounded border border-gray-700 bg-gray-900 px-2 py-1.5 font-mono text-[11px] text-gray-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-300" htmlFor="user-script-source">
          JavaScript source
          <textarea
            id="user-script-source"
            required
            rows={5}
            spellcheck={false}
            value={draft.source}
            onInput={event => setDraft({ ...draft, source: event.currentTarget.value })}
            className="resize-y rounded border border-gray-700 bg-gray-900 px-2 py-1.5 font-mono text-[11px] text-gray-100"
          />
        </label>
        <label className="flex items-center justify-between gap-2 text-xs text-gray-300" htmlFor="user-script-run-at">
          Run at
          <select
            id="user-script-run-at"
            value={draft.runAt}
            onChange={event => setDraft({ ...draft, runAt: event.currentTarget.value as UserScriptRunAt })}
            className="rounded border border-gray-700 bg-gray-900 px-2 py-1.5 text-gray-100"
          >
            <option value="document_start">Document start</option>
            <option value="document_end">Document end</option>
            <option value="document_idle">Document idle</option>
          </select>
        </label>
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={isSaving}
            className="rounded bg-cyan-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-cyan-600 disabled:opacity-50"
          >
            {editingId ? 'Save changes' : 'Add script'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setDraft(EMPTY_DRAFT);
                setEditingId(undefined);
              }}
              className="rounded border border-gray-600 px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-700"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {state.isLoading && <p className="mt-3 text-xs text-gray-400">Loading scripts…</p>}
      {!state.isLoading && state.scripts.length === 0 && (
        <p className="mt-3 text-xs text-gray-400">No user scripts have been added.</p>
      )}
      <ul className="mt-3 space-y-2">
        {state.scripts.map(script => (
          <li key={script.id} className="rounded-md border border-gray-700 bg-gray-800/50 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="break-all text-xs font-medium text-gray-100">{script.name}</span>
              <label className="flex shrink-0 items-center gap-1 text-[10px] text-gray-300">
                <input
                  type="checkbox"
                  aria-label={`Enable ${script.name}`}
                  checked={script.enabled}
                  onChange={event => void presenter.setEnabled(script.id, event.currentTarget.checked)}
                />
                Enabled
              </label>
            </div>
            <p className="mt-1 break-all font-mono text-[10px] text-gray-400">{script.matches.join(', ')}</p>
            <details className="mt-2 text-[10px] text-gray-300">
              <summary className="cursor-pointer">View source</summary>
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-950 p-2 font-mono">{script.source}</pre>
            </details>
            <div className="mt-2 flex gap-3">
              <button
                type="button"
                onClick={() => editScript(script.id)}
                className="text-[10px] text-cyan-200 hover:text-cyan-100"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => void presenter.deleteScript(script.id)}
                className="text-[10px] text-red-300 hover:text-red-200"
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>

      {state.errorMessage && (
        <div role="alert" className="mt-3 rounded border border-red-500/80 bg-red-950/40 p-2 text-xs text-red-200">
          {state.errorMessage}
        </div>
      )}
    </main>
  );
}

function useUserScriptsState(presenter: UserScriptsPresenter) {
  const [snapshot, setSnapshot] = useState(presenter.s);
  useEffect(() => {
    setSnapshot(presenter.s());
    const unsubscribe = presenter.subscribe(() => setSnapshot(presenter.s()));
    void presenter.load();
    void presenter.checkUserScriptsEnabled();
    return unsubscribe;
  }, [presenter]);
  return snapshot;
}
