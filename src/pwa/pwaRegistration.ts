import { useSyncExternalStore } from 'react';

export interface PwaInstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaState {
  status: 'unsupported' | 'preparing' | 'ready' | 'failed';
  update: 'waiting' | 'activating' | 'refresh' | null;
  installPrompt?: PwaInstallPrompt;
  installed?: boolean;
  message?: string;
}

let state: PwaState = { status: 'unsupported', update: null };
let registration: ServiceWorkerRegistration | undefined;
let applyTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function publish(changes: Partial<PwaState>) {
  state = { ...state, ...changes };
  listeners.forEach(listener => listener());
}

export function usePwaState() {
  return useSyncExternalStore(subscribe, () => state);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function checkPwaUpdate(showResult = false) {
  if (!registration) return;
  if (showResult) publish({ message: '正在检查版本…' });
  try {
    await registration.update();
    if (registration.waiting && state.update !== 'activating') publish({ update: 'waiting', message: undefined });
    else if (showResult) publish({ message: registration.installing ? '正在下载应用版本…' : '已检查版本。' });
  } catch {
    if (showResult) publish({ message: '暂时无法检查版本，请联网后重试。' });
  }
}

export function refreshPwa() {
  if (state.update === 'activating') return;
  const worker = registration?.waiting;
  if (!worker) {
    if (state.update === 'refresh') window.location.reload();
    return;
  }
  publish({ update: 'activating', message: undefined });
  worker.postMessage('CAMPUSOS_ACTIVATE_UPDATE');
  applyTimer = setTimeout(() => publish({
    update: registration?.waiting ? 'waiting' : 'refresh',
    message: '版本切换尚未确认，请重试刷新。',
  }), 10_000);
}

export async function installPwa() {
  const prompt = state.installPrompt;
  if (!prompt) return;
  publish({ installPrompt: undefined });
  try {
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === 'accepted') publish({ installed: true });
  } catch {
    publish({ message: '安装提示无法打开，可从浏览器菜单安装。' });
  }
}

export async function registerPwa() {
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  publish({ status: 'preparing', installed: window.matchMedia('(display-mode: standalone)').matches });
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    publish({ installPrompt: event as PwaInstallPrompt });
  });
  window.addEventListener('appinstalled', () => publish({ installPrompt: undefined, installed: true }));
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!navigator.serviceWorker.controller) return;
    clearTimeout(applyTimer);
    if (state.update === 'activating') {
      window.location.reload();
      return;
    }
    publish({ status: 'ready', update: hadController ? 'refresh' : null, message: undefined });
    hadController = true;
  });

  try {
    const registered = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    registration = registered;
    const observeInstalling = () => {
      const worker = registered.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller && state.update !== 'activating') {
          publish({ update: 'waiting', message: undefined });
        } else if (worker.state === 'redundant') {
          publish(navigator.serviceWorker.controller
            ? { message: '新版本下载失败，请联网后重试。' }
            : { status: 'failed', message: '离线资源准备失败，请联网后重新打开。' });
        }
      });
    };
    registered.addEventListener('updatefound', observeInstalling);
    observeInstalling();
    if (navigator.serviceWorker.controller) publish({ status: 'ready' });
    if (registered.waiting) publish({ update: 'waiting' });

    // 从系统桌面重新打开或恢复网络时检查版本。
    window.addEventListener('online', () => { void checkPwaUpdate(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void checkPwaUpdate();
    });
  } catch {
    publish({ status: 'failed', message: '离线资源准备失败，请联网后重新打开。' });
  }
}
