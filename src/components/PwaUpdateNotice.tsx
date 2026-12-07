import { refreshPwa, usePwaState } from '../pwa/pwaRegistration';

export function PwaUpdateNotice() {
  const { update, message } = usePwaState();
  if (!update) return null;
  return (
    <aside className="relative z-20 mx-auto mt-3 flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" aria-live="polite">
      <div>
        <strong>{update === 'activating' ? '正在切换版本…' : '新版已就绪'}</strong>
        <p className="text-xs">{message || '保存当前编辑后，即可手动刷新。'}</p>
      </div>
      <button type="button" disabled={update === 'activating'} onClick={refreshPwa}
        className="shrink-0 rounded-lg bg-blue-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
        刷新应用
      </button>
    </aside>
  );
}
