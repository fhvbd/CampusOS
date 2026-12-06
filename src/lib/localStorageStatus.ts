const BACKUP_TIME_KEY = 'campus_os_last_backup_requested_at_v1';
export const LOCAL_STORAGE_STATUS_EVENT = 'campusos:local-storage-status';

let lastWriteFailed = false;

export function reportLocalWrite(succeeded: boolean) {
  if (lastWriteFailed === !succeeded) return;
  lastWriteFailed = !succeeded;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LOCAL_STORAGE_STATUS_EVENT));
}

export function getLocalStorageStatus() {
  let backupTime: string | null = null;
  let ready = !lastWriteFailed;
  try {
    backupTime = localStorage.getItem(BACKUP_TIME_KEY);
    const probe = `campusos:probe:${crypto.randomUUID()}`;
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
  } catch {
    ready = false;
  }
  return { ready, backupTime };
}

export function recordBackupDownloadRequest(timestamp: string) {
  try {
    localStorage.setItem(BACKUP_TIME_KEY, timestamp);
  } catch (error) {
    console.warn('[CampusOS] 无法记录备份时间', error);
    reportLocalWrite(false);
    return;
  }
  window.dispatchEvent(new Event(LOCAL_STORAGE_STATUS_EVENT));
}
