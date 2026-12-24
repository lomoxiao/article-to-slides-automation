import { escapeHtml } from "./html.js";
import { PALETTE, type Tone } from "./infographicStyle.js";
import { chartValue, type MotionDiagram } from "./motionTypes.js";
import { fitItems, fitText, type FitItem } from "./textFit.js";
import type { ScenePart, VideoScene, VideoStructure, VisualSpec } from "./types.js";

const LEFT = 90;
const WIDTH = 1740;
const TOP = 195;
const HEIGHT = 720;
const TRANSITION_SECONDS = 0.7;
// これより小さくなる長い文は、円や列ではなく横長の四角に置く。
const SHORT_LABEL_SIZE = 54;

const PART_LABELS: Record<VideoStructure, Record<"first" | "second" | "third", string>> = {
  news: { first: "何が起きた", second: "なぜ", third: "影響" },
  explain: { first: "問い", second: "仕組み", third: "例" },
  compare: { first: "くらべるもの", second: "違い", third: "選び方" },
  story: { first: "課題", second: "試したこと", third: "分かったこと" }
};

type Box = { x: number; y: number; w: number; h: number };
type Reveal = "pop" | "right" | "up" | "down" | "drop" | "fade";
type Sizes = ReturnType<typeof fitItems>;
type HeadingReveal = "rise" | "chars" | "band";

const HIDDEN: Record<"right" | "up" | "down", string> = {
  right: "inset(0% 100% 0% 0%)", up: "inset(100% 0% 0% 0%)", down: "inset(0% 0% 100% 0%)"
};
const SHOWN = "inset(0% 0% 0% 0%)";
const LIGHT: Tone[] = ["te", "pi"];

/** 1 場面の HTML と GSAP の動きを、要素を置くたびにそろえて積む。 */
class Canvas {
  html = "";
  timeline = "";
  settled: number;
  private count = 0;

  constructor(readonly index: number, readonly start: number, readonly duration: number) {
    this.settled = start;
  }

  /** count 個を順に出すときの、index 番目の時刻(場面の頭からの秒)。 */
  beat(index: number, count: number, first = 0.5): number {
    const span = Math.min(this.duration * 0.5 - first, (count - 1) * 0.9);
    return first + (count > 1 ? Math.max(0, span) * index / (count - 1) : 0);
  }

  shape(box: Box, tone: Tone | "", content: string, at: number, reveal: Reveal = "right", options: { className?: string; style?: string } = {}): void {
    const id = this.nextId();
    this.html += `<div id="${id}" class="shape ${tone} ${options.className ?? ""}" style="left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;${options.style ?? ""}">${content ? `<div class="content">${content}</div>` : ""}</div>`;
    this.reveal(`#${id}`, reveal, at, 0.8);
    // 地の色が薄いうちに文字を出すと、その一瞬が色の検査で不合格になる。
    if (content && (reveal !== "fade" || tone)) this.tween(`#${id} .content`, "{opacity:0}", "{opacity:1", at + (reveal === "fade" ? 0.5 : 0.4), 0.4, "none");
  }

  disc(cx: number, cy: number, radius: number, tone: Tone, content: string, at: number): void {
    this.shape({ x: cx - radius, y: cy - radius, w: radius * 2, h: radius * 2 }, tone, content, at, "pop", { className: "disc center" });
  }

  line(path: string, color: string, width: number, at: number, duration = 0.6): void {
    const id = this.nextId();
    this.html += `<svg viewBox="0 0 1920 1080" fill="none"><path id="${id}" d="${path}" pathLength="1" stroke="${color}" stroke-width="${width}" stroke-dasharray="1" stroke-dashoffset="1"/></svg>`;
    this.tween(`#${id}`, "{strokeDashoffset:1}", "{strokeDashoffset:0", at, duration, "power2.out");
  }

  text(box: Box, value: string, size: number, at: number, options: { reveal?: HeadingReveal; align?: "left" | "center"; color?: string } = {}): void {
    const id = this.nextId();
    const style = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${Math.ceil(size * 1.25)}px;font-size:${size}px;text-align:${options.align ?? "left"};${options.color ? `color:${options.color};` : ""}`;
    const reveal = options.reveal ?? "rise";
    if (reveal === "chars") {
      this.html += `<div id="${id}" class="mask" data-layout-allow-overflow="true" style="${style}"><span>${[...value].map((char) => `<i class="char" style="font-style:normal">${escapeHtml(char)}</i>`).join("")}</span></div>`;
      const step = Math.min(0.05, 0.9 / [...value].length);
      this.tween(`#${id} .char`, "{opacity:0,yPercent:60}", `{opacity:1,yPercent:0,stagger:${step.toFixed(3)}`, at, 0.35, "power3.out", step * [...value].length);
    } else if (reveal === "band") {
      this.html += `<div id="${id}" class="mask" data-layout-allow-overflow="true" style="${style}"><span><b class="content">${escapeHtml(value)}</b><i class="sweep"></i></span></div>`;
      this.tween(`#${id} .content`, "{opacity:0}", "{opacity:1", at + 0.38, 0.01, "none");
      this.tween(`#${id} .sweep`, `{clipPath:"${HIDDEN.right}"}`, `{clipPath:"${SHOWN}"`, at, 0.38, "power2.inOut");
      this.timeline += `tl.to("#${id} .sweep",{clipPath:"inset(0% 0% 0% 100%)",duration:.38,ease:"power2.inOut"},${this.time(at + 0.39)});`;
    } else {
      this.html += `<div id="${id}" class="mask" data-layout-allow-overflow="true" style="${style}"><span>${escapeHtml(value)}</span></div>`;
      this.tween(`#${id}>span`, "{yPercent:105}", "{yPercent:0", at, 0.7, "power3.out");
    }
  }

  private reveal(selector: string, reveal: Reveal, at: number, duration: number): void {
    if (reveal === "pop") this.tween(selector, "{scale:0}", "{scale:1", at, duration, "power3.out");
    else if (reveal === "fade") this.tween(selector, "{opacity:0}", "{opacity:1", at, 0.5, "none");
    else if (reveal === "drop") this.tween(selector, "{opacity:0,y:-260}", "{opacity:1,y:0", at, duration, "power3.out");
    else this.tween(selector, `{clipPath:"${HIDDEN[reveal]}"}`, `{clipPath:"${SHOWN}"`, at, duration, "power3.out");
  }

  tween(selector: string, from: string, to: string, at: number, duration: number, ease: string, extra = 0): void {
    this.timeline += `tl.fromTo("${selector}",${from},${to},duration:${duration},ease:"${ease}"},${this.time(at)});`;
    this.settled = Math.max(this.settled, this.start + at + duration + extra);
  }

  private time(at: number): string { return (this.start + at).toFixed(3); }
  nextId(): string { this.count += 1; return `s${this.index}-${this.count}`; }
}

const block = (item: FitItem, sizes: Sizes) => `<strong style="font-size:${sizes.label}px">${escapeHtml(item.label)}</strong>${item.detail ? `<small style="font-size:${sizes.detail}px">${escapeHtml(item.detail)}</small>` : ""}`;
const only = (label: string, size: number) => block({ label }, { label: size, detail: 0 });
/** 円の中で、文字の塊が縁に触れない四角。 */
const insideDisc = (radius: number) => ({ width: radius * 1.42, height: radius * 1.18 });
const longest = (items: FitItem[]) => Math.max(...items.map((item) => [...item.label].length));

export type SceneInput = {
  scene: VideoScene; diagram: MotionDiagram; index: number; count: number; start: number; duration: number;
  structure?: VideoStructure; previousPart?: ScenePart;
};

export function renderScene(input: SceneInput): { html: string; timeline: string; peak: number } {
  const { diagram, index, count, start, duration } = input;
  const canvas = new Canvas(index, start, duration);
  draw(canvas, input);
  const last = index === count - 1;
  const end = start + duration;
  // 次の場面が上に重なって切り替わるので、その間は前の場面を残す。
  const visible = last ? duration : duration + TRANSITION_SECONDS;
  const enter = index === 0 ? "" : enterTimeline(transitionFor(input), index, start);
  const html = `<section id="scene-${index}" class="scene clip" data-layout-allow-occlusion="true" data-layout-allow-overlap="true" data-start="${start.toFixed(3)}" data-duration="${visible.toFixed(3)}" data-track-index="${index + 1}"><div id="scene-content-${index}" class="scene-content" data-kind="${diagram.kind}">${canvas.html}</div></section>`;
  const peak = Math.min(end - 0.2, Math.max(canvas.settled + 0.1, start + duration * 0.6));
  return { html, timeline: canvas.timeline + enter, peak };
}

type Transition = "slide" | "zoom" | "circle" | "left" | "up";

function transitionFor({ scene, diagram, index, count, previousPart }: SceneInput): Transition {
  if (diagram.kind === "statement") return "zoom";
  const boundary = scene.part ? scene.part !== previousPart : index === count - 1;
  return boundary ? "circle" : (["slide", "left", "up"] as const)[index % 3];
}

function enterTimeline(transition: Transition, index: number, start: number): string {
  const at = start.toFixed(3);
  const enter = (from: string, to: string) => `tl.fromTo("#scene-content-${index}",${from},${to},duration:${TRANSITION_SECONDS},ease:"power3.inOut"},${at});`;
  const leave = (to: string) => `tl.to("#scene-content-${index - 1}",${to},duration:${TRANSITION_SECONDS},ease:"power3.inOut"},${at});`;
  if (transition === "slide") return enter("{x:1920}", "{x:0") + leave("{x:-1920");
  if (transition === "zoom") return enter('{clipPath:"inset(50% 50% 50% 50%)"}', `{clipPath:"${SHOWN}"`) + leave("{scale:1.6");
  if (transition === "circle") return enter('{clipPath:"circle(0% at 50% 45%)"}', '{clipPath:"circle(100% at 50% 45%)"');
  return enter(`{clipPath:"${transition === "left" ? HIDDEN.right : HIDDEN.up}"}`, `{clipPath:"${SHOWN}"`);
}

function draw(canvas: Canvas, input: SceneInput): void {
  const { scene, diagram } = input;
  if (diagram.kind === "opening") return drawOpening(canvas, diagram);
  if (diagram.kind === "statement") return drawStatement(canvas, diagram);
  if (diagram.kind === "closing") return drawClosing(canvas, diagram);
  const { visual } = scene;
  if (diagram.kind === "legacy" && visual.kind === "quote") {
    drawChip(canvas, input);
    return drawQuote(canvas, visual.text, hasChip(input));
  }
  if (diagram.kind === "topology" && isChain(diagram) && diagram.nodes.length <= 3) return drawChain(canvas, input, diagram);
  drawHeading(canvas, input);
  if (diagram.kind === "topology" && isChain(diagram) && !isLabelled(diagram)) return drawRows(canvas, diagram.nodes, { x: LEFT, y: TOP, w: WIDTH, h: HEIGHT }, { focus: diagram.nodes.length - 1 });
  if (diagram.kind === "legacy") return visual.kind === "quote" ? undefined : drawVisual(canvas, visual, scene.supportingText);
  if (diagram.kind === "topology") return drawNetwork(canvas, diagram);
  if (diagram.kind === "migration") return drawComparison(canvas, diagram.before, diagram.after);
  if (diagram.kind === "cycle" || diagram.kind === "loop") return drawCycle(canvas, diagram.steps, diagram.center);
  if (diagram.kind === "timeline") return drawTimeline(canvas, diagram.steps);
  if (diagram.kind === "branch" || diagram.kind === "cause-effect") return drawBranch(canvas, diagram);
  if (diagram.kind === "layers") return drawLayers(canvas, diagram);
  if (diagram.kind === "gates") return drawGates(canvas, diagram);
  if (diagram.kind === "metric") return drawMetric(canvas, diagram.value, diagram.label, scene.supportingText, diagram.comparison);
  if (diagram.kind === "chart") return diagram.style === "bar" ? drawBars(canvas, diagram) : drawLine(canvas, diagram);
  if (diagram.kind === "code") return drawCode(canvas, diagram);
  return drawScreen(canvas, diagram);
}

function chipLabel({ scene, structure }: SceneInput): string | undefined {
  const { part } = scene;
  return structure && part && part !== "opening" && part !== "closing" ? PART_LABELS[structure][part] : undefined;
}

const hasChip = (input: SceneInput) => chipLabel(input) !== undefined;

function drawChip(canvas: Canvas, input: SceneInput): number {
  const label = chipLabel(input);
  if (!label) return 0;
  const width = [...label].length * 50 + 44;
  canvas.shape({ x: LEFT, y: 62, w: width, h: 84 }, "na", only(label, 48), 0.3, "right", { className: "center" });
  return width + 34;
}

function drawHeading(canvas: Canvas, input: SceneInput): void {
  const used = drawChip(canvas, input);
  const box = { x: LEFT + used, y: 0, w: WIDTH - used, h: 0 };
  const size = fitText(input.scene.screenText, { width: box.w, lines: 1, max: 92, min: 34 });
  if (size < 56) {
    const wrapped = fitText(input.scene.screenText, { width: box.w, lines: 2, max: 62, min: 40 });
    canvas.shape({ ...box, y: 18, h: 168 }, "", only(input.scene.screenText, wrapped), 0.35, "right", { className: used ? "" : "center" });
    return;
  }
  const startsPart = input.scene.part !== undefined && input.scene.part !== input.previousPart;
  canvas.text({ ...box, y: Math.round(104 - size * 0.625) }, input.scene.screenText, size, 0.35, { align: used ? "left" : "center", reveal: startsPart ? "band" : "rise" });
}

type Of<K extends MotionDiagram["kind"]> = Extract<MotionDiagram, { kind: K }>;

function drawLead(canvas: Canvas, lead: string): void {
  const size = fitText(lead, { width: WIDTH, lines: 1, max: 104, min: 56 });
  canvas.text({ x: LEFT, y: Math.round(118 - size * 0.625), w: WIDTH, h: 0 }, lead, size, 0.2, { align: "center", reveal: "chars" });
}

function answerContent(label: string, detail: string | undefined, radius: number, max: number): string {
  return block({ label, detail }, fitItems([{ label, detail }], { ...insideDisc(radius), max, min: 40 }));
}

function drawOpening(canvas: Canvas, diagram: Of<"opening">): void {
  drawLead(canvas, diagram.lead);
  const { asides } = diagram;
  const places = asides.length === 2 ? [[270, 420, 175], [640, 700, 215]] : [[420, 570, 250]];
  asides.forEach((aside, index) => {
    const [cx, cy, radius] = places[index];
    canvas.disc(cx, cy, radius, index ? "te" : "pi", block(aside, fitItems([aside], { ...insideDisc(radius), max: 130 })), canvas.beat(index, asides.length + 1, 1));
  });
  const cx = asides.length ? 1370 : 960;
  if (!asides.length) {
    canvas.disc(350, 420, 110, "pi", "", 0.9);
    canvas.disc(1590, 740, 140, "te", "", 1.1);
  }
  canvas.disc(cx, 570, 350, "re", answerContent(diagram.answer, diagram.note, 350, 170), canvas.beat(asides.length, asides.length + 1, 1) + (asides.length ? 0.2 : 0.4));
}

function drawStatement(canvas: Canvas, diagram: Of<"statement">): void {
  const at = Math.min(2.4, canvas.duration * 0.4);
  const keySize = fitText(diagram.key, { width: WIDTH, lines: 1, max: 170, min: 90 });
  if (diagram.parts.length === 1) {
    const size = fitText(diagram.parts[0], { width: 1500, lines: 1, max: 150, min: 80 });
    canvas.shape({ x: LEFT, y: 90, w: WIDTH, h: 330 }, "te", only(diagram.parts[0], size), 0.4, "right", { className: "center" });
    canvas.shape({ x: LEFT, y: 440, w: WIDTH, h: 470 }, "re", only(diagram.key, Math.min(230, fitText(diagram.key, { width: 1560, lines: 1, max: 230, min: 100 }))), at, "up", { className: "center" });
    return;
  }
  const radius = 335;
  const sizes = fitItems(diagram.parts.map((label) => ({ label })), { ...insideDisc(radius), max: 150 });
  diagram.parts.forEach((part, index) => {
    const from = index ? -330 : 330;
    const id = canvas.nextId();
    canvas.html += `<div id="${id}" class="shape disc center ${index ? "na" : "te"}" style="left:${(index ? 1345 : 575) - radius}px;top:50px;width:${radius * 2}px;height:${radius * 2}px"><div class="content">${block({ label: part }, sizes)}</div></div>`;
    canvas.tween(`#${id}`, `{scale:0,x:${from}}`, `{scale:1,x:${from}`, 0.4, 0.6, "power3.out");
    canvas.timeline += `tl.to("#${id}",{x:0,duration:.8,ease:"power3.inOut"},${(canvas.start + 1.1).toFixed(3)});`;
    canvas.tween(`#${id} .content`, "{opacity:0}", "{opacity:1", 1.5, 0.4, "none");
  });
  canvas.text({ x: LEFT, y: Math.round(826 - keySize * 0.625), w: WIDTH, h: 0 }, diagram.key, keySize, at, { align: "center", color: PALETTE.re });
}

function drawClosing(canvas: Canvas, diagram: Of<"closing">): void {
  drawLead(canvas, diagram.lead);
  if (!diagram.first) {
    canvas.disc(330, 700, 130, "pi", "", 0.8);
    canvas.disc(1600, 440, 110, "te", "", 1);
    canvas.disc(960, 570, 350, "re", answerContent(diagram.answer, undefined, 350, 170), 1.3);
    return;
  }
  canvas.disc(380, 570, 245, "te", answerContent(diagram.first, undefined, 245, 110), 1);
  drawArrow(canvas, 670, 925, 570, 1.8);
  canvas.disc(1360, 570, 350, "re", answerContent(diagram.answer, undefined, 350, 170), 2.2);
}

function drawArrow(canvas: Canvas, from: number, to: number, y: number, at: number, color: string = PALETTE.ink): void {
  canvas.line(`M${from} ${y}H${to}`, color, 18, at, 0.4);
  canvas.line(`M${to - 44} ${y - 44}L${to} ${y}L${to - 44} ${y + 44}`, color, 18, at + 0.35, 0.25);
}

function drawRows(canvas: Canvas, items: FitItem[], box: Box, options: { numbered?: boolean; focus?: number } = {}): void {
  const gap = 16;
  const height = Math.min(232, Math.floor((box.h - gap * (items.length - 1)) / items.length));
  const top = box.y + (box.h - height * items.length - gap * (items.length - 1)) / 2;
  const numbered = options.numbered ?? true;
  const badge = numbered ? Math.min(height, 200) : 0;
  const sizes = fitItems(items, { width: box.w - badge - 100, height: height - 14, max: 96 });
  items.forEach((item, index) => {
    const y = Math.round(top + index * (height + gap));
    const at = canvas.beat(index, items.length);
    canvas.shape({ x: box.x, y, w: box.w, h: height }, index === options.focus ? "re" : LIGHT[index % 2], block(item, sizes), at, "right", { style: `padding:0 50px 0 ${badge + 50}px;` });
    if (numbered) canvas.shape({ x: box.x, y, w: badge, h: height }, "na", only(String(index + 1), Math.min(120, Math.round(height * 0.56))), at + 0.1, "pop", { className: "center" });
  });
}

function drawVisual(canvas: Canvas, visual: Exclude<VisualSpec, { kind: "quote" }>, supporting: string): void {
  if (visual.kind === "title") {
    const count = visual.keywords.length;
    const radius = 275;
    const sizes = fitItems(visual.keywords.map((label) => ({ label })), { ...insideDisc(radius), max: 140 });
    visual.keywords.forEach((keyword, index) => {
      const cx = count === 3 ? 380 + index * 580 : 600 + index * 720;
      canvas.disc(cx, 555, radius, index === count - 1 ? "re" : LIGHT[(index + 1) % 2], block({ label: keyword }, sizes), canvas.beat(index, count));
    });
    return;
  }
  if (visual.kind === "compare") return drawComparison(canvas, visual.left, visual.right);
  if (visual.kind === "number") return drawMetric(canvas, visual.value, visual.label, supporting);
  drawRows(canvas, visual.items.map((label) => ({ label })), { x: LEFT, y: TOP, w: WIDTH, h: HEIGHT }, { numbered: visual.kind === "steps" });
}

function drawQuote(canvas: Canvas, text: string, belowChip: boolean): void {
  const y = belowChip ? TOP : 80;
  const box = { x: LEFT, y, w: WIDTH, h: TOP + HEIGHT - y };
  const sizes = fitItems([{ label: text }], { width: box.w - 200, height: box.h - 70, max: 150 });
  canvas.shape(box, "te", block({ label: text }, sizes), 0.4, "right", { style: "padding:0 70px 0 130px;" });
  canvas.shape({ ...box, w: 50 }, "re", "", 0.9, "up");
}

type Edges = Of<"topology">["edges"];

function isChain({ nodes, edges }: Of<"topology">): boolean {
  return edges.length === nodes.length - 1 && edges.every((edge, index) => edge.from === index && edge.to === index + 1);
}

const isLabelled = ({ edges }: Of<"topology">) => edges.some((edge) => edge.label || edge.state === "removed");

function edgeLabel(edge: Edges[number]): string {
  return `${edge.state === "removed" ? "×" : "→"} ${edge.label ?? ""}`.trim();
}

function drawChain(canvas: Canvas, input: SceneInput, diagram: Of<"topology">): void {
  const { nodes, edges } = diagram;
  const labelled = isLabelled(diagram);
  if (nodes.length === 3 && !labelled) {
    const sizes = fitItems(nodes, { width: 370, height: 400, max: 120 });
    if (sizes.label >= SHORT_LABEL_SIZE && canvas.index % 2 === 1) {
      drawHeading(canvas, input);
      nodes.forEach((node, index) => {
        const notch = index ? "18%" : "0";
        canvas.shape({ x: LEFT + index * 550, y: 300, w: 640, h: 500 }, (["pi", "te", "re"] as const)[index], `<div style="clip-path:none">${block(node, sizes)}</div>`, canvas.beat(index, 3), "fade",
          { style: `padding:0 100px 0 ${index ? 150 : 60}px;clip-path:polygon(0 0,82% 0,100% 50%,82% 100%,0 100%,${notch} 50%);` });
      });
      return;
    }
  }
  const { scene } = input;
  drawChip(canvas, input);
  const headline = Math.max(...[1, 2, 3, 4].map((lines) => fitText(scene.screenText, { width: 650, lines, max: [112, 108, 88, 70][lines - 1], min: 48 })));
  const supporting = fitText(scene.supportingText, { width: 650, lines: 4, max: 48, min: 38 });
  canvas.shape({ x: LEFT, y: TOP, w: 670, h: 390 }, "", only(scene.screenText, headline), 0.35, "right", { style: "justify-content:flex-end;" });
  canvas.shape({ x: LEFT, y: TOP + 420, w: 670, h: 300 }, "", `<small style="font-size:${supporting}px;line-height:1.45">${escapeHtml(scene.supportingText)}</small>`, 0.7, "fade", { style: "justify-content:flex-start;" });
  const gap = labelled ? 74 : 40;
  const height = Math.min(260, Math.floor((835 - gap * (nodes.length - 1)) / nodes.length));
  const top = 80 + (835 - height * nodes.length - gap * (nodes.length - 1)) / 2;
  const sizes = fitItems(nodes, { width: 690, height: height - 16, max: 100 });
  nodes.forEach((node, index) => {
    const y = Math.round(top + index * (height + gap));
    const at = canvas.beat(index, nodes.length, 0.7);
    canvas.shape({ x: 930, y, w: 900, h: height }, index === nodes.length - 1 ? "re" : LIGHT[index % 2], block(node, sizes), at, "right", { style: "padding:0 40px 0 140px;" });
    canvas.disc(930, y + height / 2, 90, "na", only(String(index + 1), 96), at - 0.15);
    const edge = edges[index];
    if (labelled && edge) {
      const label = `${edge.state === "removed" ? "×" : "↓"} ${edge.label ?? ""}`.trim();
      canvas.text({ x: 1070, y: y + height + 10, w: 740, h: 0 }, label, fitText(label, { width: 740, lines: 1, max: 42, min: 28 }), at + 0.5);
    }
  });
}

function drawNetwork(canvas: Canvas, { nodes, edges }: Of<"topology">): void {
  const columns = nodes.length === 2 || nodes.length === 4 ? 2 : 3;
  const rows = Math.ceil(nodes.length / columns);
  const labels = edges.map((edge) => `${edge.from + 1} ${edgeLabel(edge).slice(0, 1)} ${edge.to + 1}  ${edge.label ?? ""}`.trim());
  const edgeColumns = Math.min(edges.length, 4);
  const edgeRows = Math.ceil(edges.length / edgeColumns);
  const gap = 16;
  const edgeHeight = 84;
  const height = Math.floor((HEIGHT - 24 - edgeRows * (edgeHeight + gap) - gap * (rows - 1)) / rows);
  const width = Math.floor((WIDTH - gap * (columns - 1)) / columns);
  const sizes = fitItems(nodes, { width: width - 130, height: height - 20, max: 100 });
  nodes.forEach((node, index) => {
    const x = LEFT + (index % columns) * (width + gap);
    const y = TOP + Math.floor(index / columns) * (height + gap);
    canvas.shape({ x, y, w: width, h: height }, LIGHT[(index + Math.floor(index / columns) * (columns - 1)) % 2], block(node, sizes), canvas.beat(index, nodes.length), "right", { style: "padding:0 30px 0 100px;" });
    canvas.shape({ x, y, w: 72, h: 72 }, "na", only(String(index + 1), 46), canvas.beat(index, nodes.length) + 0.15, "pop", { className: "center" });
  });
  const edgeWidth = Math.floor((WIDTH - gap * (edgeColumns - 1)) / edgeColumns);
  const size = Math.min(...labels.map((label) => fitText(label, { width: edgeWidth - 50, height: edgeHeight - 4, lines: 2, max: 40, min: 20 })));
  const top = TOP + rows * (height + gap) + 8;
  edges.forEach((edge, index) => {
    canvas.shape({ x: LEFT + (index % edgeColumns) * (edgeWidth + gap), y: top + Math.floor(index / edgeColumns) * (edgeHeight + gap), w: edgeWidth, h: edgeHeight }, edge.state === "removed" ? "re" : "quiet", only(labels[index], size), canvas.duration * 0.5, "right", { style: "padding:0 24px;" });
  });
}

type Side = { label: string; items: string[] };

function drawComparison(canvas: Canvas, before: Side, after: Side): void {
  const all = [...before.items, ...after.items].map((label) => ({ label }));
  const headSize = Math.min(...[before, after].map((side) => fitText(side.label, { width: 790, lines: 1, max: 92, min: 32 })));
  const second = Math.min(1.7, canvas.duration * 0.25);
  const heads: Array<[Side, number, Tone, number]> = [[before, LEFT, "re", 0.45], [after, 975, "na", second]];
  heads.forEach(([side, x, tone, at]) => canvas.shape({ x, y: TOP, w: 855, h: 140 }, tone, only(side.label, headSize), at, "right", { className: "center" }));
  const top = TOP + 156;
  const height = HEIGHT - 156;
  if (longest(all) <= 8 && before.items.length <= 2) {
    const places = before.items.length === 1 ? [[517, 633, 270]] : [[310, 550, 195], [690, 710, 200]];
    const discSizes = fitItems(before.items.map((label) => ({ label })), { ...insideDisc(places[0][2]), max: 100 });
    before.items.forEach((label, index) => canvas.disc(places[index][0], places[index][1], places[index][2], "pi", block({ label }, discSizes), 0.9 + index * 0.4));
    const count = after.items.length;
    const width = Math.floor((855 - 16 * (count - 1)) / count);
    const sizes = fitItems(after.items.map((label) => ({ label })), { width: width - 76, height: height - 40, max: 130 });
    after.items.forEach((label, index) => canvas.shape({ x: 975 + index * (width + 16), y: top, w: width, h: height }, (["te", "pi", "te"] as const)[index], block({ label }, sizes), second + 0.4 + index * 0.35, "drop", { className: "center" }));
    return;
  }
  const rows = Math.max(before.items.length, after.items.length);
  const rowHeight = Math.floor((height - 16 * (rows - 1)) / rows);
  const sizes = fitItems(all, { width: 855 - 100, height: rowHeight - 24, max: 96 });
  heads.forEach(([side, x, , at], column) => {
    const own = Math.floor((height - 16 * (side.items.length - 1)) / side.items.length);
    side.items.forEach((label, index) => canvas.shape({ x, y: top + index * (own + 16), w: 855, h: own }, column ? "te" : "pi", block({ label }, sizes), at + 0.4 + index * 0.35, "down", { style: "padding:0 50px;" }));
  });
}

function drawCycle(canvas: Canvas, steps: FitItem[], center?: string): void {
  const count = steps.length;
  const radius = { 3: 235, 4: 200, 5: 165 }[count] ?? 165;
  const sizes = fitItems(steps, { ...insideDisc(radius), max: 120 });
  const loopAt = canvas.beat(count - 1, count) + 0.7;
  if (sizes.label >= (count === 5 ? 46 : SHORT_LABEL_SIZE)) {
    const step = (WIDTH - radius * 2) / (count - 1);
    const y = 480;
    const xs = steps.map((_, index) => Math.round(LEFT + radius + index * step));
    canvas.line(`M${xs[0]} ${y}H${xs.at(-1)}`, PALETTE.ink, 16, 0.5, canvas.beat(count - 1, count));
    steps.forEach((item, index) => canvas.disc(xs[index], y, radius, index === count - 1 ? "re" : LIGHT[index % 2], block(item, sizes), canvas.beat(index, count)));
    const bottom = y + radius;
    const low = Math.min(860, bottom + 150);
    canvas.line(`M${xs.at(-1)} ${bottom + 8}V${low}H${xs[0]}V${bottom + 20}`, PALETTE.re, 16, loopAt, 0.9);
    canvas.line(`M${xs[0] - 38} ${bottom + 52}L${xs[0]} ${bottom + 14}L${xs[0] + 38} ${bottom + 52}`, PALETTE.re, 16, loopAt + 0.8, 0.25);
    if (center) {
      const size = fitText(center, { width: 1000, lines: 1, max: 76, min: 40 });
      const width = Math.min(1100, [...center].length * size + 90);
      canvas.shape({ x: 960 - width / 2, y: low - 58, w: width, h: 116 }, "", only(center, size), loopAt + 0.4, "fade", { className: "center", style: `background:${PALETTE.background};` });
    }
    return;
  }
  drawRows(canvas, steps, { x: LEFT, y: TOP, w: 1380, h: HEIGHT });
  canvas.line(`M1490 ${TOP + HEIGHT - 70}H1650V${TOP + 70}H1510`, PALETTE.re, 16, loopAt, 0.9);
  canvas.line(`M1540 ${TOP + 32}L1502 ${TOP + 70}L1540 ${TOP + 108}`, PALETTE.re, 16, loopAt + 0.8, 0.25);
  if (center) canvas.shape({ x: 1500, y: 430, w: 330, h: 250 }, "re", block({ label: center }, fitItems([{ label: center }], { width: 280, height: 220, max: 76 })), loopAt + 0.4, "pop", { className: "center" });
}

function drawTimeline(canvas: Canvas, steps: FitItem[]): void {
  const count = steps.length;
  const gap = 24;
  const width = Math.floor((WIDTH - gap * (count - 1)) / count);
  const sizes = fitItems(steps, { width: width - 50, height: 440, max: 110 });
  if (sizes.label < SHORT_LABEL_SIZE) return drawRows(canvas, steps, { x: LEFT, y: TOP, w: WIDTH, h: HEIGHT }, { focus: count - 1 });
  const centers = steps.map((_, index) => LEFT + index * (width + gap) + width / 2);
  canvas.line(`M${LEFT} 290H${LEFT + WIDTH}`, PALETTE.ink, 16, 0.45, canvas.beat(count - 1, count) + 0.3);
  steps.forEach((step, index) => {
    const at = canvas.beat(index, count);
    canvas.disc(centers[index], 290, 80, "na", only(String(index + 1), 84), at);
    canvas.shape({ x: LEFT + index * (width + gap), y: 405, w: width, h: 510 }, index === count - 1 ? "re" : LIGHT[index % 2], block(step, sizes), at + 0.2, "down", { className: "center", style: "padding:0 20px;" });
  });
}

function drawBranch(canvas: Canvas, diagram: Of<"branch"> | Of<"cause-effect">): void {
  const { source, paths } = diagram;
  const radius = 270;
  const cause = diagram.kind === "cause-effect";
  canvas.disc(LEFT + radius, 555, radius, cause ? "re" : "na", block(source, fitItems([source], { ...insideDisc(radius), max: 130 })), 0.45);
  const gap = 20;
  const height = Math.min(230, Math.floor((HEIGHT - gap * (paths.length - 1)) / paths.length));
  const top = 555 - (height * paths.length + gap * (paths.length - 1)) / 2;
  const sizes = fitItems(paths, { width: 960, height: height - 16, max: 100 });
  paths.forEach((item, index) => {
    const y = Math.round(top + index * (height + gap));
    const at = canvas.beat(index, paths.length, 1);
    const middle = y + height / 2;
    canvas.line(`M${LEFT + radius * 2 + 10} 555H690V${middle}H770`, cause ? PALETTE.re : PALETTE.ink, 14, at, 0.5);
    canvas.shape({ x: 780, y, w: 1050, h: height }, LIGHT[index % 2], block(item, sizes), at + 0.3, "right", { style: "padding:0 40px;" });
  });
}

function drawLayers(canvas: Canvas, { layers, focusIndex }: Of<"layers">): void {
  const count = layers.length;
  const gap = 14;
  const base = 56;
  const height = Math.floor((HEIGHT - base - gap * count) / count);
  const sizes = fitItems(layers, { width: WIDTH - 160, height: height - 16, max: 120 });
  canvas.shape({ x: LEFT, y: TOP + HEIGHT - base, w: WIDTH, h: base }, "na", "", 0.4);
  layers.forEach((layer, index) => {
    canvas.shape({ x: LEFT, y: TOP + index * (height + gap), w: WIDTH, h: height }, index === focusIndex ? "re" : LIGHT[index % 2], block(layer, sizes), canvas.beat(count - 1 - index, count, 0.6), "drop", { className: "center" });
  });
}

function drawGates(canvas: Canvas, diagram: Of<"gates">): void {
  const { gates, token, result, blocked } = diagram;
  const gap = 16;
  const width = Math.floor((WIDTH - gap * (gates.length - 1)) / gates.length);
  const sizes = fitItems(gates, { width: width - 50, height: 290, max: 100 });
  gates.forEach((gate, index) => {
    const x = LEFT + index * (width + gap);
    const at = canvas.beat(index, gates.length);
    canvas.shape({ x, y: TOP, w: width, h: 400 }, LIGHT[index % 2], block(gate, sizes), at, "down", { className: "center", style: "padding:80px 20px 10px;" });
    canvas.shape({ x, y: TOP, w: 84, h: 84 }, "na", only(String(index + 1), 54), at + 0.15, "pop", { className: "center" });
  });
  const y = TOP + 420;
  const height = blocked ? 200 : 300;
  const at = canvas.duration * 0.42;
  canvas.shape({ x: LEFT, y, w: 560, h: height }, "na", block({ label: token }, fitItems([{ label: token }], { width: 500, height: height - 30, max: 100 })), at, "right", { className: "center" });
  drawArrow(canvas, 675, 880, y + height / 2, at + 0.4);
  canvas.shape({ x: 910, y, w: 920, h: height }, "re", block({ label: result }, fitItems([{ label: result }], { width: 840, height: height - 30, max: 110 })), at + 0.8, "right", { className: "center" });
  if (blocked) {
    const label = `× ${blocked}`;
    canvas.shape({ x: LEFT, y: y + 212, w: WIDTH, h: 88 }, "quiet", only(label, fitText(label, { width: WIDTH - 80, lines: 1, max: 54, min: 32 })), at + 1.1, "right", { className: "center" });
  }
}

function drawMetric(canvas: Canvas, value: string, label: string, supporting: string, comparison?: string): void {
  const percent = /^(\d+(?:\.\d+)?)[%％]$/.exec(value.normalize("NFKC"));
  const share = percent ? Number(percent[1]) / 100 : undefined;
  const radius = 345;
  const cx = LEFT + radius;
  const cy = 555;
  if (share !== undefined && share > 0 && share < 1) {
    const arc = radius - 50;
    const size = fitText(value, { width: 440, lines: 1, max: 190, min: 80 });
    canvas.line(ringPath(cx, cy, arc, 0, 0.9999), PALETTE.quiet, 100, 0.4, 0.5);
    canvas.line(ringPath(cx, cy, arc, 0, share), PALETTE.re, 100, 0.8, 1.2);
    canvas.shape({ x: cx - 240, y: cy - 150, w: 480, h: 300 }, "", only(value, size), 1.1, "fade", { className: "center" });
  } else {
    canvas.disc(cx, cy, radius, "re", only(value, fitText(value, { width: radius * 1.66, lines: 1, max: 270, min: 60 })), 0.5);
  }
  const x = 840;
  const w = LEFT + WIDTH - x;
  const labelHeight = comparison ? 260 : 340;
  canvas.shape({ x, y: TOP, w, h: labelHeight }, "te", block({ label }, fitItems([{ label }], { width: w - 100, height: labelHeight - 40, max: 130 })), 1.3, "right", { style: "padding:0 50px;" });
  const supportingTop = TOP + labelHeight + 20;
  const supportingHeight = comparison ? 230 : HEIGHT - labelHeight - 20;
  const size = fitText(supporting, { width: w - 20, lines: comparison ? 3 : 4, max: comparison ? 54 : 58, min: 38 });
  canvas.shape({ x, y: supportingTop, w, h: supportingHeight }, "", `<small style="font-size:${size}px;line-height:1.4">${escapeHtml(supporting)}</small>`, 1.9, "fade");
  if (comparison) canvas.shape({ x, y: TOP + HEIGHT - 190, w, h: 190 }, "na", only(comparison, fitText(comparison, { width: w - 100, height: 160, lines: 2, max: 84, min: 40 })), 2.4, "right", { style: "padding:0 50px;" });
}

function ringPath(cx: number, cy: number, radius: number, from: number, to: number): string {
  const point = (share: number) => { const angle = (share - 0.25) * Math.PI * 2; return `${(cx + radius * Math.cos(angle)).toFixed(1)} ${(cy + radius * Math.sin(angle)).toFixed(1)}`; };
  return `M${point(from)}A${radius} ${radius} 0 ${to - from > 0.5 ? 1 : 0} 1 ${point(to)}`;
}

type Chart = Of<"chart">;

const chartValues = (diagram: Chart) => diagram.points.map((point) => chartValue(point.value) ?? 0);

function drawAxis(canvas: Canvas, diagram: Chart, centers: number[], width: number): void {
  canvas.line(`M${LEFT} 824H${LEFT + WIDTH}`, PALETTE.ink, 8, 0.4, 0.6);
  const size = Math.min(...diagram.points.map((point) => fitText(point.label, { width, lines: 1, max: 54, min: 26 })));
  diagram.points.forEach((point, index) => canvas.text({ x: centers[index] - width / 2, y: 842, w: width, h: 0 }, point.label, size, canvas.beat(index, centers.length), { align: "center" }));
}

function drawBars(canvas: Canvas, diagram: Chart): void {
  const values = chartValues(diagram);
  const highest = Math.max(...values);
  const slot = WIDTH / values.length;
  const width = Math.min(260, slot - 40);
  const centers = values.map((_, index) => LEFT + slot * (index + 0.5));
  const labels = diagram.points.map((point) => `${point.value}${diagram.unit ?? ""}`);
  const size = Math.min(...labels.map((label) => fitText(label, { width: slot - 20, lines: 1, max: 84, min: 20 })));
  const room = 620 - Math.ceil(size * 1.25);
  values.forEach((value, index) => {
    const height = highest > 0 ? Math.round(room * value / highest) : 0;
    const at = canvas.beat(index, values.length, 0.6);
    if (height > 0) canvas.shape({ x: centers[index] - width / 2, y: 820 - height, w: width, h: height }, value === highest ? "re" : "te", "", at, "up");
    canvas.text({ x: centers[index] - slot / 2, y: 812 - height - Math.ceil(size * 1.25), w: slot, h: 0 }, labels[index], size, at + 0.4, { align: "center" });
  });
  drawAxis(canvas, diagram, centers, slot - 20);
}

function drawLine(canvas: Canvas, diagram: Chart): void {
  const values = chartValues(diagram);
  const [lowest, highest] = [Math.min(...values), Math.max(...values)];
  const slot = WIDTH / values.length;
  const centers = values.map((_, index) => LEFT + slot * (index + 0.5));
  const ys = values.map((value) => Math.round(740 - (highest > lowest ? (value - lowest) / (highest - lowest) : 0.5) * 350));
  const labels = diagram.points.map((point) => `${point.value}${diagram.unit ?? ""}`);
  const size = Math.min(...labels.map((label) => fitText(label, { width: slot - 30, lines: 1, max: 72, min: 20 })));
  const seconds = canvas.beat(values.length - 1, values.length, 0.6);
  canvas.line(`M${centers.map((x, index) => `${x} ${ys[index]}`).join("L")}`, PALETTE.te, 24, 0.6, seconds);
  values.forEach((_, index) => {
    const last = index === values.length - 1;
    const at = canvas.beat(index, values.length, 0.7);
    canvas.disc(centers[index], ys[index], last ? 40 : 26, last ? "re" : "na", "", at);
    canvas.text({ x: centers[index] - slot / 2, y: ys[index] - (last ? 54 : 40) - Math.ceil(size * 1.25), w: slot, h: 0 }, labels[index], size, at + 0.2, { align: "center" });
  });
  drawAxis(canvas, diagram, centers, slot - 20);
}

function drawCode(canvas: Canvas, diagram: Of<"code">): void {
  const { lines, focusIndex, note } = diagram;
  const longestUnits = Math.max(...lines.map((line) => [...line].reduce((sum, char) => sum + (/[ -~]/.test(char) ? 0.66 : 1), 0)));
  const size = Math.floor(Math.min(76, 1600 / longestUnits));
  const row = Math.min(120, Math.floor(480 / lines.length));
  const height = row * lines.length + 60;
  const top = TOP + Math.floor((HEIGHT - height - 40 - 140) / 2);
  canvas.shape({ x: LEFT, y: top, w: WIDTH, h: height }, "na", "", 0.4);
  const focusY = top + 30 + focusIndex * row;
  const focusAt = Math.min(2.6, canvas.duration * 0.4);
  canvas.shape({ x: LEFT, y: focusY, w: WIDTH, h: row }, "re", "", focusAt);
  lines.forEach((line, index) => {
    canvas.shape({ x: LEFT + 60, y: top + 30 + index * row, w: WIDTH - 80, h: row }, "", `<span class="code" style="font-size:${size}px">${escapeHtml(line)}</span>`, 0.7 + index * 0.2, "fade", { style: `color:${PALETTE.background};` });
  });
  canvas.shape({ x: LEFT, y: top + height + 40, w: WIDTH, h: 140 }, "te", only(note, fitText(note, { width: WIDTH - 100, lines: 1, max: 90, min: 44 })), focusAt + 0.5, "right", { className: "center" });
}

function drawScreen(canvas: Canvas, diagram: Of<"screen">): void {
  const { title, rows, action } = diagram;
  const x = 190;
  const w = 1540;
  canvas.shape({ x, y: TOP + 80, w, h: HEIGHT - 80 }, "", "", 0.5, "down", { className: "window" });
  canvas.shape({ x, y: TOP, w, h: 90 }, "na", "", 0.4);
  (["pi", "te", "re"] as const).forEach((tone, index) => canvas.disc(x + 55 + index * 56, TOP + 45, 18, tone, "", 0.6 + index * 0.1));
  canvas.shape({ x: x + 8, y: TOP + 90, w: 330, h: HEIGHT - 98 }, "te", block({ label: title }, fitItems([{ label: title }], { width: 250, height: 400, max: 76 })), 0.7, "right", { className: "center" });
  const height = Math.floor((HEIGHT - 290) / rows.length) - 14;
  const size = Math.min(...rows.map((row) => fitText(row, { width: 1000, lines: 1, max: 60, min: 36 })));
  rows.forEach((row, index) => canvas.shape({ x: x + 370, y: TOP + 115 + index * (height + 14), w: 1130, h: height }, index ? "quiet" : "pi", only(row, size), canvas.beat(index, rows.length, 0.9), "right", { style: "padding:0 40px;" }));
  const at = canvas.duration * 0.5;
  const button = { x: x + 1010, y: TOP + HEIGHT - 160, w: 470, h: 120 };
  canvas.shape(button, "re", only(action, fitText(action, { width: 420, lines: 1, max: 72, min: 36 })), at, "pop", { className: "center" });
  canvas.shape({ x: button.x - 20, y: button.y - 20, w: button.w + 40, h: button.h + 40 }, "", "", at + 0.6, "pop", { className: "outline" });
}
