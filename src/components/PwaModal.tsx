import { useState } from 'react';
import { Monitor, X } from 'lucide-react';
import { checkPwaUpdate, installPwa, refreshPwa, usePwaState } from '../pwa/pwaRegistration';

const platforms = {
  desktop: { label: 'Windows', guide: '在 Chrome 或 Edge 的地址栏或浏览器菜单中选择安装 CampusOS。安装后，从开始菜单或桌面打开。' },
  android: { label: 'Android', guide: '在 Chrome 菜单中选择「安装应用」或「添加到主屏幕」，再从主屏幕打开。' },
  ios: { label: 'iOS', guide: '在 Safari 的分享菜单中选择「添加到主屏幕」。' },
};

const statusText = {
  unsupported: '请使用 HTTPS 或本机地址打开生产版，以准备离线资源。',
  preparing: '正在下载离线所需的应用文件…',
  ready: '应用文件已就绪，可断网查看课表及新建、编辑待办。',
  failed: '离线资源准备失败，请联网后重新打开应用。',
};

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

export function PwaModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [platform, setPlatform] = useState<keyof typeof platforms>('desktop');
  const { status, update, installPrompt, installed, message } = usePwaState();
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4 backdrop-blur-md">
      <section role="dialog" aria-modal="true" aria-label="安装与离线使用" className="w-full max-w-lg space-y-5 rounded-3xl bg-white p-5 shadow-xl sm:p-6">
        <header className="flex items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 font-bold text-slate-900">
            <Monitor className="h-5 w-5 text-blue-700" />
            安装与离线使用
          </h3>
          <button type="button" onClick={onClose} aria-label="关闭安装说明" className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
          <p role="status">{statusText[status]}</p>
          <p className="text-xs">待办与课表保存在当前浏览器。模型服务需要联网。</p>
          {message && <p className="text-xs">{message}</p>}
          <div className="flex flex-wrap gap-2">
            {update && (
              <button type="button" disabled={update === 'activating'} onClick={refreshPwa}
                className="rounded-lg bg-blue-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                {update === 'activating' ? '正在切换版本…' : '刷新应用'}
              </button>
            )}
            {status === 'ready' && !update && (
              <button type="button" onClick={() => void checkPwaUpdate(true)} className="rounded-lg border border-blue-300 bg-white px-3 py-1.5 font-semibold">
                检查新版本
              </button>
            )}
          </div>
        </div>

        {installed ? <p className="text-sm font-semibold text-emerald-700">CampusOS 已安装</p> : installPrompt && (
          <button type="button" onClick={() => void installPwa()}
            className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white">
            安装 CampusOS
          </button>
        )}

        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(platforms) as (keyof typeof platforms)[]).map(key => (
              <button key={key} type="button" onClick={() => setPlatform(key)} aria-pressed={platform === key}
                className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 aria-pressed:bg-blue-100 aria-pressed:text-blue-800">
                {platforms[key].label}
              </button>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-slate-700">{platforms[platform].guide}</p>
        </div>
      </section>
    </div>
  );
}
