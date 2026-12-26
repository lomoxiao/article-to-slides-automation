import { readFileSync } from "node:fs";
import { parseArticleDispatch, publicRegisterResult, redactDispatchError } from "../shared/articleDispatch.js";
import { registerArticle, type RegisterArticleInput } from "../shared/firebaseArticleStore.js";
import { fail } from "./lib/cli.js";

// Entry point for the GitHub Actions `repository_dispatch` workflow.
// Reads client_payload.{url,title,headline,from} from the event file.
const eventPath = process.env.GITHUB_EVENT_PATH;
if (!eventPath) {
  fail("GITHUB_EVENT_PATH is not set");
}

let input: RegisterArticleInput | undefined;
try {
  input = parseArticleDispatch(readFileSync(eventPath, "utf8"));
  const result = await registerArticle(input);
  console.log(JSON.stringify(publicRegisterResult(result), null, 2));
  // firebase-admin keeps an open Realtime Database connection that would keep
  // the process alive; exit explicitly once the write completes.
  process.exit(0);
} catch (error) {
  fail(`registerArticle failed: ${redactDispatchError(error instanceof Error ? error.message : String(error), input)}`);
}
