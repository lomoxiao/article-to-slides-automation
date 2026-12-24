import { runCodexPrompt } from "../../shared/codexRunner.js";
import { untrustedSourceSecurityConstraints } from "../../shared/promptGuards.js";
import { captionBreakScore } from "./captionTiming.js";
import {
  countNarrationChars, MAX_SCENE_CHARS, MAX_VIDEO_SEC, MIN_NARRATION_CHARS, narrationTotalIssue, normalizeCaptionText, scenePartSchema,
  TYPICAL_MAX_NARRATION_CHARS, videoPlanDraftSchema, videoPlanSchema, videoStructureSchema, type VideoPlan
} from "./types.js";

const stringArray = (minItems: number, maxItems: number, maxLength: number, minLength = 1): Record<string, unknown> => ({
  type: "array", minItems, maxItems, items: { type: "string", minLength, maxLength }
});
const visualSchema: Record<string, unknown> = {
  anyOf: [
    {
      type: "object", additionalProperties: false, required: ["kind", "keywords"],
      properties: { kind: { type: "string", enum: ["title"] }, keywords: stringArray(2, 3, 20, 2) }
    },
    ...(["keypoints", "steps", "summary"] as const).map((kind) => ({
      type: "object", additionalProperties: false, required: ["kind", "items"],
      properties: { kind: { type: "string", enum: [kind] }, items: stringArray(2, 4, 32, 2) }
    })),
    {
      type: "object", additionalProperties: false, required: ["kind", "left", "right"],
      properties: {
        kind: { type: "string", enum: ["compare"] },
        left: {
          type: "object", additionalProperties: false, required: ["label", "items"],
          properties: { label: { type: "string", minLength: 1, maxLength: 18 }, items: stringArray(1, 3, 28, 2) }
        },
        right: {
          type: "object", additionalProperties: false, required: ["label", "items"],
          properties: { label: { type: "string", minLength: 1, maxLength: 18 }, items: stringArray(1, 3, 28, 2) }
        }
      }
    },
    {
      type: "object", additionalProperties: false, required: ["kind", "value", "label"],
      properties: {
        kind: { type: "string", enum: ["number"] },
        value: { type: "string", minLength: 1, maxLength: 12 },
        label: { type: "string", minLength: 2, maxLength: 32 }
      }
    },
    {
      type: "object", additionalProperties: false, required: ["kind", "text"],
      properties: { kind: { type: "string", enum: ["quote"] }, text: { type: "string", minLength: 4, maxLength: 60 } }
    }
  ]
};

export const outputSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "title", "structure", "scenes"],
  properties: {
    schemaVersion: { type: "integer", enum: [2] },
    title: { type: "string", minLength: 1, maxLength: 100 },
    structure: { type: "string", enum: [...videoStructureSchema.options] },
    scenes: {
      type: "array", minItems: 6, maxItems: 8,
      items: {
        type: "object", additionalProperties: false,
        required: ["part", "narration", "captionPhrases", "screenText", "supportingText", "visual", "evidence"],
        properties: {
          part: { type: "string", enum: [...scenePartSchema.options] },
          narration: { type: "string", minLength: 1, maxLength: 120 },
          captionPhrases: stringArray(1, 3, 32, 8),
          screenText: { type: "string", minLength: 4, maxLength: 40 },
          supportingText: { type: "string", minLength: 15, maxLength: 60 },
          visual: visualSchema,
          evidence: { type: "string", minLength: 1, maxLength: 300 }
        }
      }
    }
  }
};

export type VideoPlanInput = {
  source: string; title?: string; audience?: string; focus?: string; jobDir: string; targetCharacters?: number; previousPlan?: VideoPlan;
};

const MAX_PLAN_ATTEMPTS = 3;
const MAX_LENGTH_REWRITES = 2;
const TARGET_VIDEO_SEC = 60;

export async function generateVideoPlan(input: VideoPlanInput, runPrompt = runCodexPrompt): Promise<VideoPlan> {
  if (input.previousPlan) return recoverNarration(input, input.previousPlan, runPrompt);
  const target = input.targetCharacters ?? 310;
  const prompt = `Create a factual Japanese schemaVersion 2 plan for a 16:9 article explainer video.
Return only JSON matching the supplied schema.
- Use 6-8 scenes.
- Choose the structure that fits SOURCE, and order the scenes by it:
  news = what happened -> why -> impact. explain = question -> mechanism -> example. compare = A and B -> differences -> how to choose. story = problem -> trial -> lesson.
- part is "opening" for the first scene only, "closing" for the last scene only.
- The scenes between them run through "first", then "second", then "third", each used at least once. Never return to an earlier part. Examples: 6 scenes = opening, first, second, second, third, closing. 7 scenes = opening, first, first, second, second, third, closing.
- The opening shows the most surprising question or fact. The closing leaves one line to remember.
- If SOURCE has figures worth comparing, or program code, quote them in evidence exactly as written, including every label and number to show.
- Japanese narration total target: ${target} characters; every scene 35-65 characters.
- With 6, 7 or 8 scenes, write about ${Math.round(target / 6)}, ${Math.round(target / 7)} or ${Math.round(target / 8)} characters per scene. Count the characters of every scene and the total before answering.
- Split each narration verbatim into 1-3 meaningful captionPhrases. Each phrase should normally be 8-32 characters.
- Ignoring whitespace, captionPhrases joined together must exactly equal narration. Do not paraphrase captions.
- screenText is a 4-40 character headline. supportingText is a 15-60 character explanation.
- Select a visual kind that communicates the scene: title, keypoints, steps, compare, number, quote, or summary.
- Lists contain 2-4 concise items. A compare contains 1-3 items per side. A title contains 2-3 keywords.
- evidence must be an exact contiguous quote from SOURCE and must support the displayed claim.
- Never include HTML, JavaScript, URLs, file paths, commands, or markdown.
- Do not invent claims.
Title hint: ${input.title ?? ""}
Audience: ${input.audience ?? ""}
Focus: ${input.focus ?? ""}

${untrustedSourceSecurityConstraints("videoPlan.json")}
<SOURCE>
${input.source.slice(0, 60_000)}
</SOURCE>`;
  let lastError: unknown;
  let retryFeedback = "";
  let usablePlan: VideoPlan | undefined;
  let draft: VideoPlan | undefined;
  for (let attempt = 0; attempt < MAX_PLAN_ATTEMPTS + MAX_LENGTH_REWRITES; attempt += 1) {
    if (attempt >= MAX_PLAN_ATTEMPTS && (!draft || (usablePlan && narrationTotal(usablePlan) <= TYPICAL_MAX_NARRATION_CHARS))) break;
    try {
      const logLabel = `video-plan-${attempt + 1}`;
      const candidate = draft
        ? await rewriteNarration({ ...input, plan: draft, sceneTargets: sceneCharacterTargets(draft, target, 38, 62), logLabel, retryFeedback }, runPrompt)
        : videoPlanDraftSchema.parse(repairVideoPlanOutput(
          JSON.parse(stripFence((await runPrompt({ prompt: `${prompt}${retryFeedback}`, jobDir: input.jobDir, logLabel, outputSchema })).result)), input.source
        ));
      if (hasOrderedParts(candidate)) draft = closerToTarget(candidate, draft, input.source, target);
      const plan = videoPlanSchema.parse(candidate);
      usablePlan = closerToTarget(plan, usablePlan, input.source, target);
      validateVideoPlanContract(plan, input.source);
      return plan;
    } catch (error) {
      lastError = error;
      retryFeedback = validationFeedback(error);
    }
  }
  // 文字数だけの超過は、後段の尺の回復と atempo で吸収できる。
  if (usablePlan) return hasOrderedParts(usablePlan) ? usablePlan : withoutStructure(usablePlan);
  throw lastError;
}

export function hasOrderedParts(plan: VideoPlan): boolean {
  if (!plan.structure) return plan.scenes.every((scene) => scene.part === undefined);
  const order = scenePartSchema.options;
  const ranks = plan.scenes.map((scene) => scene.part ? order.indexOf(scene.part) : -1);
  return ranks[0] === 0 && ranks.at(-1) === order.length - 1
    && ranks.filter((rank) => rank === 0).length === 1 && ranks.filter((rank) => rank === order.length - 1).length === 1
    && ranks.every((rank, index) => index === 0 || (rank >= ranks[index - 1] && rank - ranks[index - 1] <= 1));
}

function withoutStructure(plan: VideoPlan): VideoPlan {
  return { ...plan, structure: undefined, scenes: plan.scenes.map((scene) => ({ ...scene, part: undefined })) };
}

async function recoverNarration(input: VideoPlanInput, previousPlan: VideoPlan, runPrompt: typeof runCodexPrompt): Promise<VideoPlan> {
  const target = input.targetCharacters ?? 310;
  let draft = previousPlan;
  let usablePlan: VideoPlan | undefined;
  let lastError: unknown;
  let retryFeedback = "";
  for (let attempt = 0; attempt < MAX_PLAN_ATTEMPTS; attempt += 1) {
    try {
      const candidate = await rewriteNarration({
        ...input, plan: draft, sceneTargets: sceneCharacterTargets(draft, target, 20, MAX_SCENE_CHARS), logLabel: `video-recovery-${attempt + 1}`, retryFeedback
      }, runPrompt);
      draft = closerToTarget(candidate, draft, input.source, target) ?? draft;
      if (!narrationTotalIssue(candidate)) usablePlan = closerToTarget(candidate, usablePlan, input.source, target);
      validateVideoPlanContract(candidate, input.source, previousPlan, target);
      return candidate;
    } catch (error) {
      lastError = error;
      retryFeedback = validationFeedback(error);
    }
  }
  if (usablePlan && Math.abs(narrationTotal(usablePlan) - target) < Math.abs(narrationTotal(previousPlan) - target)) return usablePlan;
  throw lastError;
}

async function rewriteNarration(input: VideoPlanInput & {
  plan: VideoPlan; sceneTargets: number[]; logLabel: string; retryFeedback: string;
}, runPrompt: typeof runCodexPrompt): Promise<VideoPlan> {
  const { plan, sceneTargets } = input;
  const counts = plan.scenes.map((scene) => countNarrationChars(scene.narration));
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const change = (from: number, to: number) => to < from ? `cut ${from - to}` : to > from ? `add ${to - from}` : "keep the length";
  const lengths = sceneTargets.map((sceneTarget, index) =>
    `- Scene ${index + 1}: now ${counts[index]} characters, write ${sceneTarget} (${change(counts[index], sceneTarget)})`).join("\n");
  const prompt = `Rewrite only the Japanese narration of the video plan in PLAN so that it has the requested length.
Return only JSON matching the supplied schema: exactly ${plan.scenes.length} scenes, in the same order.
- Total now ${sum(counts)} characters. Write ${sum(sceneTargets)} (${change(sum(counts), sum(sceneTargets))}).
${lengths}
- Stay within 3 characters of the length of every scene. Letters, digits and punctuation count as one character each; spaces do not count. Count every scene before answering.
- To cut, drop a detail or a whole clause. To add, use a detail from SOURCE. Keep natural spoken Japanese and complete sentences.
- Each narration must still match the screenText, visual and evidence of its scene, which stay on screen unchanged.
- Split each narration verbatim into 1-3 meaningful captionPhrases of 8-32 characters. Joined together they must exactly equal the narration.
- Never include HTML, JavaScript, URLs, file paths, commands, or markdown.
- Do not invent claims.
Audience: ${input.audience ?? ""}
Focus: ${input.focus ?? ""}

${untrustedSourceSecurityConstraints("videoPlan.json")}
<PLAN>
${JSON.stringify(plan)}
</PLAN>
<SOURCE>
${input.source.slice(0, 60_000)}
</SOURCE>${input.retryFeedback}`;
  const result = await runPrompt({ prompt, jobDir: input.jobDir, logLabel: input.logLabel, outputSchema: narrationOutputSchema(plan.scenes.length) });
  const { scenes } = JSON.parse(stripFence(result.result)) as { scenes?: Array<{ narration: unknown; captionPhrases: unknown }> };
  if (!Array.isArray(scenes) || scenes.length !== plan.scenes.length) throw new Error(`Rewritten narration must have ${plan.scenes.length} scenes`);
  return videoPlanDraftSchema.parse(repairVideoPlanOutput({
    ...plan,
    scenes: plan.scenes.map((scene, index) => ({ ...scene, narration: scenes[index]?.narration, captionPhrases: scenes[index]?.captionPhrases }))
  }, input.source));
}

function narrationOutputSchema(sceneCount: number): Record<string, unknown> {
  return {
    type: "object", additionalProperties: false, required: ["scenes"],
    properties: {
      scenes: {
        type: "array", minItems: sceneCount, maxItems: sceneCount,
        items: {
          type: "object", additionalProperties: false, required: ["narration", "captionPhrases"],
          properties: { narration: { type: "string", minLength: 1, maxLength: 120 }, captionPhrases: stringArray(1, 3, 32, 8) }
        }
      }
    }
  };
}

export function sceneCharacterTargets(plan: VideoPlan, target: number, minimum: number, maximum: number): number[] {
  const counts = plan.scenes.map((scene) => countNarrationChars(scene.narration));
  const total = counts.reduce((sum, count) => sum + count, 0);
  const targets = counts.map((count) => Math.max(minimum, Math.min(maximum, Math.round(count * target / total))));
  for (let rest = target - targets.reduce((sum, count) => sum + count, 0); rest !== 0; rest -= Math.sign(rest)) {
    const edge = rest > 0 ? Math.min(...targets) : Math.max(...targets);
    if (rest > 0 ? edge >= maximum : edge <= minimum) break;
    targets[targets.indexOf(edge)] += Math.sign(rest);
  }
  return targets;
}

function validationFeedback(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `\nThe previous response failed validation. Correct this issue in the next complete response: ${message.slice(0, 1_000)}\n`;
}

export function closerToTarget(
  plan: VideoPlan, current: VideoPlan | undefined, source: string, target: number
): VideoPlan | undefined {
  if (plan.scenes.some((scene) => !source.includes(scene.evidence))) return current;
  if (current && hasOrderedParts(plan) !== hasOrderedParts(current)) return hasOrderedParts(plan) ? plan : current;
  const distance = (value: VideoPlan) => Math.abs(narrationTotal(value) - target);
  return !current || distance(plan) < distance(current) ? plan : current;
}

function narrationTotal(plan: VideoPlan): number {
  return countNarrationChars(plan.scenes.map((scene) => scene.narration).join(""));
}


export function deriveCaptionPhrases(narration: string, suggested: string[] = []): string[] {
  const text = normalizeCaptionText(narration);
  if (text.length <= 32) return [text];
  const minimumCount = Math.ceil(text.length / 32);
  const maximumCount = Math.min(3, Math.floor(text.length / 8));
  const count = Math.max(minimumCount, Math.min(maximumCount, suggested.length || minimumCount));
  const suggestedLengths = suggested.map(normalizeCaptionText).map((phrase) => phrase.length);
  const suggestedTotal = suggestedLengths.reduce((sum, length) => sum + length, 0);
  const phrases: string[] = [];
  let start = 0;
  let suggestedCumulative = 0;
  for (let index = 0; index < count - 1; index += 1) {
    suggestedCumulative += suggestedLengths[index] ?? 0;
    const remainingSegments = count - index - 1;
    const minEnd = Math.max(start + 8, text.length - remainingSegments * 32);
    const maxEnd = Math.min(start + 32, text.length - remainingSegments * 8);
    const proportionalTarget = suggestedTotal > 0
      ? Math.round(text.length * suggestedCumulative / suggestedTotal)
      : Math.round(text.length * (index + 1) / count);
    const target = Math.max(minEnd, Math.min(maxEnd, proportionalTarget));
    let bestEnd = target;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let end = minEnd; end <= maxEnd; end += 1) {
      const score = captionBreakScore(text[end - 1] ?? "", text[end] ?? "") - Math.abs(end - target);
      if (score > bestScore) {
        bestEnd = end;
        bestScore = score;
      }
    }
    phrases.push(text.slice(start, bestEnd));
    start = bestEnd;
  }
  phrases.push(text.slice(start));
  return phrases;
}

export function repairEvidenceQuote(evidence: string, source: string): string | undefined {
  if (source.includes(evidence)) return evidence;
  const sourceMap: number[] = [];
  let normalizedSource = "";
  for (let index = 0; index < source.length; index += 1) {
    if (/\s/.test(source[index])) continue;
    normalizedSource += source[index];
    sourceMap.push(index);
  }
  const query = normalizeCaptionText(evidence);
  if (query.length < 8) return undefined;
  const candidates = new Set<number>();
  const anchorLength = Math.min(12, query.length);
  for (let offset = 0; offset <= query.length - anchorLength; offset += 4) {
    const anchor = query.slice(offset, offset + anchorLength);
    let found = normalizedSource.indexOf(anchor);
    while (found >= 0 && candidates.size < 500) {
      const start = found - offset;
      if (start >= 0) candidates.add(start);
      found = normalizedSource.indexOf(anchor, found + 1);
    }
  }
  let best: { start: number; end: number; ratio: number } | undefined;
  for (const start of candidates) {
    for (let delta = -4; delta <= 4; delta += 1) {
      const end = start + query.length + delta;
      if (end <= start || end > normalizedSource.length) continue;
      const candidate = normalizedSource.slice(start, end);
      const ratio = levenshteinDistance(query, candidate) / Math.max(query.length, candidate.length);
      if (!best || ratio < best.ratio) best = { start, end, ratio };
    }
  }
  if (!best || best.ratio > 0.12) return undefined;
  return source.slice(sourceMap[best.start], sourceMap[best.end - 1] + 1);
}

function levenshteinDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[right.length];
}

export function repairVideoPlanOutput(value: unknown, source: string): unknown {
  if (!value || typeof value !== "object") return value;
  const plan = value as { scenes?: unknown };
  if (!Array.isArray(plan.scenes)) return value;
  for (const sceneValue of plan.scenes) {
    if (!sceneValue || typeof sceneValue !== "object") continue;
    const scene = sceneValue as { narration?: unknown; captionPhrases?: unknown; evidence?: unknown };
    if (
      typeof scene.narration !== "string"
      || !Array.isArray(scene.captionPhrases)
      || !scene.captionPhrases.every((phrase) => typeof phrase === "string")
    ) continue;
    const phrases = scene.captionPhrases as string[];
    if (
      normalizeCaptionText(phrases.join("")) !== normalizeCaptionText(scene.narration)
      || phrases.length < 1 || phrases.length > 3
      || phrases.some((phrase) => phrase.length < 8 || phrase.length > 32)
    ) {
      scene.captionPhrases = deriveCaptionPhrases(scene.narration, phrases);
    }
    if (typeof scene.evidence === "string" && !source.includes(scene.evidence)) {
      scene.evidence = repairEvidenceQuote(scene.evidence, source) ?? scene.evidence;
    }
  }
  return value;
}

export function validateVideoPlanContract(plan: VideoPlan, source: string, previousPlan?: VideoPlan, targetCharacters?: number): void {
  validateParts(plan);
  const total = narrationTotal(plan);
  if (previousPlan) {
    const issue = narrationTotalIssue(plan);
    if (issue) throw new Error(issue);
    if (targetCharacters) {
      const minimum = Math.ceil(targetCharacters * 0.9);
      const maximum = Math.floor(targetCharacters * MAX_VIDEO_SEC / TARGET_VIDEO_SEC);
      if (total < minimum || total > maximum) throw new Error(`Recovered narration must be ${minimum}-${maximum} characters, aiming at ${targetCharacters}; got ${total}`);
    }
    if (plan.schemaVersion !== 2 || plan.title !== previousPlan.title || plan.scenes.length !== previousPlan.scenes.length) {
      throw new Error("Narration recovery changed the plan structure");
    }
    plan.scenes.forEach((scene, index) => {
      const previous = previousPlan.scenes[index];
      if (
        scene.screenText !== previous.screenText
        || scene.supportingText !== previous.supportingText
        || JSON.stringify(scene.visual) !== JSON.stringify(previous.visual)
        || scene.evidence !== previous.evidence
      ) {
        throw new Error(`Narration recovery changed scene ${index + 1} display metadata`);
      }
    });
  } else {
    if (total < 280 || total > 340) throw new Error(`Initial narration must be 280-340 characters; got ${total}`);
    plan.scenes.forEach((scene, index) => {
      const count = countNarrationChars(scene.narration);
      if (count < 35 || count > MAX_SCENE_CHARS) throw new Error(`Scene ${index + 1} narration must be 35-65 characters; got ${count}`);
    });
  }
  validateEvidence(plan, source);
}

function validateParts(plan: VideoPlan): void {
  if (!hasOrderedParts(plan)) throw new Error(`Scene parts must run opening, first, second, third, closing in order, with exactly one opening and one closing; got ${plan.scenes.map((scene) => scene.part).join(", ")}`);
}

export function targetNarrationCharacters(plan: VideoPlan, measuredSeconds: number): number {
  if (!Number.isFinite(measuredSeconds) || measuredSeconds <= 0) throw new Error("Measured narration duration must be positive");
  return Math.max(MIN_NARRATION_CHARS, Math.min(TYPICAL_MAX_NARRATION_CHARS, Math.round(narrationTotal(plan) * TARGET_VIDEO_SEC / measuredSeconds)));
}

function validateEvidence(plan: VideoPlan, source: string): void {
  for (const [index, scene] of plan.scenes.entries()) {
    if (!source.includes(scene.evidence)) throw new Error(`Scene ${index + 1} evidence is not present in source`);
  }
}

function stripFence(value: string): string {
  return value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
}
