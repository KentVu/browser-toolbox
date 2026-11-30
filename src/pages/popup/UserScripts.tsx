type UserScriptsProps = {
  onUpOneLevel: () => void;
};

export default function UserScripts({ onUpOneLevel }: UserScriptsProps) {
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
      <p className="text-xs text-gray-400">Manage scripts that run on selected websites.</p>
    </main>
  );
}
