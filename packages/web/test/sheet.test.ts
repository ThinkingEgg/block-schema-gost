// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { layoutScheme, parse, renderSvg, type Layout } from '@gost/core';
import { defaultPrintOptions, type PrintOptions } from '../src/export/printOptions';
import { renderSheet, sheetGeometry } from '../src/export/sheet';

function options(overrides: Partial<PrintOptions> = {}): PrintOptions {
  return { ...defaultPrintOptions('Схема'), ...overrides };
}

function tinyLayout(width = 30, height = 20): Layout {
  return {
    schemeId: 's1',
    a: 15,
    b: 22.5,
    fontSize: 3.5,
    width,
    height,
    symbols: [],
    lines: [],
    labels: [],
    diagnostics: [],
    slots: [],
  };
}

function realLayout(): Layout {
  const result = parse('алгоритм "A":\n  процесс "x"\n');
  if (result.document === undefined) throw new Error('текст не разбирается');
  const scheme = result.document.schemes[0];
  if (scheme === undefined) throw new Error('нет схемы');
  return layoutScheme(result.document, scheme.id);
}

function parseXml(svg: string): Document {
  return new DOMParser().parseFromString(svg, 'image/svg+xml');
}

function expectValidXml(svg: string): void {
  const doc = parseXml(svg);
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  expect(doc.documentElement.tagName).toBe('svg');
}

describe('sheetGeometry', () => {
  it('A4 и A3: физические форматы и ориентация', () => {
    const a4 = sheetGeometry(options({ paper: 'A4' }), 1);
    const a3 = sheetGeometry(options({ paper: 'A3' }), 1);
    expect([a4.width, a4.height]).toEqual([210, 297]);
    expect([a3.width, a3.height]).toEqual([420, 297]);
  });

  it('без рамки: поля и полоса под простой номер', () => {
    const a4 = sheetGeometry(options({ paper: 'A4', frame: false }), 1);
    expect(a4).toEqual({
      width: 210,
      height: 297,
      x: 10,
      y: 10,
      contentWidth: 190,
      contentHeight: 267,
    });
    const a3 = sheetGeometry(options({ paper: 'A3', frame: false }), 2);
    expect(a3).toEqual({
      width: 420,
      height: 297,
      x: 10,
      y: 10,
      contentWidth: 400,
      contentHeight: 267,
    });
  });

  it('с рамкой A4: поля 20/5/5/5, форма 1 на первом листе и 2а далее', () => {
    const first = sheetGeometry(options({ paper: 'A4', frame: true }), 1);
    expect(first).toEqual({
      width: 210,
      height: 297,
      x: 25,
      y: 10,
      contentWidth: 175,
      contentHeight: 222,
    });
    const next = sheetGeometry(options({ paper: 'A4', frame: true }), 2);
    expect(next).toEqual({
      width: 210,
      height: 297,
      x: 25,
      y: 10,
      contentWidth: 175,
      contentHeight: 262,
    });
    // Разница высот равна разнице высот штампа 55 − 15 мм.
    expect(next.contentHeight - first.contentHeight).toBe(40);
    // Контент не заходит на штамп: низ области на 5 мм выше верха формы 1.
    expect(first.y + first.contentHeight).toBe(232);
    expect(297 - 5 - 55 - 5).toBe(232);
  });

  it('с рамкой A3: ширина рабочего поля 395 мм, высота как у A4', () => {
    const first = sheetGeometry(options({ paper: 'A3', frame: true }), 1);
    expect(first).toEqual({
      width: 420,
      height: 297,
      x: 25,
      y: 10,
      contentWidth: 385,
      contentHeight: 222,
    });
    const next = sheetGeometry(options({ paper: 'A3', frame: true }), 2);
    expect(next).toEqual({
      width: 420,
      height: 297,
      x: 25,
      y: 10,
      contentWidth: 385,
      contentHeight: 262,
    });
  });

  it('отклоняет недопустимые номер листа и формат', () => {
    expect(() => sheetGeometry(options(), 0)).toThrow(RangeError);
    expect(() => sheetGeometry(options(), -1)).toThrow(RangeError);
    expect(() => sheetGeometry(options(), 1.5)).toThrow(RangeError);
    expect(() => sheetGeometry({ ...options(), paper: 'A5' as PrintOptions['paper'] }, 1)).toThrow(
      RangeError,
    );
  });
});

describe('renderSheet: размеры и вложение схемы', () => {
  it('корневой SVG имеет физические размеры в мм и viewBox листа', () => {
    const svg = renderSheet(tinyLayout(), options({ paper: 'A4', frame: true }), 1, 1);
    expect(svg).toMatch(
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="210mm" height="297mm" viewBox="0 0 210 297">/,
    );
    expectValidXml(svg);

    const a3 = renderSheet(tinyLayout(), options({ paper: 'A3', frame: true }), 1, 1);
    expect(a3).toContain('width="420mm" height="297mm" viewBox="0 0 420 297"');
    expectValidXml(a3);
  });

  it('вкладывает renderSvg(layout, { padding: 0 }) без растяжения и масштаба', () => {
    const layout = tinyLayout(30, 20);
    const opts = options({ paper: 'A4', frame: true });
    const svg = renderSheet(layout, opts, 1, 1);
    const embedded = renderSvg(layout, { padding: 0, fitText: true });
    const embeddedBody = embedded.slice(embedded.indexOf('>') + 1);

    // Тело renderSvg перенесено без изменений; у вложенного корня единицы мм заменены на
    // пользовательские единицы внешнего листа (1 единица = 1 мм), чтобы не было масштаба 96/25,4.
    expect(svg).toContain(embeddedBody);
    expect(svg).toContain(
      '<svg x="0" y="0" overflow="visible" xmlns="http://www.w3.org/2000/svg" width="30" height="20" viewBox="0 0 30 20">',
    );
    expect(svg).not.toContain('width="30mm"');
    expect(svg).not.toContain('scale(');
    expect(svg).toContain('transform="translate(97.5 10)"');
    // Размеры вложенной схемы — её собственные, а не размеры области контента.
    expect(svg).not.toContain('width="175" height="222" viewBox');
    expect(svg).not.toContain('preserveAspectRatio="none"');
  });

  it('содержимое реальной схемы переносится без изменений', () => {
    const layout = realLayout();
    const svg = renderSheet(layout, options({ paper: 'A4', frame: false }), 1, 1);
    const embedded = renderSvg(layout, { padding: 0, fitText: true });
    expect(svg).toContain(embedded.slice(embedded.indexOf('>') + 1));
    expect(svg).toContain(
      `width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}"`,
    );
    expectValidXml(svg);
  });

  it('отклоняет слишком большую схему без незаметной обрезки', () => {
    const layout = tinyLayout(300, 400);
    expect(() => renderSheet(layout, options({ paper: 'A4', frame: true }), 1, 1)).toThrow(
      RangeError,
    );
  });
});

describe('renderSheet: рамка и основная надпись', () => {
  it('рамка по полям 20/5/5/5 и форма 1 на первом листе A4', () => {
    const layout = tinyLayout();
    const opts = options({
      paper: 'A4',
      frame: true,
      title: 'Схема алгоритма',
      designation: 'АБВГ.123456.001',
      author: 'Иванов И.И.',
      reviewer: 'Петров П.П.',
      organization: 'ООО «Ромашка»',
    });
    const svg = renderSheet(layout, opts, 1, 3);

    expect(svg).toContain('<rect x="20" y="5" width="185" height="287"');
    // Форма 1: 185×55 в правом нижнем углу рамки A4.
    expect(svg).toContain('<g transform="translate(20 237)">');
    expect(svg).toContain('<rect x="0" y="0" width="185" height="55"');
    expect(svg).toContain('>Схема алгоритма</text>');
    expect(svg).toContain('>АБВГ.123456.001</text>');
    expect(svg).toContain('>Иванов И.И.</text>');
    expect(svg).toContain('>Петров П.П.</text>');
    expect(svg).toContain('>ООО «Ромашка»</text>');
    for (const label of [
      'Изм.',
      '№ докум.',
      'Подп.',
      'Дата',
      'Лит.',
      'Масса',
      'Масштаб',
      'Лист',
      'Листов',
      'Разраб.',
      'Пров.',
      'Т.контр.',
      'Н.контр.',
      'Утв.',
    ]) {
      expect(svg).toContain(`>${label}</text>`);
    }
    // Сквозные номера: текущий лист и общее число листов.
    expect(svg).toContain('>1</text>');
    expect(svg).toContain('>3</text>');
    expectValidXml(svg);
  });

  it('A3: рамка шире, штамп прижат к правому нижнему углу', () => {
    const svg = renderSheet(tinyLayout(), options({ paper: 'A3', frame: true }), 1, 2);
    expect(svg).toContain('<rect x="20" y="5" width="395" height="287"');
    expect(svg).toContain('<g transform="translate(230 237)">');
    expect(svg).toContain('<rect x="0" y="0" width="185" height="55"');
    expectValidXml(svg);
  });

  it('последующие листы: форма 2а 185×15 с обозначением и номером листа', () => {
    const opts = options({
      paper: 'A4',
      frame: true,
      title: 'Схема алгоритма',
      designation: 'АБВГ.123456.001',
      author: 'Иванов И.И.',
      reviewer: 'Петров П.П.',
      organization: 'ООО «Ромашка»',
    });
    const svg = renderSheet(tinyLayout(), opts, 2, 7);

    expect(svg).toContain('<g transform="translate(20 277)">');
    expect(svg).toContain('<rect x="0" y="0" width="185" height="15"');
    expect(svg).toContain('>АБВГ.123456.001</text>');
    expect(svg).toContain('>2</text>');
    expect(svg).toContain('>Лист</text>');
    // В форме 2а нет блока подписей, наименования и графы «Листов».
    expect(svg).not.toContain('Разраб.');
    expect(svg).not.toContain('Схема алгоритма');
    expect(svg).not.toContain('>7</text>');
    expectValidXml(svg);
  });

  it('номера сквозные: 1, 2, 3 при total = 7', () => {
    const opts = options({ paper: 'A4', frame: true });
    const p1 = renderSheet(tinyLayout(), opts, 1, 7);
    const p2 = renderSheet(tinyLayout(), opts, 2, 7);
    const p3 = renderSheet(tinyLayout(), opts, 3, 7);
    expect(p1).toContain('>1</text>');
    expect(p1).toContain('>7</text>');
    expect(p2).toContain('>2</text>');
    expect(p3).toContain('>3</text>');
  });

  it('без рамки: нет рамки и штампа, простой номер внизу по центру', () => {
    const opts = options({
      paper: 'A4',
      frame: false,
      title: 'Скрытое название',
      designation: 'СКРЫТО',
    });
    const svg = renderSheet(tinyLayout(), opts, 2, 5);
    const match = /<text x="([^"]+)" y="([^"]+)"[^>]*>2<\/text>/.exec(svg);
    expect(match).not.toBeNull();
    const [, x, y] = match as RegExpExecArray;
    const geometry = sheetGeometry(opts, 2);
    expect(Number(x)).toBeCloseTo(geometry.width / 2, 3);
    // Номер ниже области контента (в зарезервированной полосе) и внутри листа.
    expect(Number(y)).toBeGreaterThan(geometry.y + geometry.contentHeight);
    expect(Number(y)).toBeLessThan(geometry.height);
    expect(svg).not.toContain('<line');
    expect(svg).not.toContain('СКРЫТО');
    expect(svg).not.toContain('Скрытое название');
    expectValidXml(svg);
  });
});

describe('renderSheet: текст, экранирование и переполнение', () => {
  it('экранирует XML в реквизитах штампа', () => {
    const opts = options({
      paper: 'A4',
      frame: true,
      title: `A & B <C> "D" 'E'`,
      designation: 'АБВ.&<001>',
      author: `Иванов & <И>`,
      reviewer: `Петров 'П'`,
      organization: 'ООО "Ромашка" & Ко',
    });
    const svg = renderSheet(tinyLayout(), opts, 1, 2);

    expect(svg).toContain('>A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;</text>');
    expect(svg).toContain('>АБВ.&amp;&lt;001&gt;</text>');
    expect(svg).toContain('>Иванов &amp; &lt;И&gt;</text>');
    expect(svg).toContain('>Петров &apos;П&apos;</text>');
    expect(svg).toContain('>ООО &quot;Ромашка&quot; &amp; Ко</text>');
    expect(svg).not.toContain('<C>');
    expectValidXml(svg);
  });

  it('удаляет управляющие символы, недопустимые в XML', () => {
    const opts = options({
      paper: 'A4',
      frame: true,
      title: 'Схема\u0001\u0008\u000b\u001f',
      designation: 'ОБ\u0002ОЗ',
    });
    const svg = renderSheet(tinyLayout(), opts, 1, 1);
    expect(svg).toContain('>Схема</text>');
    expect(svg).toContain('>ОБОЗ</text>');
    expect(svg).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expectValidXml(svg);
  });

  it('не даёт длинному тексту выйти за границы граф', () => {
    const long = 'ОченьДлинноеСловоБезПробелов'.repeat(20);
    const opts = options({
      paper: 'A4',
      frame: true,
      title: long,
      designation: long,
      author: long,
      reviewer: long,
      organization: long,
    });
    const svg = renderSheet(tinyLayout(), opts, 123456789, 1234567890);

    expect(svg).toContain('…');
    expect(svg).not.toContain(long);
    expect(svg).toContain('clip-path="url(#sheet-stamp-clip-');
    const sizes = Array.from(svg.matchAll(/font-size="([\d.]+)"/g), (m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(2.5);
    const parsed = parseXml(svg);
    expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('отклоняет некорректные page/total', () => {
    const layout = tinyLayout();
    const opts = options({ frame: true });
    expect(() => renderSheet(layout, opts, 0, 1)).toThrow(RangeError);
    expect(() => renderSheet(layout, opts, 1, 0)).toThrow(RangeError);
    expect(() => renderSheet(layout, opts, 2, 1)).toThrow(RangeError);
    expect(() => renderSheet(layout, opts, 1.5, 2)).toThrow(RangeError);
  });
});
