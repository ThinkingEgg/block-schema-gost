import { ru } from './ru';

export type MessageKey = keyof typeof ru;

/** Строка интерфейса по ключу; `{имя}` в строке заменяется значением из `vars`. */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template: string = ru[key];
  if (vars === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
