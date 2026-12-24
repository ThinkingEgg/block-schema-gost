import fontUrl from '../../../core/font/GTRS_StpB.ttf?inline';
import license from '../../../core/font/GTRS_License.txt?raw';

// В модели высота шрифта — высота прописной буквы, в CSS — размер em.
// head.unitsPerEm = 2048, OS/2.sCapHeight = 1279 у оригинального GTRS_StpB.ttf.
export const fontFace = `@font-face {
  font-family: GOSTRUS;
  font-style: italic;
  size-adjust: ${(2048 / 1279) * 100}%;
  src: url("${fontUrl}") format("truetype");
}`;

const metadata = license.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Только при экспорте: холст использует единое объявление в <head>. */
export function embedFont(svg: string): string {
  if (!svg.includes('font-family="GOSTRUS,')) return svg;
  const end = svg.indexOf('>') + 1;
  return `${svg.slice(0, end)}\n<metadata>${metadata}</metadata>\n<style>${fontFace}</style>${svg.slice(end)}`;
}
