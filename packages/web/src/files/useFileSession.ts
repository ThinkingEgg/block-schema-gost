import { useSyncExternalStore } from 'react';
import type { FileController, FileSession } from './FileController';

/** Состояние файла для интерфейса (поддержка отслеживания, внешнее изменение). */
export function useFileSession(controller: FileController): FileSession {
  return useSyncExternalStore(controller.subscribe, controller.getSession);
}
