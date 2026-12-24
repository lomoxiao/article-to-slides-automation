/** 太字の Noto Sans JP での文字幅の目安(em)。 */
export function textUnits(text: string): number {
  let units = 0;
  for (const char of text) {
    if (/[MWmw@%]/.test(char)) units += 0.96;
    else if (/[A-Z0-9&]/.test(char)) units += 0.68;
    else if (/[a-z]/.test(char)) units += 0.6;
    else if (/[ -~]/.test(char)) units += 0.36;
    else units += 1;
  }
  return units;
}

const phrasesOf = (text: string): string[] => text.match(/[^ぁ-ん、。]*[ぁ-ん]*[、。]?/g) ?? [];
/** 送り仮名の後では切らない区切り方。Chrome は「使い方が」「速さ設計と」をひとまとまりで送ることがある。 */
const longPhrasesOf = (text: string): string[] => text.split(/(?<=[はがをにでとのもへや、。])(?=[^ぁ-ん、。])/);

/** 折り返されずに枠からはみ出しうる、短い文節の最大幅(em)。 */
export function unbreakableUnits(text: string): number {
  return Math.max(0, ...phrasesOf(text).map(textUnits).filter((units) => units <= 6));
}

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

/** 文節で折り返したときの行数。1 行に入らない文節は語で折り返す。 */
function phraseLines(phrases: string[], perLine: number): number {
  let lines = 1;
  let used = 0;
  const place = (units: number) => {
    if (used > 0 && used + units > perLine) {
      lines += 1;
      used = 0;
    }
    const overflow = Math.max(0, Math.ceil(units / perLine) - 1);
    lines += overflow;
    used += units - overflow * perLine;
  };
  for (const phrase of phrases) {
    if (textUnits(phrase) <= perLine) place(textUnits(phrase));
    else {
      if (used > 0) lines += 1;
      used = 0;
      for (const { segment } of segmenter.segment(phrase)) place(textUnits(segment));
    }
  }
  return lines;
}

/** 折り返しの行数の見込み。実際より少なく見積もらないよう、多いほうを取る。英単語が 1 行に入らなければ Infinity。 */
export function estimateLines(text: string, size: number, width: number): number {
  const perLine = (width * 0.98) / size;
  if ((text.match(/[A-Za-z0-9._-]+/g) ?? []).some((word) => textUnits(word) > perLine)) return Infinity;
  const units = textUnits(text);
  return units <= perLine ? 1 : Math.max(phraseLines(phrasesOf(text), perLine), phraseLines(longPhrasesOf(text), perLine), Math.ceil(units / Math.max(1, perLine - 1.4)));
}

function largest(max: number, min: number, fits: (size: number) => boolean): number {
  for (let size = max; size > min; size -= 1) if (fits(size)) return size;
  return min;
}

/** 決めた行数と、枠があればその高さ(行間 1.25)に収まる最大の文字サイズ。 */
export function fitText(text: string, box: { width: number; lines: number; max: number; min: number; height?: number }): number {
  return largest(box.max, box.min, (size) => {
    const lines = estimateLines(text, size, box.width);
    return lines <= box.lines && lines * size * 1.25 <= (box.height ?? Infinity);
  });
}

export type FitItem = { label: string; detail?: string };

const detailSize = (label: number) => Math.max(24, Math.min(50, Math.round(label * 0.56)));

/** 同じ図の項目をそろえて、すべてが枠に収まる最大の文字サイズを返す。 */
export function fitItems(items: FitItem[], box: { width: number; height: number; max: number; min?: number }): { label: number; detail: number } {
  const label = largest(box.max, box.min ?? 20, (size) => items.every((item) => {
    if (unbreakableUnits(item.label) * size > box.width) return false;
    const detail = detailSize(size);
    const detailLines = item.detail ? estimateLines(item.detail, detail, box.width) : 0;
    return estimateLines(item.label, size, box.width) * size * 1.25 + detailLines * detail * 1.35 <= box.height;
  }));
  return { label, detail: detailSize(label) };
}
