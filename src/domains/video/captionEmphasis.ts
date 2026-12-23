import { escapeHtml } from "./html.js";
import type { VideoScene } from "./types.js";

const MAX_EMPHASIS = 2;
const NUMBER = /[0-9][0-9.,]*(?:[%％]|[年月日円倍件人社個本回秒分万億兆つ]+)?/g;
const COMPOUND = /[A-Za-z0-9.ァ-ヶー一-龠々]{2,}/g;
const WORD = /[A-Za-z][A-Za-z0-9.]+|[ァ-ヶー]{2,}|[一-龠々]{2,}/g;

export function sceneDisplayText(scene: VideoScene): string {
  const { kind: _kind, ...visual } = scene.visual;
  return [scene.screenText, scene.supportingText, JSON.stringify(visual)].join("\n").normalize("NFKC");
}

export function selectEmphasis(text: string, displayText: string): Array<[number, number]> {
  const find = (pattern: RegExp, rank: number) => [...text.matchAll(pattern)]
    .filter((match) => displayText.includes(match[0].normalize("NFKC")))
    .map((match) => ({ start: match.index, end: match.index + match[0].length, rank }));
  const candidates = [...find(NUMBER, 0), ...find(COMPOUND, 1), ...find(WORD, 2)]
    .sort((a, b) => a.rank - b.rank || (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const selected: Array<[number, number]> = [];
  for (const candidate of candidates) {
    if (selected.length >= MAX_EMPHASIS) break;
    if (selected.some(([start, end]) => candidate.start < end && start < candidate.end)) continue;
    selected.push([candidate.start, candidate.end]);
  }
  return selected.sort((a, b) => a[0] - b[0]);
}

export function emphasizeCaption(text: string, displayText: string): string {
  let cursor = 0;
  let html = "";
  for (const [start, end] of selectEmphasis(text, displayText)) {
    html += `${escapeHtml(text.slice(cursor, start))}<em>${escapeHtml(text.slice(start, end))}</em>`;
    cursor = end;
  }
  return html + escapeHtml(text.slice(cursor));
}
