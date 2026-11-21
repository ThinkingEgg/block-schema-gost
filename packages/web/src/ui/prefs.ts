const PREFIX = 'gost.';

/** Чтение настройки интерфейса из localStorage; при недоступности хранилища — null. */
export function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

/** Запись настройки интерфейса; при недоступности хранилища молча ничего не делает. */
export function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    // localStorage недоступен: ширины просто не запомнятся.
  }
}
