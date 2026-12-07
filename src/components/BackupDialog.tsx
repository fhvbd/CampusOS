import { useEffect, useRef, useState } from 'react';
import { BACKUP_DOMAINS, backupService, PRIVATE_BACKUP_LABELS, type BackupV2 } from '../services/backupService';
import { useRepositoryValue } from '../storage/useRepositoryValue';

const button = 'rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold disabled:opacity-50';

export function BackupDialog({ mode, onClose }: { mode: 'export' | 'import'; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [backup, setBackup] = useState<BackupV2>();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof backupService.preview>>>();
  const [selected, setSelected] = useState(new Set<string>());
  const [includePrivate, setIncludePrivate] = useState(false);
  const [includeSnapshotPrivate, setIncludeSnapshotPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const snapshot = useRepositoryValue('restoreSnapshot', undefined);

  useEffect(() => { dialog.current?.showModal(); }, []);

  useEffect(() => {
    if (mode !== 'export') return;
    let active = true;
    void backupService.create(includePrivate).then(value => {
      if (active) setBackup(value);
    }).catch(error => {
      if (active) setError((error as Error).message);
    });
    return () => { active = false; };
  }, [includePrivate, mode]);

  async function run(operation: () => Promise<void>) {
    setError('');
    setStatus('');
    setBusy(true);
    try { await operation(); }
    catch (error) { setError(error instanceof Error ? error.message : '操作失败，请重试'); }
    finally { setBusy(false); }
  }

  const domains = backup?.domains ?? (preview?.mode === 'restore' ? preview.backup.domains : undefined);
  const counts = backup?.counts ?? (preview?.mode === 'restore' ? preview.backup.counts : undefined);
  const privateItems = backup?.privateItems ?? (preview?.mode === 'restore' ? preview.backup.privateItems : []);
  const privateCounts = backup?.privateCounts ?? (preview?.mode === 'restore' ? preview.backup.privateCounts : {});

  return (
    <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      aria-labelledby="backup-dialog-title" className="m-auto max-h-[85vh] w-[min(92vw,46rem)] overflow-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl backdrop:bg-black/40">
      <div className="flex items-center justify-between gap-4">
        <h2 id="backup-dialog-title" className="text-xl font-bold">{mode === 'export' ? '导出完整备份' : '导入备份'}</h2>
        <button type="button" className={button} disabled={busy} onClick={onClose}>关闭</button>
      </div>
      <div className="mt-4 space-y-3 text-sm">
        {mode === 'import' && (
          <label className="block">
            <span className="mr-2 font-bold">选择 CampusOS JSON 文件</span>
            <input type="file" accept=".json,application/json" disabled={busy} onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setPreview(undefined);
              setSelected(new Set());
              setIncludePrivate(false);
              void run(async () => { setPreview(await backupService.preview(file)); });
            }} />
          </label>
        )}

        {(mode === 'export' || privateItems.some(item => privateCounts[item] !== undefined)) && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={includePrivate} disabled={busy} onChange={event => {
              if (mode === 'export') setBackup(undefined);
              setError('');
              setIncludePrivate(event.target.checked);
            }} />
            {mode === 'export' ? '在备份中包含私密项' : '恢复文件中的私密项'}
          </label>
        )}

        {domains && counts && (
          <>
            <h3 className="font-bold">{preview?.mode === 'restore' ? '2.0.0 替换预览（本机 → 文件）' : '2.0.0 数据域清单'}</h3>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {domains.map(key => <li key={key} className="rounded-lg bg-slate-100 p-2">
                {BACKUP_DOMAINS[key]} {preview?.mode === 'restore' && `${preview.localCounts[key]} → `}{counts[key]}
              </li>)}
              {privateItems.map(key => <li key={key} className="rounded-lg bg-slate-100 p-2">{PRIVATE_BACKUP_LABELS[key]} {privateCounts[key]}</li>)}
            </ul>
            {preview?.mode === 'restore' && <p>确认后会先保存本机快照，并替换清单中的业务数据。可以在这里下载最近一次替换前的快照。</p>}
          </>
        )}

        {preview?.mode === 'merge' && (
          <>
            <h3 className="font-bold">1.0.0 合并预览</h3>
            <p>文件缺少 {preview.missing.map(key => BACKUP_DOMAINS[key]).join('、')}，将保留本机数据。</p>
            <details><summary>新增 {preview.added.length} 项</summary><ul>{preview.added.map(item => <li key={item.key}>{item.label}</li>)}</ul></details>
            <details><summary>相同 {preview.identical.length} 项</summary><ul>{preview.identical.map(item => <li key={item.key}>{item.label}</li>)}</ul></details>
            <p className="font-bold">冲突 {preview.conflicts.length} 项 · 默认保留本机</p>
            {preview.conflicts.map(item => (
              <details key={item.key} className="rounded-lg bg-slate-100 p-2">
                <summary>{item.label}</summary>
                <label className="my-2 flex items-center gap-2">
                  <input type="checkbox" checked={selected.has(item.key)} disabled={busy} onChange={event => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(item.key); else next.delete(item.key);
                    setSelected(next);
                  }} />使用文件中的值
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>本机<pre className="whitespace-pre-wrap wrap-anywhere rounded bg-white p-2">{JSON.stringify(item.local, null, 2)}</pre></div>
                  <div>文件<pre className="whitespace-pre-wrap wrap-anywhere rounded bg-white p-2">{JSON.stringify(item.incoming, null, 2)}</pre></div>
                </div>
              </details>
            ))}
          </>
        )}

        {!!preview?.warnings.length && <details><summary>引用与兼容提示（{preview.warnings.length}）</summary>
          <ul>{preview.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </details>}
        {mode === 'import' && snapshot && Object.values(snapshot.privateCounts).some(Boolean) && (
          <label className="flex items-center gap-2">
            <input type="checkbox" disabled={busy} checked={includeSnapshotPrivate}
              onChange={event => setIncludeSnapshotPrivate(event.target.checked)} />下载快照时包含私密项
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          {backup && <button type="button" disabled={busy} className={button} onClick={() => void run(async () => {
            await backupService.export(backup);
            setStatus('已请求下载完整备份');
          })}>下载 JSON</button>}
          {preview && <button type="button" disabled={busy} className={button} onClick={() => void run(async () => {
            await backupService.apply(preview, selected, includePrivate);
            setStatus(preview.mode === 'merge' ? '合并完成，已保存到本机' : '恢复完成，已保存到本机');
            setPreview(undefined);
          })}>{preview.mode === 'merge' ? '确认合并' : '确认替换'}</button>}
          {mode === 'import' && snapshot && <button type="button" disabled={busy} className={button} onClick={() => void run(() => backupService.exportSnapshot(includeSnapshotPrivate))}>下载替换前快照</button>}
        </div>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {status && <p role="status" className="text-emerald-700">{status}</p>}
      </div>
    </dialog>
  );
}
