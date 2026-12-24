import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MotionPlan } from "./motionTypes.js";
import { emphasizeCaption, sceneDisplayText } from "./captionEmphasis.js";
import { escapeHtml } from "./html.js";
import { renderScene } from "./infographic.js";
import { infographicCss } from "./infographicStyle.js";
import { fitText } from "./textFit.js";
import type { CaptionCue, VideoPlan } from "./types.js";

export type CompositionResult = {
  sceneStarts: number[]; sceneMidpoints: number[]; inspectionTimes: number[]; sceneSnapshotTimes: number[]; durationSec: number;
};

export async function createHyperframesProject(input: {
  projectDir: string; plan: VideoPlan; motionPlan?: MotionPlan; sceneDurations: number[]; captions: CaptionCue[]; narrationPath: string;
}): Promise<CompositionResult> {
  const assetsDir = path.join(input.projectDir, "assets");
  await mkdir(assetsDir, { recursive: true });
  await Promise.all([
    copyFile(input.narrationPath, path.join(assetsDir, "narration.wav")),
    copyFile(path.resolve("node_modules", "gsap", "dist", "gsap.min.js"), path.join(assetsDir, "gsap.min.js")),
    copyFile(path.resolve("assets", "video", "NotoSansJP.ttf"), path.join(assetsDir, "NotoSansJP.ttf")),
    copyFile(path.resolve("assets", "video", "OFL.txt"), path.join(assetsDir, "OFL.txt"))
  ]);
  const clock = calculateSceneTimeline(input.sceneDurations);
  const rendered = input.plan.scenes.map((scene, index) => renderScene({
    scene, index, count: input.plan.scenes.length, start: clock.sceneStarts[index], duration: input.sceneDurations[index],
    diagram: input.motionPlan?.scenes[index]?.diagram ?? { kind: "legacy" },
    structure: input.plan.structure, previousPart: input.plan.scenes[index - 1]?.part
  }));
  const inspectionTimes = unique([...clock.sceneMidpoints, ...rendered.map((value) => value.peak)]).slice(0, 16);
  const sceneSnapshotTimes = rendered.map((value) => value.peak);
  const captions = input.captions.map((cue) => renderCaption(cue, clock.durationSec, sceneDisplayText(input.plan.scenes[cue.sceneIndex]))).join("");
  const html = `<!doctype html><html lang="ja" data-resolution="landscape"><head><meta charset="UTF-8"><meta name="viewport" content="width=1920,height=1080"><script src="./assets/gsap.min.js"></script><style>${infographicCss()}</style></head><body><div id="root" data-composition-id="main" data-start="0" data-duration="${clock.durationSec.toFixed(3)}" data-width="1920" data-height="1080"><audio id="narration-audio" class="clip" src="./assets/narration.wav" data-start="0" data-duration="${clock.durationSec.toFixed(3)}" data-track-index="90" data-volume="1"></audio>${rendered.map((value) => value.html).join("")}${captions}</div><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});${rendered.map((value) => value.timeline).join("")}${input.captions.map((cue) => captionTimeline(cue, clock.durationSec)).join("")}tl.to({},{duration:${clock.durationSec.toFixed(3)}},0);window.__timelines.main=tl;</script></body></html>`;
  await Promise.all([
    writeFile(path.join(input.projectDir, "index.html"), html, "utf8"),
    writeFile(path.join(input.projectDir, "hyperframes.json"), JSON.stringify({ media: { autoProxy: true }, paths: { blocks: "compositions", components: "compositions/components", assets: "assets" } }, null, 2) + "\n", "utf8"),
    writeFile(path.join(input.projectDir, "meta.json"), JSON.stringify({ id: "article-motion-explainer", name: input.plan.title }, null, 2) + "\n", "utf8")
  ]);
  return { ...clock, inspectionTimes, sceneSnapshotTimes };
}

export function calculateSceneTimeline(sceneDurations: number[]): { sceneStarts: number[]; sceneMidpoints: number[]; durationSec: number } {
  if (!sceneDurations.length || sceneDurations.some((duration) => !Number.isFinite(duration) || duration <= 0)) throw new Error("Scene durations must be finite positive numbers");
  const sceneStarts: number[] = []; let cursor = 0;
  for (const duration of sceneDurations) { sceneStarts.push(cursor); cursor += duration; }
  return { sceneStarts, sceneMidpoints: sceneStarts.map((start, index) => start + sceneDurations[index] / 2), durationSec: cursor };
}

function renderCaption(cue: CaptionCue, total: number, displayText: string): string { const start = Math.max(0, Math.min(total, cue.startMs / 1000)); const end = Math.max(start + .001, Math.min(total, cue.endMs / 1000)); const size = Math.max(fitText(cue.text, { width: 1720, lines: 1, max: 52, min: 42 }), fitText(cue.text, { width: 1720, lines: 2, max: 42, min: 34 })); return `<div id="${escapeHtml(cue.id)}" class="caption-cue clip" style="font-size:${size}px" data-layout-allow-overlap="true" data-start="${start.toFixed(3)}" data-duration="${(end - start).toFixed(3)}" data-track-index="60"><span id="${escapeHtml(cue.id)}-inner" class="caption-inner">${emphasizeCaption(cue.text, displayText)}</span></div>`; }
function captionTimeline(cue: CaptionCue, total: number): string { const start = Math.max(0, Math.min(total, cue.startMs / 1000)); const end = Math.max(start + .001, Math.min(total, cue.endMs / 1000)); return `tl.fromTo("#${cue.id}-inner",{opacity:0},{opacity:1,duration:.16},${start.toFixed(3)});tl.to("#${cue.id}-inner",{opacity:0,duration:.14},${Math.max(start, end - .14).toFixed(3)});tl.set("#${cue.id}-inner",{opacity:0},${end.toFixed(3)});`; }
function unique(values: number[]): number[] { return [...new Set(values.map((value) => Math.round(value * 1000) / 1000))].sort((a, b) => a - b); }
