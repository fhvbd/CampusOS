import { useEffect, useState, type ReactNode } from 'react';
import { captureLegacyStorage, downloadLegacySnapshot, type LegacySnapshot } from './legacyMigration';
import { MIGRATION_SIGNAL_KEY, repository } from './repository';

type StartupState =
  | { status: 'loading' | 'ready' }
  | { status: 'confirm' | 'working'; snapshot: LegacySnapshot }
  | { status: 'failed' | 'readonly'; snapshot?: LegacySnapshot; message: string };

function migrationMessage(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return '浏览器存储空间不足，请释放空间后重试。';
  if (error instanceof DOMException && error.name === 'AbortError') return '数据库事务已中止，请重试。';
  return error instanceof Error ? error.message : '暂时无法打开本机数据库。';
}

export function RepositoryStartup({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StartupState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    async function prepare() {
      let snapshot: LegacySnapshot | undefined;
      try {
        if (!await repository.hasMigrated()) {
          snapshot = captureLegacyStorage(window.localStorage, window.location.origin);
          if (Object.values(snapshot.entries).some(entry => entry.raw !== null)) {
            if (!cancelled) setState({ status: 'confirm', snapshot });
            return;
          }
        }
        await repository.initialize(snapshot);
        if (!cancelled) setState({ status: 'ready' });
      } catch (error) {
        if (!cancelled) setState({ status: 'failed', snapshot, message: migrationMessage(error) });
      }
    }
    function checkMigration(event: StorageEvent) {
      if (event.key === MIGRATION_SIGNAL_KEY) void prepare();
    }
    void prepare();
    window.addEventListener('storage', checkMigration);
    return () => {
      cancelled = true;
      window.removeEventListener('storage', checkMigration);
    };
  }, []);

  async function startMigration() {
    let snapshot: LegacySnapshot | undefined;
    try {
      if (await repository.hasMigrated()) {
        await repository.initialize();
      } else {
        snapshot = captureLegacyStorage(window.localStorage, window.location.origin);
        setState({ status: 'working', snapshot });
        downloadLegacySnapshot(snapshot);
        await repository.initialize(snapshot);
      }
      setState({ status: 'ready' });
    } catch (error) {
      setState({ status: 'failed', snapshot, message: migrationMessage(error) });
    }
  }

  if (state.status === 'ready') return <>{children}</>;
  if (state.status === 'readonly') {
    return <>
      <aside className="bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
        旧数据只读预览。{state.message}{' '}
        <button className="underline" onClick={() => window.location.reload()}>返回迁移</button>
      </aside>
      {children}
    </>;
  }
  const snapshot = 'snapshot' in state ? state.snapshot : undefined;
  const failed = state.status === 'failed';
  const working = state.status === 'working' || state.status === 'loading';
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-6 text-slate-900">
      <section className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold">{failed ? '本机数据迁移未完成' : '准备本机存储'}</h1>
        {working && <p role="status">正在检查本机数据，请稍候。</p>}
        {state.status === 'confirm' && <p className="text-sm">
          此地址有旧版数据。请关闭其他 CampusOS 标签页，再下载恢复副本并迁移。副本可能含聊天和群消息原文，请保存在本机。
        </p>}
        {failed && <p role="alert" className="whitespace-pre-wrap text-sm text-rose-800">{state.message}</p>}
        {snapshot && <p className="text-xs text-slate-600">数据来源 {snapshot.origin}</p>}
        {!working && <div className="flex flex-wrap gap-3 text-sm">
          <button className="rounded-lg bg-slate-900 px-4 py-2 font-medium text-white" onClick={() => void startMigration()}>
            {failed ? '重试' : '下载快照并迁移'}
          </button>
          {failed && snapshot && <>
            <button className="rounded-lg border border-slate-300 px-4 py-2" onClick={() => downloadLegacySnapshot(snapshot)}>下载旧数据快照</button>
            <button className="rounded-lg border border-slate-300 px-4 py-2" onClick={async () => {
              try {
                if (await repository.enterReadOnly(snapshot)) {
                  setState({ status: 'readonly', snapshot, message: state.message });
                } else {
                  await repository.initialize();
                  setState({ status: 'ready' });
                }
              } catch (error) {
                setState({ status: 'failed', snapshot, message: migrationMessage(error) });
              }
            }}>查看旧数据</button>
          </>}
        </div>}
      </section>
    </main>
  );
}
