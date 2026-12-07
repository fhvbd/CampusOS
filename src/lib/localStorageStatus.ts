import { repository, REPOSITORY_STATUS_EVENT } from '../storage/repository';

export const LOCAL_STORAGE_STATUS_EVENT = REPOSITORY_STATUS_EVENT;

export function getLocalStorageStatus() {
  return repository.status();
}

export async function recordBackupDownloadRequest(timestamp: string) {
  try {
    await repository.set('backupTime', timestamp);
  } catch {
    // Repository 已统一报告写入失败。
  }
}
