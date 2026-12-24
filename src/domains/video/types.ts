import { z } from "zod";
import type { MotionMode } from "./motionTypes.js";

const forbiddenValue = /<\/?(?:script|iframe|object|embed|html)|(?:https?:\/\/)|(?:\.\.[/\\])|(?:[A-Za-z]:\\)|(?:\$\()|(?:`)/i;
const safeText = (minimum: number, maximum: number) =>
  z.string().min(minimum).max(maximum).refine((value) => !forbiddenValue.test(value), "unsafe text");
const itemList = z.array(safeText(2, 32)).min(2).max(4);

export const visualSpecSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("title"), keywords: z.array(safeText(2, 20)).min(2).max(3) }),
  z.object({ kind: z.literal("keypoints"), items: itemList }),
  z.object({ kind: z.literal("steps"), items: itemList }),
  z.object({ kind: z.literal("summary"), items: itemList }),
  z.object({
    kind: z.literal("compare"),
    left: z.object({ label: safeText(1, 18), items: z.array(safeText(2, 28)).min(1).max(3) }),
    right: z.object({ label: safeText(1, 18), items: z.array(safeText(2, 28)).min(1).max(3) })
  }),
  z.object({ kind: z.literal("number"), value: safeText(1, 12), label: safeText(2, 32) }),
  z.object({ kind: z.literal("quote"), text: safeText(4, 60) })
]);

export const videoStructureSchema = z.enum(["news", "explain", "compare", "story"]);
export type VideoStructure = z.infer<typeof videoStructureSchema>;
export const scenePartSchema = z.enum(["opening", "first", "second", "third", "closing"]);
export type ScenePart = z.infer<typeof scenePartSchema>;

export const videoSceneSchema = z.object({
  part: scenePartSchema.optional(),
  narration: safeText(1, 120),
  captionPhrases: z.array(safeText(8, 32)).min(1).max(3),
  screenText: safeText(4, 40),
  supportingText: safeText(15, 60),
  visual: visualSpecSchema,
  evidence: safeText(1, 300)
}).superRefine((scene, ctx) => {
  if (normalizeCaptionText(scene.captionPhrases.join("")) !== normalizeCaptionText(scene.narration)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["captionPhrases"], message: "captionPhrases must concatenate to narration" });
  }
});

export const MIN_VIDEO_SEC = 55;
export const MAX_VIDEO_SEC = 70;
export const MAX_SCENE_CHARS = 65;
// Gemini の声の実測（2026-12-24、17 回）は 1 秒 4.37〜5.77 字、平均 4.92 字。atempo 1.1 倍で 70 秒に収まる上限は、平均の速さで 380 字、最速で 440 字。
export const MIN_NARRATION_CHARS = 240;
export const TYPICAL_MAX_NARRATION_CHARS = 380;
export const MAX_NARRATION_CHARS = 440;

export const videoPlanDraftSchema = z.object({
  schemaVersion: z.literal(2),
  title: safeText(1, 100),
  structure: videoStructureSchema.optional(),
  scenes: z.array(videoSceneSchema).min(6).max(8)
});

export const videoPlanSchema = videoPlanDraftSchema.superRefine((plan, ctx) => {
  const issue = narrationTotalIssue(plan);
  if (issue) ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue });
});

export function narrationTotalIssue(plan: { scenes: Array<{ narration: string }> }): string | undefined {
  const counts = plan.scenes.map((scene) => countNarrationChars(scene.narration));
  const total = counts.reduce((sum, count) => sum + count, 0);
  const maximum = counts.some((count) => count > MAX_SCENE_CHARS) ? TYPICAL_MAX_NARRATION_CHARS : MAX_NARRATION_CHARS;
  return total < MIN_NARRATION_CHARS || total > maximum
    ? `narration total must be ${MIN_NARRATION_CHARS}-${maximum} characters; got ${total}`
    : undefined;
}

export type VideoPlan = z.infer<typeof videoPlanSchema>;
export type VideoScene = z.infer<typeof videoSceneSchema>;
export type VisualSpec = z.infer<typeof visualSpecSchema>;
export const captionCueSchema = z.object({
  id: z.string().min(1),
  sceneIndex: z.number().int().nonnegative(),
  text: safeText(1, 80),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive()
}).refine((cue) => cue.endMs > cue.startMs, "caption cue must have a positive interval");

export type CaptionCue = z.infer<typeof captionCueSchema>;
export type VideoStatus = "pending" | "processing" | "action_required" | "completed" | "failed";
export type VideoStage = "video_queued" | "video_planning" | "video_tts" | "video_captioning" | "video_transcribing" | "video_rendering" | "video_uploading";
export type VideoArtifactKind = "mp4" | "projectArchive" | "manifest";
export type VideoExecutionMode = "managed" | "cli";

export type VideoJob = {
  id: string;
  url: string;
  sourceText?: string;
  sourceTitle?: string;
  audience?: string;
  focus?: string;
  motionMode?: MotionMode;
  motionModeUsed?: MotionMode;
  motionFallbackReason?: string;
  requestedBy?: string;
  sourceChannelId?: string;
  executionMode?: VideoExecutionMode;
  inputHash: string;
  status: VideoStatus;
  stage: VideoStage;
  createdAt: string;
  updatedAt: string;
  jobDir: string;
  driveFolderId?: string;
  mp4FileId?: string;
  projectArchiveFileId?: string;
  manifestFileId?: string;
  createPending?: Partial<Record<VideoArtifactKind, boolean>>;
  completedSteps?: string[];
  durationRecoveryAttempted?: boolean;
  ttsUsed?: { provider: string; model?: string; voice: string; paidRequests?: number };
  ttsFallbackReason?: string;
  durationSec?: number;
  sizeBytes?: number;
  errorCode?: string;
  error?: string;
};

export function countNarrationChars(value: string): number {
  return value.replace(/[\s*_`#>\-[\]()]/g, "").length;
}

export function normalizeCaptionText(value: string): string {
  return value.normalize("NFKC").replace(/\s/gu, "");
}
