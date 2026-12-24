import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { infographicCss } from "./infographicStyle.js";
import { motionOutputSchema, omitNulls } from "./motionPlan.js";
import { motionPlanSchema } from "./motionTypes.js";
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
