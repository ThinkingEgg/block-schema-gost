import { describe, expect, it } from 'vitest';
import { checkLayout, layoutScheme, parse, renderSvg } from '../src/index';

function layoutOf(source: string) {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const layout = layoutScheme(parsed.document!, 's1');
  expect(layout.diagnostics).toEqual([]);
  expect(checkLayout(layout)).toEqual([]);
  return layout;
}

describe('Размер и соединение блоков вывода', () => {
  it('факториал: расширяется только длинный вывод, линии сходятся на одной высоте', () => {
    const layout = layoutOf(String.raw`алгоритм "Факториал":
  если "n < 0":
    вывод "\"Факториал отрицательного числа не определён.\""
  иначе:
    вывод "\"%d! = %llu\\n\", n, factorial(n)"
`);
    const [left, right] = layout.symbols.filter((s) => s.kind === 'data');
    expect(left.w).toBe(layout.b * 1.5);
    expect(left.fontSize).toBe(2.5);
    expect(left.textLines.join(' ')).toBe('Вывод "Факториал отрицательного числа не определён."');
    expect(right.w).toBe(layout.b);
    expect(right.x - left.x - left.w).toBeGreaterThanOrEqual(layout.a / 2);
    const exits = [left, right].map((s) =>
      layout.lines.find((l) => l.points[0].x === s.x + s.w / 2 && l.points[0].y === s.y + s.h)!,
    );
    expect(exits[0].points[1].y).toBe(exits[1].points[1].y);
    expect(exits[0].points[2]).toEqual(exits[1].points[2]);
    expect(layout.lines.some((l) => l.arrow)).toBe(false);
    expect(renderSvg(layout)).toContain('отрицательного');
  });

  it('сначала уменьшает шрифт, затем увеличивает ширину, затем снижает только локальный кегль', () => {
    const data = (count: number) =>
      layoutOf(
        `настройки:\n  размер: 15\n\nалгоритм "А":\n  вывод "${'абв '.repeat(count).trim()}"\n  вывод "x"\n`,
      ).symbols.filter((s) => s.kind === 'data');
    const [normal] = data(4);
    expect(normal.w).toBe(22.5);
    expect(normal.fontSize).toBe(2.5);
    const [wide] = data(9);
    expect(wide.w).toBe(33.75);
    expect(wide.fontSize).toBe(2.5);
    const [small, other] = data(16);
    expect(small.w).toBe(33.75);
    expect(small.fontSize).toBeLessThan(2.5);
    expect(small.fontSize).toBeGreaterThanOrEqual(1.8);
    expect(small.h).toBe(15);
    expect(other.w).toBe(22.5);
    expect(other.fontSize).toBe(2.5);
  });

  it('длинное слово внутри цикла: весь текст остаётся в контуре, выход обходит блок', () => {
    const text = 'я'.repeat(220);
    const layout = layoutOf(
      `алгоритм "Текст":\n  для "i":\n    вывод "${text}"\n  процесс "шаг"\n`,
    );
    const data = layout.symbols.find((s) => s.kind === 'data')!;
    expect(data.fontSize).toBe(1.8);
    expect(data.h).toBeGreaterThan(layout.a);
    expect(data.textLines.join('').replaceAll(' ', '')).toBe('Вывод' + text);
  });
});
