import { useSyncExternalStore } from 'react';
import type { Domain, RepositoryData } from './database';
import { repository } from './repository';

const NO_FOCUS_HISTORY: RepositoryData['focusHistory'] = [];

export function useRepositoryValue<K extends Domain, F extends RepositoryData[K] | undefined>(key: K, fallback: F): RepositoryData[K] | F {
  return useSyncExternalStore(repository.subscribe, () => repository.get(key) ?? fallback);
}

export function useFocusHistory() {
  return useRepositoryValue('focusHistory', NO_FOCUS_HISTORY);
}
