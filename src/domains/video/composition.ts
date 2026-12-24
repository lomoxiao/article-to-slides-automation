import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MotionDiagram, MotionPlan } from "./motionTypes.js";
import { emphasizeCaption, sceneDisplayText } from "./captionEmphasis.js";
import { escapeHtml } from "./html.js";
import { fitItems, fitText, type FitItem } from "./textFit.js";
import type { CaptionCue, VideoPlan, VideoScene, VisualSpec } from "./types.js";

// 図解を置く領域。css() の .visual-stage と .diagram の寸法と一致させる。
const DIAGRAM_WIDTH = 1008;
const DIAGRAM_HEIGHT = 680;
const COPY_WIDTH = 600;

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
    scene, index, start: clock.sceneStarts[index], duration: input.sceneDurations[index],
    diagram: input.motionPlan?.scenes[index]?.diagram ?? { kind: "legacy" },
    cues: input.captions.filter((cue) => cue.sceneIndex === index)
  }));
  const inspectionTimes = unique([...clock.sceneMidpoints, ...rendered.filter((value) => value.rich).map((value) => value.peak)]).slice(0, 16);
  const sceneSnapshotTimes = rendered.map((value, index) => value.rich ? value.peak : clock.sceneMidpoints[index]);
  const captions = input.captions.map((cue) => renderCaption(cue, clock.durationSec, sceneDisplayText(input.plan.scenes[cue.sceneIndex]))).join("");
  const html = `<!doctype html><html lang="ja" data-resolution="landscape"><head><meta charset="UTF-8"><meta name="viewport" content="width=1920,height=1080"><script src="./assets/gsap.min.js"></script><style>${css()}</style></head><body><div id="root" data-composition-id="main" data-start="0" data-duration="${clock.durationSec.toFixed(3)}" data-width="1920" data-height="1080"><div class="grid"></div><div class="topbar"><i></i>${escapeHtml(shortTitle(input.plan.title))}</div><audio id="narration-audio" class="clip" src="./assets/narration.wav" data-start="0" data-duration="${clock.durationSec.toFixed(3)}" data-track-index="90" data-volume="1"></audio>${rendered.map((value) => value.html).join("")}${captions}<div class="progress"><div class="progress-fill"></div></div></div><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});${rendered.map((value) => value.timeline).join("")}tl.fromTo(".progress-fill",{scaleX:0},{scaleX:1,duration:${clock.durationSec.toFixed(3)},ease:"none"},0);tl.to(".grid",{backgroundPosition:"192px 128px",duration:${clock.durationSec.toFixed(3)},ease:"none"},0);${input.captions.map((cue) => captionTimeline(cue, clock.durationSec)).join("")}tl.to({},{duration:${clock.durationSec.toFixed(3)}},0);window.__timelines.main=tl;</script></body></html>`;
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

function renderScene(input: { scene: VideoScene; diagram: MotionDiagram; index: number; start: number; duration: number; cues: CaptionCue[] }) {
  const { scene, diagram, index, start, duration, cues } = input;
  const end = start + duration; const rich = diagram.kind !== "legacy";
  const cueStarts = cues.map((cue) => cue.startMs / 1000);
  const beat1 = cueStarts[1] ?? start + duration * .38; const beat2 = cueStarts[2] ?? start + duration * .64;
  const peak = Math.min(end - .55, Math.max(beat2 + .35, start + duration * .68));
  const headlineSize = Math.max(...[2, 3, 4].map((lines) => fitText(scene.screenText, { width: COPY_WIDTH, lines, max: [92, 84, 66][lines - 2], min: 48 })));
  const supportingSize = fitText(scene.supportingText, { width: COPY_WIDTH, lines: 4, max: 38, min: 30 });
  const visual = rich ? renderDiagram(diagram, index) : renderLegacy(scene.visual);
  const timeline = `tl.fromTo("#scene-content-${index}",{opacity:0,scale:1.025},{opacity:1,scale:1,duration:.55,ease:"power3.out"},${start.toFixed(3)});tl.to("#scene-content-${index}",{opacity:0,scale:.99,duration:.35,ease:"power2.in"},${(end - .35).toFixed(3)});tl.set("#scene-content-${index}",{opacity:0},${end.toFixed(3)});tl.fromTo("#scene-${index} .kicker",{opacity:0,x:-30},{opacity:1,x:0,duration:.5,ease:"power3.out"},${(start + .14).toFixed(3)});tl.fromTo("#scene-${index} .headline",{opacity:0,y:36},{opacity:1,y:0,duration:.65,ease:"power3.out"},${(start + .28).toFixed(3)});tl.fromTo("#scene-${index} .supporting",{opacity:0,y:22},{opacity:1,y:0,duration:.5,ease:"power2.out"},${(start + .65).toFixed(3)});tl.fromTo("#scene-${index} .visual-stage",{opacity:0,x:64},{opacity:1,x:0,duration:.7,ease:"expo.out"},${(start + .22).toFixed(3)});${rich ? richTimeline(index, start, beat1, beat2, peak, diagram.kind, visual) : `tl.fromTo("#scene-${index} .legacy-item",{opacity:0,y:22},{opacity:1,y:0,duration:.38,stagger:.12,ease:"power2.out"},${(start + .8).toFixed(3)});`}`;
  const html = `<section id="scene-${index}" class="scene clip" data-layout-allow-occlusion="true" data-start="${start.toFixed(3)}" data-duration="${duration.toFixed(3)}" data-track-index="${index + 1}"><div id="scene-content-${index}" class="scene-content"><div class="copy"><div class="kicker">${String(index + 1).padStart(2, "0")} · ${label(diagram.kind)}</div><div class="headline" style="font-size:${headlineSize}px">${escapeHtml(scene.screenText)}</div><div class="supporting" style="font-size:${supportingSize}px">${escapeHtml(scene.supportingText)}</div></div><div class="visual-stage"><i class="led"></i>${visual}</div></div></section>`;
  return { html, timeline, peak, rich };
}

type DiagramItem = FitItem & { tone?: string };

function sizeVars(items: FitItem[], box: { width: number; height: number; max: number }, extra = ""): string {
  const { label: labelSize, detail } = fitItems(items, box);
  return `style="--label:${labelSize}px;--detail:${detail}px;${extra}"`;
}

function renderItem(value: DiagramItem, extra = ""): string {
  return `<div class="motion-item tone-${value.tone ?? "neutral"} ${extra}"><strong>${escapeHtml(value.label)}</strong>${value.detail ? `<small>${escapeHtml(value.detail)}</small>` : ""}</div>`;
}

function rowHeight(count: number, gap: number, max: number): number {
  return Math.min(max, Math.floor((DIAGRAM_HEIGHT - gap * (count - 1)) / count));
}

function renderDiagram(diagram: Exclude<MotionDiagram, { kind: "legacy" }>, sceneIndex: number): string {
  const open = (name: string, attributes = "") => `<div id="motion-${sceneIndex}" class="diagram ${name}" ${attributes}>`;
  if (diagram.kind === "topology") return renderTopology(diagram, open);
  if (diagram.kind === "migration") {
    const entries = [...diagram.before.items, ...diagram.after.items].map((entry) => ({ label: entry }));
    const rows = Math.max(diagram.before.items.length, diagram.after.items.length);
    const heading = Math.min(...[diagram.before, diagram.after].map((side) => fitText(side.label, { width: 400, lines: 2, max: 44, min: 26 })));
    const vars = sizeVars(entries, { width: 364, height: Math.min(210, Math.floor(430 / rows) - 36), max: 56 }, `--heading:${heading}px;`);
    return `${open("migration", vars)}${group(diagram.before, "before")}<div class="arrow">→</div>${group(diagram.after, "after focus")}</div>`;
  }
  if (diagram.kind === "cycle" || diagram.kind === "loop") {
    const { steps } = diagram;
    const firstRow = Math.ceil(steps.length / 2);
    const cardWidth = firstRow > 2 ? 320 : 430;
    const center = diagram.center ?? label(diagram.kind);
    const centerSize = fitText(center, { width: 420, lines: 2, max: 46, min: 24 });
    const card = (step: DiagramItem, index: number) => `<div class="orbit-item"><b>0${index + 1}</b>${renderItem(step)}</div>`;
    const cards = steps.map(card);
    return `${open("orbit", sizeVars(steps, { width: cardWidth - 72, height: 154, max: 70 }, `--card:${cardWidth}px;`))}<div class="orbit-ring flow-line"></div><div class="orbit-row">${cards.slice(0, firstRow).join("")}</div><div class="orbit-center focus" style="font-size:${centerSize}px">${escapeHtml(center)}</div><div class="orbit-row">${cards.slice(firstRow).join("")}</div><div class="token"></div></div>`;
  }
  if (diagram.kind === "timeline") {
    const count = diagram.steps.length;
    const columnBox = { width: Math.floor((DIAGRAM_WIDTH - 16 * (count - 1)) / count) - 44, height: 260, max: 60 };
    const upright = fitItems(diagram.steps, columnBox).label < 40;
    const height = rowHeight(count, 16, 180);
    const box = upright ? { width: DIAGRAM_WIDTH - 144, height: height - 28, max: 60 } : columnBox;
    const items = diagram.steps.map((step, index) => `<div class="timeline-item"><b>0${index + 1}</b>${renderItem(step)}</div>`).join("");
    return `${open(`timeline${upright ? " upright" : ""}`, sizeVars(diagram.steps, box, `--row:${height}px;`))}<div class="timeline-line ${upright ? "drop-line" : "flow-line"}"></div>${items}</div>`;
  }
  if (diagram.kind === "branch" || diagram.kind === "cause-effect") {
    const height = rowHeight(diagram.paths.length, 20, 220);
    const source = sizeVars([diagram.source], { width: 276, height: 380, max: 56 });
    const paths = sizeVars(diagram.paths, { width: 532, height: height - 36, max: 72 });
    return `${open("branch", `style="--row:${height}px"`)}<div class="source" ${source}>${renderItem(diagram.source)}</div><div class="branch-lines">${diagram.paths.map(() => '<i class="flow-line"></i>').join("")}</div><div class="paths" ${paths}>${diagram.paths.map((path) => renderItem(path)).join("")}</div></div>`;
  }
  if (diagram.kind === "layers") {
    const count = diagram.layers.length;
    const height = rowHeight(count, 24, 190);
    const top = (DIAGRAM_HEIGHT - (height * count + 24 * (count - 1))) / 2 + (height + 24) * diagram.focusIndex - 11;
    const vars = sizeVars(diagram.layers, { width: 860, height: height - 32, max: 84 }, `--row:${height}px;`);
    return `${open("layers", `data-layout-allow-overflow="true" ${vars}`)}${diagram.layers.map((layer, index) => renderItem(layer, `layer ${index === diagram.focusIndex ? "focus" : ""}`)).join("")}<div class="zoom-frame" style="top:${Math.round(top)}px;height:${height + 22}px"></div></div>`;
  }
  if (diagram.kind === "gates") {
    const count = diagram.gates.length;
    const height = diagram.blocked ? 360 : 430;
    const vars = sizeVars(diagram.gates, { width: Math.floor((DIAGRAM_WIDTH - 16 * (count - 1)) / count) - 40, height: height - 110, max: 60 }, `--row:${height}px;`);
    const tokenSize = fitText(diagram.token, { width: 210, lines: 2, max: 44, min: 22 });
    const resultSize = fitText(diagram.result, { width: 230, lines: 2, max: 46, min: 20 });
    const blockedSize = diagram.blocked ? fitText(`× ${diagram.blocked}`, { width: DIAGRAM_WIDTH - 40, lines: 1, max: 42, min: 26 }) : 0;
    return `${open("gates", vars)}<div class="gate-list">${diagram.gates.map((gate, index) => `<div class="gate"><b>0${index + 1}</b>${renderItem(gate)}</div>`).join("")}</div><div class="gate-lane"><div class="gate-line flow-line"></div><div class="token" data-layout-allow-overlap="true" style="font-size:${tokenSize}px">${escapeHtml(diagram.token)}</div><div class="result focus"><span>✓</span><small style="font-size:${resultSize}px">${escapeHtml(diagram.result)}</small></div></div>${diagram.blocked ? `<div class="blocked" style="font-size:${blockedSize}px">× ${escapeHtml(diagram.blocked)}</div>` : ""}</div>`;
  }
  const valueSize = fitText(diagram.value, { width: 760, lines: 1, max: 230, min: 80 });
  const labelSize = fitText(diagram.label, { width: 700, lines: 2, max: 54, min: 34 });
  const compareSize = diagram.comparison ? fitText(diagram.comparison, { width: 900, lines: 1, max: 44, min: 28 }) : 0;
  return `${open(`metric${diagram.comparison ? " compared" : ""}`)}<div class="metric-ring flow-line"></div><div class="motion-item metric-core focus"><strong style="font-size:${valueSize}px">${escapeHtml(diagram.value)}</strong><span style="font-size:${labelSize}px">${escapeHtml(diagram.label)}</span></div>${diagram.comparison ? `<div class="metric-compare" style="font-size:${compareSize}px">${escapeHtml(diagram.comparison)}</div>` : ""}</div>`;
}

function renderTopology(diagram: Extract<MotionDiagram, { kind: "topology" }>, open: (name: string, attributes?: string) => string): string {
  const { nodes, edges } = diagram;
  const node = (value: DiagramItem, index: number) => `<div class="node"><b>0${index + 1}</b>${renderItem(value)}</div>`;
  const chain = nodes.length <= 4 && edges.length === nodes.length - 1 && edges.every((edge, index) => edge.from === index && edge.to === index + 1);
  if (chain) {
    const height = rowHeight(nodes.length, 64, 200);
    const link = (index: number) => `<div class="link edge-${edges[index].state ?? "active"}"><i class="drop-line"></i>${edges[index].label ? `<small>${escapeHtml(edges[index].label ?? "")}</small>` : ""}</div>`;
    return `${open("topology chain", sizeVars(nodes, { width: 880, height: height - 32, max: 76 }, `--row:${height}px;`))}${nodes.map((value, index) => node(value, index) + (index < edges.length ? link(index) : "")).join("")}</div>`;
  }
  const columns = nodes.length === 4 || nodes.length === 2 ? 2 : 3;
  const rows = Math.ceil(nodes.length / columns);
  const edgeRows = Math.ceil(edges.length / 2);
  const height = Math.min(230, Math.floor((DIAGRAM_HEIGHT - 28 - edgeRows * 74 - 16 * (rows - 1)) / rows));
  const box = { width: Math.floor((DIAGRAM_WIDTH - 16 * (columns - 1)) / columns) - 84, height: height - 32, max: 60 };
  const edgeSize = Math.min(...edges.map((edge) => fitText(edge.label ?? "", { width: 230, lines: 2, max: 30, min: 18 })));
  return `${open("topology", sizeVars(nodes, box, `--row:${height}px;--columns:${columns};--edge:${edgeSize}px;`))}<div class="nodes">${nodes.map(node).join("")}</div><div class="edges">${edges.map((edge) => `<div class="edge edge-${edge.state ?? "active"}"><span>${edge.from + 1}</span><i class="flow-line"></i><span>${edge.to + 1}</span>${edge.label ? `<small>${escapeHtml(edge.label)}</small>` : ""}</div>`).join("")}</div></div>`;
}

function group(value: { label: string; items: string[] }, extra: string): string { return `<div class="motion-item migration-group ${extra}"><span>${escapeHtml(value.label)}</span>${value.items.map((entry) => `<strong>${escapeHtml(entry)}</strong>`).join("")}</div>`; }

function richTimeline(index: number, start: number, beat1: number, beat2: number, peak: number, kind: MotionDiagram["kind"], visual: string): string {
  let value = `tl.fromTo("#motion-${index} .motion-item",{opacity:0,y:28,scale:.94},{opacity:1,y:0,scale:1,duration:.42,stagger:.13,ease:"back.out(1.55)"},${(start + .72).toFixed(3)});`;
  if (visual.includes("flow-line")) {
    value += `tl.fromTo("#motion-${index} .flow-line",{opacity:0,scaleX:0},{opacity:1,scaleX:1,duration:.6,stagger:.12,ease:"expo.out"},${beat1.toFixed(3)});`;
  }
  if (visual.includes("drop-line")) {
    value += `tl.fromTo("#motion-${index} .drop-line",{opacity:0,scaleY:0},{opacity:1,scaleY:1,duration:.6,stagger:.12,ease:"expo.out"},${beat1.toFixed(3)});`;
  }
  if (kind === "migration") value += `tl.fromTo("#motion-${index} .arrow",{opacity:0,x:-24},{opacity:1,x:0,duration:.4},${beat1.toFixed(3)});tl.to("#motion-${index} .before",{opacity:.3,x:-18,duration:.5},${beat2.toFixed(3)});`;
  if (kind === "gates") value += `tl.fromTo("#motion-${index} .token",{opacity:0,x:0},{opacity:1,x:420,duration:${Math.max(1, peak - beat2).toFixed(3)},ease:"power1.inOut"},${beat2.toFixed(3)});`;
  if (kind === "layers") value += `tl.to("#motion-${index}",{scale:1.05,duration:.8,ease:"power2.inOut"},${beat1.toFixed(3)});tl.fromTo("#motion-${index} .zoom-frame",{opacity:0,scale:.75},{opacity:1,scale:1,duration:.55},${beat2.toFixed(3)});tl.to("#motion-${index}",{scale:1,duration:.65},${peak.toFixed(3)});`;
  else value += `tl.to("#motion-${index}",{scale:1.06,duration:.65,ease:"power2.inOut"},${peak.toFixed(3)});`;
  if (["migration", "cycle", "loop", "layers", "gates", "metric"].includes(kind)) {
    value += `tl.to("#motion-${index} .focus",{boxShadow:"0 0 65px rgba(56,232,255,.32)",scale:${kind === "layers" ? 1 : 1.08},duration:.55,yoyo:true,repeat:1},${peak.toFixed(3)});`;
  }
  return value;
}
function renderLegacy(visual: VisualSpec): string {
  if (visual.kind === "title") {
    const size = Math.min(...visual.keywords.map((entry) => fitText(entry, { width: 860, lines: 1, max: 76, min: 36 })));
    return `<div class="legacy" style="--label:${size}px">${visual.keywords.map((entry) => `<div class="legacy-item pill">${escapeHtml(entry)}</div>`).join("")}</div>`;
  }
  if (visual.kind === "keypoints" || visual.kind === "steps" || visual.kind === "summary") {
    const height = rowHeight(visual.items.length, 20, 180);
    const vars = sizeVars(visual.items.map((entry) => ({ label: entry })), { width: 860, height: height - 40, max: 60 }, `--row:${height}px;`);
    return `<div class="legacy list" ${vars}>${visual.items.map((entry, index) => `<div class="legacy-item"><b>0${index + 1}</b><span>${escapeHtml(entry)}</span></div>`).join("")}</div>`;
  }
  if (visual.kind === "compare") {
    const sides = [visual.left, visual.right];
    const rows = Math.max(...sides.map((side) => side.items.length));
    const heading = Math.min(...sides.map((side) => fitText(side.label, { width: 430, lines: 2, max: 52, min: 30 })));
    const vars = sizeVars(sides.flatMap((side) => side.items.map((entry) => ({ label: entry }))), { width: 430, height: Math.floor(440 / rows), max: 50 }, `--heading:${heading}px;`);
    return `<div class="legacy compare" ${vars}>${sides.map((side) => `<div class="legacy-item"><b>${escapeHtml(side.label)}</b>${side.items.map((entry) => `<span>${escapeHtml(entry)}</span>`).join("")}</div>`).join("")}</div>`;
  }
  if (visual.kind === "number") {
    const valueSize = fitText(visual.value, { width: 900, lines: 1, max: 240, min: 80 });
    const labelSize = fitText(visual.label, { width: 880, lines: 2, max: 56, min: 34 });
    return `<div class="legacy"><div class="legacy-item number"><b style="font-size:${valueSize}px">${escapeHtml(visual.value)}</b><span style="font-size:${labelSize}px">${escapeHtml(visual.label)}</span></div></div>`;
  }
  const { label: quoteSize } = fitItems([{ label: visual.text }], { width: 860, height: 440, max: 76 });
  return `<div class="legacy"><div class="legacy-item quote" style="font-size:${quoteSize}px">“${escapeHtml(visual.text)}”</div></div>`;
}

function shortTitle(title: string): string { return [...title].length > 48 ? `${[...title].slice(0, 47).join("")}…` : title; }
function renderCaption(cue: CaptionCue, total: number, displayText: string): string { const start = Math.max(0, Math.min(total, cue.startMs / 1000)); const end = Math.max(start + .001, Math.min(total, cue.endMs / 1000)); const size = Math.max(fitText(cue.text, { width: 1580, lines: 1, max: 50, min: 40 }), fitText(cue.text, { width: 1580, lines: 2, max: 40, min: 34 })); return `<div id="${escapeHtml(cue.id)}" class="caption-cue clip" style="font-size:${size}px" data-layout-allow-overlap="true" data-start="${start.toFixed(3)}" data-duration="${(end - start).toFixed(3)}" data-track-index="60"><span id="${escapeHtml(cue.id)}-inner" class="caption-inner">${emphasizeCaption(cue.text, displayText)}</span></div>`; }
function captionTimeline(cue: CaptionCue, total: number): string { const start = Math.max(0, Math.min(total, cue.startMs / 1000)); const end = Math.max(start + .001, Math.min(total, cue.endMs / 1000)); return `tl.fromTo("#${cue.id}-inner",{opacity:0},{opacity:1,duration:.16},${start.toFixed(3)});tl.to("#${cue.id}-inner",{opacity:0,duration:.14},${Math.max(start, end - .14).toFixed(3)});tl.set("#${cue.id}-inner",{opacity:0},${end.toFixed(3)});`; }
function unique(values: number[]): number[] { return [...new Set(values.map((value) => Math.round(value * 1000) / 1000))].sort((a, b) => a - b); }
function label(kind: MotionDiagram["kind"]): string { return ({ legacy: "KEY POINT", topology: "TOPOLOGY", migration: "BEFORE / AFTER", cycle: "LIFECYCLE", branch: "BRANCHING", loop: "REQUEST LOOP", layers: "LAYERS", gates: "VALIDATION GATES", timeline: "TIMELINE", metric: "KEY METRIC", "cause-effect": "CAUSE / EFFECT" } as const)[kind]; }

function css(): string { return `@font-face{font-family:NotoJP;src:url("./assets/NotoSansJP.ttf") format("truetype");font-weight:100 900}*{box-sizing:border-box}html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:#030711;color:#eef6ff}body{font-family:NotoJP,sans-serif}#root{position:relative;width:1920px;height:1080px;overflow:hidden;background:radial-gradient(circle at 18% 18%,rgba(59,108,255,.18),transparent 34%),radial-gradient(circle at 84% 76%,rgba(255,79,190,.1),transparent 34%),#040916}.grid{position:absolute;inset:-160px;background-image:linear-gradient(rgba(75,133,210,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(75,133,210,.07) 1px,transparent 1px);background-size:64px 64px}.topbar{position:absolute;z-index:90;left:72px;right:72px;top:34px;display:flex;gap:14px;align-items:center;color:#8ea5c4;font-size:25px;letter-spacing:.08em}.topbar i{width:18px;height:18px;border-radius:6px;border:2px solid #38e8ff;box-shadow:0 0 18px #38e8ff}.scene{position:absolute;inset:0}.scene-content{position:absolute;inset:0;padding:92px 72px 198px;display:grid;grid-template-columns:600px 1fr;gap:56px;align-items:center;opacity:0}.kicker{display:flex;align-items:center;gap:14px;color:#38e8ff;font-size:27px;letter-spacing:.1em;font-weight:750}.kicker:before{content:"";width:42px;height:3px;background:linear-gradient(90deg,#38e8ff,#ff4fbe)}.headline{line-height:1.16;font-weight:880;letter-spacing:-.045em;margin-top:24px;text-wrap:balance;word-break:auto-phrase;overflow-wrap:anywhere}.supporting{margin-top:28px;color:#bccce0;line-height:1.5;word-break:auto-phrase;overflow-wrap:anywhere}.visual-stage{height:790px;position:relative;border:1px solid rgba(126,180,241,.2);border-radius:38px;background:linear-gradient(145deg,rgba(11,27,57,.88),rgba(5,13,30,.68));box-shadow:0 38px 80px rgba(0,0,0,.28);overflow:hidden}.led{position:absolute;right:28px;top:27px;width:9px;height:9px;border-radius:50%;background:#a9ff68;box-shadow:0 0 14px #a9ff68}.diagram,.legacy{position:absolute;left:55px;top:56px;width:1008px;height:680px}.motion-item,.legacy-item{border:1px solid rgba(133,190,250,.28);border-radius:20px;background:rgba(7,21,45,.94);padding:14px 24px;box-shadow:0 16px 34px rgba(0,0,0,.24);word-break:auto-phrase;overflow-wrap:anywhere}.motion-item{display:flex;flex-direction:column;justify-content:center}.motion-item strong{display:block;font-size:var(--label);line-height:1.25}.motion-item small{display:block;color:#b3c4d8;font-size:var(--detail);line-height:1.4;margin-top:6px}.tone-accent{border-color:#38e8ff}.tone-positive{border-color:#a9ff68}.tone-warning{border-color:#ffb24a}.tone-danger{border-color:#ff567d}.node,.orbit-item,.gate{position:relative}.node>b,.orbit-item>b,.gate>b{position:absolute;right:16px;top:10px;color:#8ba3c3;font-size:24px;line-height:1.2;z-index:2}.topology{display:flex;flex-direction:column;justify-content:center;gap:28px}.nodes{display:grid;grid-template-columns:repeat(var(--columns),1fr);gap:16px}.node .motion-item{height:var(--row);padding-right:60px}.edges{display:grid;grid-template-columns:1fr 1fr;gap:10px 16px}.edge{height:64px;display:grid;grid-template-columns:24px 1fr 24px auto;gap:10px;align-items:center;padding:0 16px;border-radius:15px;background:#09172f;color:#b3c4d8;font-size:28px}.edge small{max-width:240px;font-size:var(--edge);line-height:1.2}.chain{gap:0}.link{height:64px;display:flex;align-items:center;justify-content:center;gap:20px}.link small{color:#b3c4d8;font-size:30px}.link i{position:relative;width:6px;height:52px;background:#38e8ff;transform-origin:top}.link i:after{content:"";position:absolute;left:-11px;bottom:-4px;border:14px solid transparent;border-top-color:#38e8ff;border-bottom-width:0}.edge i,.timeline-line,.gate-line,.branch-lines i{height:5px;border-radius:3px;background:linear-gradient(90deg,#38e8ff,#9c63ff);transform-origin:left}.edge-removed i{background:#ff567d}.migration{display:grid;grid-template-columns:1fr 72px 1fr;gap:12px;align-items:center}.migration-group{min-height:560px;gap:16px}.migration-group>span{color:#b3c4d8;font-size:var(--heading);line-height:1.25}.migration-group>strong{padding:14px 18px;background:rgba(255,255,255,.05);border-radius:15px}.before{border-color:#ff567d}.after{border-color:#38e8ff}.arrow{font-size:68px;color:#38e8ff;text-align:center}.orbit{padding:66px 0 14px;display:flex;flex-direction:column;align-items:center;justify-content:space-between}.orbit-ring{position:absolute;left:74px;top:34px;width:860px;height:612px;border:5px dashed rgba(56,232,255,.5);border-radius:50%;transform-origin:center}.orbit-row{width:100%;display:flex;justify-content:space-evenly;z-index:1}.orbit-item{width:var(--card)}.orbit-item .motion-item{height:182px;padding-right:48px}.orbit-center{min-width:300px;max-width:500px;min-height:124px;padding:12px 40px;border-radius:70px;border:3px solid #38e8ff;background:#0b2a4a;display:grid;place-items:center;text-align:center;line-height:1.2;color:#eef6ff;font-weight:900;z-index:2}.orbit .token{position:absolute;left:484px;top:16px;width:40px;height:40px;border-radius:12px;background:#ff4fbe}.timeline{display:flex;align-items:center;gap:16px}.timeline-line{position:absolute;left:20px;right:20px;top:177px}.timeline-item{flex:1;z-index:2}.timeline-item>b{display:grid;place-items:center;width:68px;height:68px;border-radius:50%;border:3px solid #38e8ff;background:#0b2a4a;color:#eef6ff;font-size:28px;margin:0 auto 22px}.timeline-item .motion-item{height:290px;padding:14px 20px;text-align:center}.timeline.upright{flex-direction:column;justify-content:center}.upright .timeline-line{left:32px;right:auto;top:20px;width:5px;height:640px;background:linear-gradient(#38e8ff,#9c63ff);transform-origin:top}.upright .timeline-item{flex:none;width:100%;display:grid;grid-template-columns:68px 1fr;gap:22px;align-items:center}.upright .timeline-item>b{margin:0}.upright .timeline-item .motion-item{height:var(--row);text-align:left;padding:10px 24px}.branch{display:grid;grid-template-columns:330px 86px 1fr;align-items:center}.source .motion-item{min-height:300px;border-color:#38e8ff}.branch-lines,.paths{display:grid;grid-auto-rows:var(--row);gap:20px;align-items:center}.branch-lines{padding:0 8px}.paths .motion-item{height:100%}.layers{display:flex;flex-direction:column;justify-content:center;gap:24px;padding:0 44px}.layer{height:var(--row)}.focus{border-color:#38e8ff!important}.zoom-frame{position:absolute;left:32px;right:32px;border:4px solid #38e8ff;border-radius:28px}.gates{display:flex;flex-direction:column;justify-content:center;gap:28px}.gate-list{display:flex;gap:16px}.gate{flex:1}.gate .motion-item{height:var(--row);padding:52px 18px 16px;text-align:center}.gate-lane{position:relative;height:150px}.gate-line{position:absolute;left:0;right:300px;top:73px}.gates .token{position:absolute;left:0;top:23px;width:250px;height:104px;padding:6px 16px;line-height:1.2;text-align:center;border-radius:20px;border:3px solid #38e8ff;background:#0b2a4a;color:#eef6ff;display:grid;place-items:center;font-weight:900;z-index:4}.result{position:absolute;right:0;top:0;width:310px;height:150px;padding:0 20px;border-radius:75px;background:#07152d;border:3px solid #a9ff68;color:#a9ff68;display:flex;align-items:center;justify-content:center;gap:10px;font-weight:800}.result span{font-size:44px}.result small{line-height:1.2;word-break:auto-phrase}.blocked{color:#ff8da8;font-weight:750;text-align:center;line-height:1.3}.metric{display:grid;place-items:center}.metric.compared{padding-bottom:84px}.metric-ring{position:absolute;left:174px;top:10px;width:660px;height:660px;border:5px dashed rgba(56,232,255,.45);border-radius:50%;transform-origin:center}.compared .metric-ring{left:209px;top:3px;width:590px;height:590px}.metric-core{min-width:540px;max-width:900px;min-height:380px;padding:20px 96px;border-radius:190px;align-items:center;text-align:center}.metric-core strong{color:#38e8ff;line-height:1.1;white-space:nowrap}.metric-core span{line-height:1.3;margin-top:8px}.metric-compare{position:absolute;left:0;right:0;bottom:0;text-align:center;color:#ff9ed8;font-weight:750;line-height:1.4}.legacy{display:flex;flex-wrap:wrap;gap:24px;align-content:center;justify-content:center}.legacy.list{display:grid;grid-template-columns:1fr;grid-auto-rows:var(--row);gap:20px}.legacy.list .legacy-item{display:flex;align-items:center;gap:24px;font-size:var(--label);line-height:1.25;font-weight:750}.legacy.list b{flex:none;color:#38e8ff;font-size:36px}.legacy.compare{display:grid;grid-template-columns:1fr 1fr}.legacy.compare .legacy-item{min-height:540px;display:flex;flex-direction:column;justify-content:center;gap:22px;font-size:var(--label);line-height:1.25}.legacy.compare b{font-size:var(--heading);color:#38e8ff}.pill{padding:24px 48px;border-radius:999px;font-size:var(--label);line-height:1.25;font-weight:800}.number{width:100%;padding:50px 40px;text-align:center}.number b{display:block;line-height:1.1;color:#38e8ff}.quote{padding:44px 54px;line-height:1.4;font-weight:750}.caption-cue{position:absolute;left:120px;right:120px;bottom:36px;min-height:94px;font-weight:720;line-height:1.35;text-align:center;display:grid;place-items:center;z-index:70}.caption-inner{display:block;max-width:100%;padding:16px 44px;border-radius:26px;background:rgba(3,9,21,.94);border:1px solid rgba(119,183,248,.34);text-wrap:balance;word-break:auto-phrase}.caption-inner em{font-style:normal;color:#38e8ff}.progress{position:absolute;z-index:100;left:0;right:0;bottom:0;height:8px;background:rgba(255,255,255,.06)}.progress-fill{width:100%;height:100%;transform-origin:left;background:linear-gradient(90deg,#38e8ff,#3b6cff,#ff4fbe)}`; }
