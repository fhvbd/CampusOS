import React, { useEffect, useState } from 'react';
import { HardDrive, WifiOff, AlertCircle } from 'lucide-react';
import { campusDate, campusTime } from '../lib/campusClock';
import { getLocalStorageStatus, LOCAL_STORAGE_STATUS_EVENT } from '../lib/localStorageStatus';

export const CloudSyncStatusIndicator: React.FC = () => {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [{ ready, backupTime }, setStorage] = useState(getLocalStorageStatus);

  useEffect(() => {
    const updateNetwork = () => setOnline(navigator.onLine);
    const updateStorage = () => setStorage(getLocalStorageStatus());
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);
    window.addEventListener('storage', updateStorage);
    window.addEventListener(LOCAL_STORAGE_STATUS_EVENT, updateStorage);
    return () => {
      window.removeEventListener('online', updateNetwork);
      window.removeEventListener('offline', updateNetwork);
      window.removeEventListener('storage', updateStorage);
      window.removeEventListener(LOCAL_STORAGE_STATUS_EVENT, updateStorage);
    };
  }, []);

  const backup = backupTime ? new Date(backupTime) : null;
  const backupLabel = backup && Number.isFinite(backup.getTime())
    ? campusDate(backup) + ' ' + campusTime(backup) : '尚未导出';
  const status = ready ? '本机存储就绪' : '本机存储不可写';
  const Icon = ready ? HardDrive : AlertCircle;

  return (
    <details className="relative text-xs text-slate-700">
      <summary className="cursor-pointer list-none rounded-xl bg-white/60 px-2.5 py-1.5 shadow-2xs border border-white/80">
        <span role="status" className="flex items-center gap-1.5">
          <Icon aria-hidden="true" className={ready ? 'h-4 w-4 text-emerald-700' : 'h-4 w-4 text-rose-700'} />
          <span>{status}</span>
          {!online && <span className="flex items-center gap-0.5"><WifiOff aria-hidden="true" className="h-3 w-3" />离线</span>}
        </span>
      </summary>
      <div className="absolute right-0 top-full mt-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
        最近发起备份 · {backupLabel}
      </div>
    </details>
  );
};
