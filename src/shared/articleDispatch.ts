import type { RegisterArticleInput, RegisterArticleResult } from "./firebaseArticleStore.js";
import { normalizeSaveOrigin } from "./registeredFrom.js";
import { sanitizeArticleUrl } from "../utils/url.js";

// 公開リポジトリの Actions のログは誰でも読める。環境変数で渡した値はログに表示されるため、
// 記事の URL・タイトル・見出しはイベントのファイル(GITHUB_EVENT_PATH)から読む。

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** repository_dispatch のイベント JSON から登録内容を取り出す。エラー文に受け取った中身を含めない。 */
export function parseArticleDispatch(eventJson: string): RegisterArticleInput {
  let event: { client_payload?: Record<string, unknown> | null } | null;
  try {
    event = JSON.parse(eventJson);
  } catch {
    throw new Error("event file is not valid JSON");
  }
  const payload = event?.client_payload ?? {};
  const url = sanitizeArticleUrl(text(payload.url));
  if (!url) {
    throw new Error("client_payload.url is required");
  }
  return {
    url,
    title: text(payload.title) || undefined,
    headline: text(payload.headline) || undefined,
    registeredFrom: normalizeSaveOrigin(text(payload.from))
  };
}

/** ログに出してよい項目だけを残す。 */
export function publicRegisterResult({ articleId, sourceKind, isNew }: RegisterArticleResult) {
  return { ok: true, articleId, sourceKind, isNew };
}

/** エラー文から URL と、受け取ったタイトル・見出しを伏せる。 */
export function redactDispatchError(message: string, input?: RegisterArticleInput): string {
  const secrets = [input?.url, input?.title, input?.headline].filter((value): value is string => Boolean(value));
  return secrets
    .reduce((masked, value) => masked.replaceAll(value, "***"), message)
    .replace(/https?:\/\/[^\s"'<>]+/gi, "***");
}
