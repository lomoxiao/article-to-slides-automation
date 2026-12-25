import { getUrlHost } from "./identity.js";

/** 記事の表示タイトルを書き換えてよいかの判定(純粋関数)。 */

function isUrlLike(title: string, canonicalUrl: string): boolean {
  return title === canonicalUrl || /^https?:\/\/[\x21-\x7e]+$/i.test(title);
}

/** 空・サイト名・URL など、まだ本当のタイトルが付いていない状態か。 */
export function isPlaceholderTitle(title: string | null | undefined, canonicalUrl: string): boolean {
  const value = title?.trim() ?? "";
  return !value || value === getUrlHost(canonicalUrl) || isUrlLike(value, canonicalUrl);
}

/** ひらがな・カタカナ・漢字が1文字でも入っているか。英字の多い製品名入りのタイトルも日本語とみなす。 */
export function hasJapanese(title: string): boolean {
  return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(title);
}

/**
 * 今のタイトルがあるときの扱い。
 * - always: 必ず置き換える(束・深掘り・1日のまとめの「作成中」→正式なタイトル)
 * - unless-japanese: 日本語が入っていれば残し、英語なら置き換える(スライド完成時)
 * 指定が無ければ、仮のタイトルのときだけ埋める。
 */
export type TitleOverwrite = "always" | "unless-japanese";

export type TitleChange = {
  current: string | null | undefined;
  candidate: string | undefined;
  canonicalUrl: string;
  overwrite?: TitleOverwrite;
};

/** 書き込むタイトルを返す。変えないときは undefined。 */
export function resolveTitleChange({ current, candidate, canonicalUrl, overwrite }: TitleChange): string | undefined {
  const currentTitle = current?.trim() ?? "";
  const candidateTitle = candidate?.trim() ?? "";
  const usable = candidateTitle !== "" && !isUrlLike(candidateTitle, canonicalUrl);
  const replaceable =
    isPlaceholderTitle(currentTitle, canonicalUrl) ||
    overwrite === "always" ||
    (overwrite === "unless-japanese" && !hasJapanese(currentTitle));
  if (usable && replaceable) {
    return candidateTitle === currentTitle ? undefined : candidateTitle;
  }
  if (currentTitle) return undefined;
  // URL を持たない記事(text: など)にはサイト名が無いので、識別子で代える
  return getUrlHost(canonicalUrl) || canonicalUrl;
}
