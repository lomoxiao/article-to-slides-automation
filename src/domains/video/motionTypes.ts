import { z } from "zod";
import type { VideoPlan, VideoScene } from "./types.js";

const forbiddenValue = /[<>`{};\\]|(?:\?{2,})|(?:\b(?:https?|ftp|file):\/\/)|(?:www\.)|(?:\.\.?\/)|(?:[A-Za-z]:[\\/])|(?:\$\()|(?:=>)|(?:[.#][A-Za-z_-][\w-]*)|(?:\[[A-Za-z][^\]]*\])|(?:\b(?:function|eval|gsap|document|window|querySelector|url)\s*(?:\.|\())/i;
const diagramText = (minimum: number, maximum: number) =>
  z.string().min(minimum).max(maximum).refine((value) => !forbiddenValue.test(value), "unsafe diagram text");

export const motionModeSchema = z.enum(["basic", "rich"]);
export type MotionMode = z.infer<typeof motionModeSchema>;
export const diagramToneSchema = z.enum(["neutral", "accent", "positive", "warning", "danger"]);

const diagramItemSchema = z.object({
  label: diagramText(1, 24),
  detail: diagramText(1, 40).optional(),
  tone: diagramToneSchema.default("neutral")
}).strict();

const stepsSchema = z.array(diagramItemSchema).min(3).max(5);
const pathsSchema = z.array(diagramItemSchema).min(2).max(4);
const groupSchema = z.object({ label: diagramText(1, 24), items: z.array(diagramText(1, 24)).min(1).max(3) }).strict();

const topologySchema = z.object({
  kind: z.literal("topology"),
  nodes: z.array(diagramItemSchema).min(2).max(6),
  edges: z.array(z.object({
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    label: diagramText(1, 24).optional(),
    state: z.enum(["active", "removed", "promoted"]).default("active")
  }).strict()).min(1).max(8)
}).strict().superRefine((diagram, ctx) => {
  diagram.edges.forEach((edge, index) => {
    if (edge.from >= diagram.nodes.length || edge.to >= diagram.nodes.length || edge.from === edge.to) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["edges", index], message: "edge references an invalid node" });
    }
  });
});

const migrationSchema = z.object({ kind: z.literal("migration"), before: groupSchema, after: groupSchema }).strict();
const cycleSchema = z.object({ kind: z.literal("cycle"), center: diagramText(1, 24).optional(), steps: stepsSchema }).strict();
const loopSchema = z.object({ kind: z.literal("loop"), center: diagramText(1, 24).optional(), steps: stepsSchema }).strict();
const timelineSchema = z.object({ kind: z.literal("timeline"), steps: stepsSchema }).strict();
const branchSchema = z.object({ kind: z.literal("branch"), source: diagramItemSchema, paths: pathsSchema }).strict();
const causeEffectSchema = z.object({ kind: z.literal("cause-effect"), source: diagramItemSchema, paths: pathsSchema }).strict();
const layersSchema = z.object({
  kind: z.literal("layers"),
  layers: z.array(diagramItemSchema).min(2).max(4),
  focusIndex: z.number().int().nonnegative()
}).strict().superRefine((diagram, ctx) => {
  if (diagram.focusIndex >= diagram.layers.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["focusIndex"], message: "focusIndex is outside layers" });
  }
});
const gatesSchema = z.object({
  kind: z.literal("gates"),
  token: diagramText(1, 16),
  gates: z.array(diagramItemSchema).min(2).max(4),
  result: diagramText(1, 24),
  blocked: diagramText(1, 24).optional()
}).strict();
const metricSchema = z.object({
  kind: z.literal("metric"), value: diagramText(1, 12), label: diagramText(1, 24), comparison: diagramText(1, 24).optional()
}).strict();
const openingSchema = z.object({
  kind: z.literal("opening"), lead: diagramText(2, 24),
  asides: z.array(z.object({ label: diagramText(1, 10), detail: diagramText(1, 10).optional() }).strict()).max(2),
  answer: diagramText(1, 14), note: diagramText(1, 12).optional()
}).strict();
const statementSchema = z.object({
  kind: z.literal("statement"), parts: z.array(diagramText(2, 16)).min(1).max(2), key: diagramText(2, 14)
}).strict();
const closingSchema = z.object({
  kind: z.literal("closing"), lead: diagramText(2, 24), first: diagramText(2, 12).optional(), answer: diagramText(2, 14)
}).strict();
const chartSchema = z.object({
  kind: z.literal("chart"), style: z.enum(["bar", "line"]), unit: diagramText(1, 6).optional(),
  points: z.array(z.object({ label: diagramText(1, 10), value: diagramText(1, 10) }).strict()).min(2).max(6)
}).strict().superRefine((diagram, ctx) => {
  diagram.points.forEach((point, index) => {
    if (chartValue(point.value) === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["points", index], message: "chart value must be a plain non-negative number" });
  });
});
const codeSchema = z.object({
  kind: z.literal("code"),
  // コードは記号を含むため diagramText を通せない。表示時の escapeHtml と、引用との完全一致で守る。
  lines: z.array(z.string().min(1).max(60).regex(/^[^\p{Cc}]+$/u)).min(1).max(6),
  focusIndex: z.number().int().nonnegative(), note: diagramText(2, 24)
}).strict().superRefine((diagram, ctx) => {
  if (diagram.focusIndex >= diagram.lines.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["focusIndex"], message: "focusIndex is outside lines" });
});
const screenSchema = z.object({
  kind: z.literal("screen"), title: diagramText(1, 12), rows: z.array(diagramText(1, 20)).min(2).max(4), action: diagramText(1, 10)
}).strict();
const legacySchema = z.object({ kind: z.literal("legacy") }).strict();

export const motionDiagramSchema = z.union([
  legacySchema, topologySchema, migrationSchema, cycleSchema, branchSchema, loopSchema,
  layersSchema, gatesSchema, timelineSchema, metricSchema, causeEffectSchema,
  openingSchema, statementSchema, closingSchema, chartSchema, codeSchema, screenSchema
]);
export type MotionDiagram = z.infer<typeof motionDiagramSchema>;
export type MotionDiagramKind = MotionDiagram["kind"];

export const motionSceneSchema = z.object({ sceneIndex: z.number().int().nonnegative(), diagram: motionDiagramSchema }).strict();
export const INFOGRAPHIC_THEME = "infographic-v1";
export const motionPlanSchema = z.object({
  schemaVersion: z.literal(1),
  // dark-cyan-v1 は、以前の版で作り終えたジョブを後からアップロードするときの読み込み用。
  theme: z.enum(["dark-cyan-v1", "infographic-v1"]),
  scenes: z.array(motionSceneSchema).min(6).max(8)
}).strict();
export type MotionPlan = z.infer<typeof motionPlanSchema>;

export function validateMotionPlanContract(motionPlan: MotionPlan, videoPlan: VideoPlan, requireRich = true): void {
  if (motionPlan.scenes.length !== videoPlan.scenes.length) throw new Error("MotionPlan scene count must match VideoPlan");
  motionPlan.scenes.forEach((scene, index) => {
    if (scene.sceneIndex !== index) throw new Error(`MotionPlan sceneIndex must be ordered; got ${scene.sceneIndex} at ${index}`);
  });
  motionPlan.scenes.forEach((scene, index) => {
    const issue = unsupportedDiagram(scene.diagram, videoPlan.scenes[index]);
    if (issue) throw new Error(`MotionPlan scene ${index + 1} ${issue}`);
  });
  if (!requireRich) return;
  const last = motionPlan.scenes.length - 1;
  motionPlan.scenes.forEach(({ diagram: { kind } }, index) => {
    if (kind === "opening" && index !== 0) throw new Error("MotionPlan may use opening only in the first scene");
    if (kind === "closing" && index !== last) throw new Error("MotionPlan may use closing only in the last scene");
  });
  if (motionPlan.scenes.filter((scene) => scene.diagram.kind === "statement").length > 1) throw new Error("MotionPlan may use statement only once");
  const kinds = motionPlan.scenes.map((scene) => scene.diagram.kind).filter((kind) => kind !== "legacy");
  if (kinds.length < 4) throw new Error(`MotionPlan must contain at least 4 rich diagrams; got ${kinds.length}`);
  if (new Set(kinds).size < 3) throw new Error("MotionPlan must use at least 3 rich diagram kinds");
  for (let index = 1; index < motionPlan.scenes.length; index += 1) {
    const previous = motionPlan.scenes[index - 1].diagram.kind;
    const current = motionPlan.scenes[index].diagram.kind;
    if (current !== "legacy" && current === previous) throw new Error(`MotionPlan repeats ${current} in consecutive scenes`);
  }
  for (const kind of new Set(kinds)) {
    if (kinds.filter((candidate) => candidate === kind).length > 2) throw new Error(`MotionPlan uses ${kind} more than twice`);
  }
}

export function chartValue(value: string): number | undefined {
  const plain = value.normalize("NFKC").replace(/,/g, "");
  return /^\d+(?:\.\d+)?$/.test(plain) ? Number(plain) : undefined;
}

const comparable = (value: string) => value.normalize("NFKC").replace(/[\s,]/gu, "");

/** 記事の引用で裏付けられない数字・グラフ・コード・画面の文言を見つける。 */
export function unsupportedDiagram(diagram: MotionDiagram, scene: VideoScene): string | undefined {
  if (diagram.kind === "legacy") return undefined;
  const evidence = comparable(scene.evidence);
  const quoted = (value: string) => evidence.includes(comparable(value));
  if (diagram.kind === "code") {
    const lines = new Set(scene.evidence.split(/\r?\n/).map((line) => line.trimEnd()));
    return diagram.lines.every((line) => lines.has(line.trimEnd())) ? undefined : "shows code that is not quoted in evidence";
  }
  const numbersIn = (value: string) => comparable(value).match(/\d+(?:\.\d+)?/g) ?? [];
  if (diagram.kind === "chart") {
    const known = new Set(numbersIn(scene.evidence));
    return diagram.points.every((point) => quoted(point.label) && known.has(comparable(point.value))) && (!diagram.unit || quoted(diagram.unit))
      ? undefined : "shows chart data that is not quoted in evidence";
  }
  if (diagram.kind === "screen") {
    return [diagram.title, ...diagram.rows, diagram.action].every(quoted) ? undefined : "shows screen text that is not quoted in evidence";
  }
  const { kind: _kind, ...content } = diagram;
  const known = new Set(numbersIn([scene.evidence, scene.narration, scene.screenText, scene.supportingText].join("\n")));
  const unknown = diagramStrings(content).flatMap(numbersIn).find((number) => !known.has(number));
  return unknown === undefined ? undefined : `shows the number ${unknown}, which is not in the scene`;
}

function diagramStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(diagramStrings);
}

export function createBasicMotionPlan(videoPlan: VideoPlan): MotionPlan {
  return {
    schemaVersion: 1,
    theme: INFOGRAPHIC_THEME,
    scenes: videoPlan.scenes.map((_, sceneIndex) => ({ sceneIndex, diagram: { kind: "legacy" } }))
  };
}
