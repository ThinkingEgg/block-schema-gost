import { createFallbackService } from './fallback';
import { createFsAccessService, isFsAccessAvailable, type FsPickerWindow } from './fsAccess';
import type { FileService } from './types';

/** Выбирает реализацию по возможностям браузера: File System Access API или запасной вариант (раздел 9). */
export function createFileService(): FileService {
  const picker = globalThis as unknown as FsPickerWindow;
  return isFsAccessAvailable(picker) ? createFsAccessService(picker) : createFallbackService();
}
