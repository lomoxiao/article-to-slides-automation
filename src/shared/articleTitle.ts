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

export type TitleChange = {
  current: string | null | undefined;
  candidate: string | undefined;
  canonicalUrl: string;
  /** 今のタイトルがあっても置き換える(スライド完成時と、束・深掘り・1日のまとめの登録だけ)。 */
  overwrite?: boolean;
};

/** 書き込むタイトルを返す。変えないときは undefined。 */
export function resolveTitleChange({ current, candidate, canonicalUrl, overwrite = false }: TitleChange): string | undefined {
  const currentTitle = current?.trim() ?? "";
  const candidateTitle = candidate?.trim() ?? "";
  const usable = candidateTitle !== "" && !isUrlLike(candidateTitle, canonicalUrl);
  if (usable && (overwrite || isPlaceholderTitle(currentTitle, canonicalUrl))) {
    return candidateTitle === currentTitle ? undefined : candidateTitle;
  }
  if (currentTitle) return undefined;
  // URL を持たない記事(text: など)にはサイト名が無いので、識別子で代える
  return getUrlHost(canonicalUrl) || canonicalUrl;
}
