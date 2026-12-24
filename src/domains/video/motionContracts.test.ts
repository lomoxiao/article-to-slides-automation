import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { renderScene } from "./infographic.js";
import { infographicCss, PALETTE } from "./infographicStyle.js";
import { motionOutputSchema, omitNulls } from "./motionPlan.js";
import { motionPlanSchema, type MotionDiagram } from "./motionTypes.js";
import { estimateLines } from "./textFit.js";
import { outputSchema } from "./videoPlan.js";
import { isHyperframesProjectValidationOutput } from "./hyperframesCli.js";
import { parseVideoSlackArgs } from "../../utils/parseVideoSlackArgs.js";

test("motion output schema types every single-value enum", () => {
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.enum) && record.enum.length === 1) assert.equal(typeof record.type, "string");
    Object.values(record).forEach(visit);
  };
  visit(motionOutputSchema);
});

test("video input accepts optional motion mode and rejects unknown values", () => {
  assert.deepEqual(parseVideoSlackArgs("[video-generate] --url https://example.com --motion rich"), { ok: true, url: "https://example.com", audience: undefined, focus: undefined, motionMode: "rich" });
  assert.equal(parseVideoSlackArgs("[video-generate] --url https://example.com --motion intense").ok, false);
});

test("only project validation findings are eligible for rich-to-basic fallback", () => {
  assert.equal(isHyperframesProjectValidationOutput("lint", JSON.stringify({ ok: false, findings: [{ code: "unsafe" }] })), true);
  assert.equal(isHyperframesProjectValidationOutput("check", JSON.stringify({ ok: false, layout: { ok: false } }) + "\n[browser] closed"), true);
  assert.equal(isHyperframesProjectValidationOutput("check", "Browser failed to launch"), false);
  assert.equal(isHyperframesProjectValidationOutput("check", JSON.stringify({ ok: false, doctor: { ok: false } })), false);
});

test("composition contains deterministic transform-only GSAP motion", async () => {
  const source = (await Promise.all(["./composition.ts", "./infographic.ts"].map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.doesNotMatch(source, /random\s*\(|random\(/i);
  assert.doesNotMatch(source, /tl\.(?:to|fromTo)\([^\n]*\b(?:top|left|height|width):/);
  assert.match(source, /captionTimeline/);
  assert.match(source, /inspectionTimes/);
});

test("structured output schemas list every property as required", () => {
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (record.type === "object") {
      assert.deepEqual([...record.required as string[]].sort(), Object.keys(record.properties as object).sort());
      assert.equal(record.additionalProperties, false);
    }
    Object.values(record).forEach(visit);
  };
  visit(motionOutputSchema);
  visit(outputSchema);
});

test("null optional fields are dropped before strict parsing", () => {
  const item = (label: string) => ({ label, detail: null, tone: null });
  const scenes = Array.from({ length: 6 }, (_, sceneIndex) => ({
    sceneIndex, diagram: { kind: "topology", nodes: [item("入力"), item("出力")], edges: [{ from: 0, to: 1, label: null, state: null }] }
  }));
  const parsed = motionPlanSchema.parse(omitNulls({ schemaVersion: 1, theme: "dark-cyan-v1", scenes }));
  assert.deepEqual(parsed.scenes[0].diagram.kind === "topology" && parsed.scenes[0].diagram.edges[0], { from: 0, to: 1, state: "active" });
});

test("composition shows no internal mode or theme labels", async () => {
  const source = (await Promise.all(["./composition.ts", "./infographic.ts"].map((file) => readFile(new URL(file, import.meta.url), "utf8")))).join("\n");
  assert.doesNotMatch(source, /BASIC FALLBACK|RICH MOTION|DARK-CYAN|MOTION EXPLAINER/);
});

test("sliding scenes stay out of the strict escaped-container check", () => {
  assert.match(infographicCss(), /\.scene-content\{position:relative;/);
});

test("text stays readable while the heading band passes over it", () => {
  // HyperFrames の色の検査は 1 本につき 5 時刻しか見ないので、帯が重なる一瞬はここで守る。
  const luminance = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const band = /\.sweep\{[^}]*background:(#[0-9a-f]{6})/.exec(infographicCss())?.[1] ?? "";
  const [light, dark] = [luminance(band), luminance(PALETTE.ink)].sort((a, b) => b - a);
  assert.ok((light + 0.05) / (dark + 0.05) >= 3);
});

test("wrapped labels fit their boxes at every length", () => {
  const phrase = "普及後は規模が変わりうるので導入の時期を見ながら進める";
  const scene = {
    narration: "", captionPhrases: [], screenText: "導入の時間差", supportingText: "筆者は売上も変わると予測する。",
    visual: { kind: "title" as const, keywords: ["導入", "売上"] }, evidence: "x"
  };
  const lastLabel = (diagram: MotionDiagram) => {
    const { html } = renderScene({ scene, diagram, index: 0, count: 6, start: 0, duration: 8 });
    const shape = [...html.matchAll(/width:(\d+)px;height:(\d+)px;padding:0 (\d+)px;"><div class="content"><strong style="font-size:(\d+)px">([^<]*)</g)].at(-1);
    assert.ok(shape);
    const [width, height, padding, size] = shape.slice(1, 5).map(Number);
    return { text: shape[5], height, size, lines: estimateLines(shape[5], size, width - padding * 2) };
  };
  for (let length = 1; length <= 24; length += 1) {
    const label = phrase.slice(0, length);
    const nodes = ["研究所", "業界", "企業", "世界"].map((name) => ({ label: name, tone: "neutral" as const }));
    for (const diagram of [
      { kind: "metric", value: "3-5", label: "年後の売上", comparison: label },
      { kind: "topology", nodes, edges: [0, 1, 2, 0].map((from, index) => ({ from, to: index === 3 ? 2 : 3, label, state: "active" as const })) }
    ] satisfies MotionDiagram[]) {
      const { text, height, size, lines } = lastLabel(diagram);
      assert.ok(text.includes(label));
      assert.ok(lines * size * 1.25 <= height, `${diagram.kind} ${length}: ${lines} x ${size}px > ${height}px`);
    }
  }
});
