import { useSyncExternalStore } from 'react';
import type { EditorStore, EditorState } from './EditorStore';

/** Подписка React-компонента на состояние хранилища. */
export function useEditor(store: EditorStore): EditorState {
  return useSyncExternalStore(store.subscribe, store.getState);
}
