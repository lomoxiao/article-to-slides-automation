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

/** 文節で折り返したときの行数。文節は「ひらがなの後で字種が変わる所」で近似する。 */
function phraseLines(text: string, perLine: number): number {
  let lines = 1;
  let used = 0;
  for (const phrase of text.match(/[^ぁ-ん、。]*[ぁ-ん]*[、。]?/g) ?? []) {
    const units = textUnits(phrase);
    if (used > 0 && used + units > perLine) {
      lines += 1;
      used = 0;
    }
    const overflow = Math.max(0, Math.ceil(units / perLine) - 1);
    lines += overflow;
    used += units - overflow * perLine;
  }
  return lines;
}

/** 折り返しの行数の見込み。実際より少なく見積もらないよう、多いほうを取る。英単語が 1 行に入らなければ Infinity。 */
export function estimateLines(text: string, size: number, width: number): number {
  const perLine = (width * 0.98) / size;
  if ((text.match(/[A-Za-z0-9._-]+/g) ?? []).some((word) => textUnits(word) > perLine)) return Infinity;
  const units = textUnits(text);
  return units <= perLine ? 1 : Math.max(phraseLines(text, perLine), Math.ceil(units / Math.max(1, perLine - 1.4)));
}

function largest(max: number, min: number, fits: (size: number) => boolean): number {
  for (let size = max; size > min; size -= 1) if (fits(size)) return size;
  return min;
}

/** 決めた行数に収まる最大の文字サイズ。 */
export function fitText(text: string, box: { width: number; lines: number; max: number; min: number }): number {
  return largest(box.max, box.min, (size) => estimateLines(text, size, box.width) <= box.lines);
}

export type FitItem = { label: string; detail?: string };

const detailSize = (label: number) => Math.max(16, Math.min(36, Math.round(label * 0.62)));

/** 同じ図の項目をそろえて、すべてが枠に収まる最大の文字サイズを返す。 */
export function fitItems(items: FitItem[], box: { width: number; height: number; max: number; min?: number }): { label: number; detail: number } {
  const label = largest(box.max, box.min ?? 20, (size) => items.every((item) => {
    const detail = detailSize(size);
    const labelLines = estimateLines(item.label, size, box.width);
    const detailLines = item.detail ? estimateLines(item.detail, detail, box.width) : 0;
    if (labelLines > 1 && labelLines * size > box.height * 0.8) return false;
    return labelLines * size * 1.25 + (item.detail ? detailLines * detail * 1.4 + 8 : 0) <= box.height;
  }));
  return { label, detail: detailSize(label) };
}
