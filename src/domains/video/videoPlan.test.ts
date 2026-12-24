import assert from "node:assert/strict";
import test from "node:test";
import { videoPlanDraftSchema, videoPlanSchema, visualSpecSchema } from "./types.js";
import { closerToTarget, deriveCaptionPhrases, generateVideoPlan, hasOrderedParts, outputSchema, repairEvidenceQuote, repairVideoPlanOutput, sceneCharacterTargets, targetNarrationCharacters, validateVideoPlanContract } from "./videoPlan.js";

test("Codex output schema gives every single-value enum an explicit type", () => {
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.enum) && record.enum.length === 1) assert.equal(typeof record.type, "string");
    Object.values(record).forEach(visit);
  };
  visit(outputSchema);
});

function phrases(value: string): string[] {
  const midpoint = Math.floor(value.length / 2);
  return [value.slice(0, midpoint), value.slice(midpoint)];
}

function planWith(charsPerScene: number) {
  return videoPlanDraftSchema.parse({
    schemaVersion: 2,
    title: "記事解説",
    scenes: Array.from({ length: 6 }, (_, index) => {
      const narration = String.fromCharCode(0x3042 + index).repeat(charsPerScene);
      return {
        narration,
        captionPhrases: phrases(narration),
        screenText: `重要な要点${index + 1}`,
        supportingText: `記事の根拠から要点${index + 1}を分かりやすく説明します`,
        visual: index === 0
          ? { kind: "title", keywords: ["記事", "要点"] }
          : { kind: "keypoints", items: ["重要な事実", "実務への影響"] },
        evidence: `根拠${index + 1}`
      };
    })
  });
}

const source = "根拠1 根拠2 根拠3 根拠4 根拠5 根拠6";

test("Codex output schema enforces the caption phrase minimum length", () => {
  const schema = outputSchema as { properties: { scenes: { items: { properties: { captionPhrases: { items: { minLength: number } } } } } } };
  assert.equal(schema.properties.scenes.items.properties.captionPhrases.items.minLength, 8);
});

test("caption repair slices narration at meaningful boundaries without changing text", () => {
  const narration = "これは最初の要点です。次に重要な違いを説明します。そして最後に結論をまとめます。";
  const phrases = deriveCaptionPhrases(narration, ["これは最初の要点です。", "次に重要な差を説明します。", "最後に結論です。"]);
  assert.equal(phrases.join(""), narration);
  assert.ok(phrases.every((phrase) => phrase.length >= 8 && phrase.length <= 32));
  assert.equal(phrases[0], "これは最初の要点です。");
});

test("evidence repair maps a minor transcription error back to an exact source quote", () => {
  const source = "優勝すれば世界一になれるっていうまさに ビートボックス界の世界大会です。";
  const proposed = "優勝すれば世界一になれるっていうまさにビートボックス会の世界大会です。";
  const repaired = repairEvidenceQuote(proposed, source);
  assert.ok(repaired);
  assert.ok(source.includes(repaired));
  assert.equal(repaired, source);
});

test("initial VideoPlan v2 enforces narration and caption contracts", () => {
  assert.doesNotThrow(() => validateVideoPlanContract(planWith(48), source));
  assert.throws(() => validateVideoPlanContract(planWith(40), source), /280-340/);
  const invalid = structuredClone(planWith(48));
  invalid.scenes[0].captionPhrases[0] = "一致しない字幕です";
  assert.throws(() => videoPlanSchema.parse(invalid), /concatenate/);
});

test("all fixed visual card variants are accepted", () => {
  const variants = [
    { kind: "title", keywords: ["記事", "解説"] },
    { kind: "keypoints", items: ["要点一", "要点二"] },
    { kind: "steps", items: ["手順一", "手順二"] },
    { kind: "summary", items: ["結論一", "結論二"] },
    { kind: "compare", left: { label: "導入前", items: ["手作業"] }, right: { label: "導入後", items: ["自動化"] } },
    { kind: "number", value: "60秒", label: "動画の目標時間" },
    { kind: "quote", text: "記事から引用した重要な一文です" }
  ];
  variants.forEach((variant) => assert.doesNotThrow(() => visualSpecSchema.parse(variant)));
  assert.throws(() => visualSpecSchema.parse({ kind: "steps", items: ["一つだけ"] }));
  assert.throws(() => visualSpecSchema.parse({ kind: "quote", text: "<script>危険</script>" }));
});

test("duration recovery clamps the character target to 240-380", () => {
  const plan = planWith(48);
  assert.equal(targetNarrationCharacters(plan, 120), 240);
  assert.equal(targetNarrationCharacters(plan, 30), 380);
  assert.equal(targetNarrationCharacters(plan, 60), 288);
});

test("duration recovery may change narration and captions only", () => {
  const previous = planWith(48);
  const recovered = structuredClone(previous);
  recovered.scenes.forEach((scene) => {
    scene.narration = scene.narration.slice(0, 45);
    scene.captionPhrases = phrases(scene.narration);
  });
  assert.doesNotThrow(() => validateVideoPlanContract(recovered, source, previous));
  recovered.scenes[0].supportingText = "この変更は画面表示の契約を変えてしまうため許可されません";
  assert.throws(() => validateVideoPlanContract(recovered, source, previous), /display metadata/);
});

test("evidence must be an exact source substring", () => {
  const plan = planWith(48);
  plan.scenes[2].evidence = "存在しない根拠";
  assert.throws(() => validateVideoPlanContract(plan, source), /not present/);
});

test("over-length caption phrases are repaired instead of failing the plan", () => {
  const narration = "人間は重要な判断や承認を担当し、設計から実装までの作業はAIが順番に進めていきます。";
  const repaired = repairVideoPlanOutput({ scenes: [{ narration, captionPhrases: [narration], evidence: "根拠" }] }, "根拠") as {
    scenes: Array<{ captionPhrases: string[] }>;
  };
  assert.equal(repaired.scenes[0].captionPhrases.join(""), narration);
  assert.ok(repaired.scenes[0].captionPhrases.every((phrase) => phrase.length >= 8 && phrase.length <= 32));
});

test("caption repair never leaves a phrase over 32 characters", () => {
  for (let length = 33; length <= 96; length += 1) {
    const text = "あいうえおかきくけこ".repeat(10).slice(0, length);
    const phrases = deriveCaptionPhrases(text, ["あ".repeat(8), "い".repeat(40)]);
    assert.equal(phrases.join(""), text);
    assert.ok(phrases.every((phrase) => phrase.length >= 8 && phrase.length <= 32), `${length}: ${phrases.map((phrase) => phrase.length)}`);
  }
});

test("a plan that only misses the character range is kept as a last resort", () => {
  const near = planWith(58);
  const far = planWith(42);
  assert.throws(() => validateVideoPlanContract(near, source), /280-340/);
  assert.equal(closerToTarget(near, undefined, source, 310), near);
  assert.equal(closerToTarget(far, near, source, 310), near);
  assert.equal(closerToTarget(near, undefined, "根拠なし", 310), undefined);
});

test("scene parts follow opening, three sections and closing", () => {
  const withParts = (parts: string[]) => {
    const plan = planWith(48);
    return videoPlanSchema.parse({ ...plan, structure: "news", scenes: plan.scenes.map((scene, index) => ({ ...scene, part: parts[index] })) });
  };
  assert.equal(hasOrderedParts(planWith(48)), true);
  assert.equal(hasOrderedParts(withParts(["opening", "first", "second", "second", "third", "closing"])), true);
  assert.equal(hasOrderedParts(withParts(["opening", "first", "third", "second", "third", "closing"])), false);
  assert.equal(hasOrderedParts(withParts(["opening", "first", "second", "second", "second", "closing"])), false);
  const unordered = withParts(["opening", "first", "third", "first", "third", "closing"]);
  const ordered = { ...withParts(["opening", "first", "second", "second", "third", "closing"]) };
  assert.equal(closerToTarget(unordered, ordered, source, 288), ordered);
  assert.equal(closerToTarget(ordered, unordered, source, 288), ordered);
  assert.throws(() => validateVideoPlanContract(withParts(["first", "first", "second", "second", "third", "closing"]), source), /Scene parts/);
});

function fakeCodex(responses: unknown[]) {
  const calls: Array<{ prompt: string; logLabel: string }> = [];
  const run = (async (input: { prompt: string; logLabel: string }) => {
    calls.push({ prompt: input.prompt, logLabel: input.logLabel });
    return { result: JSON.stringify(responses[calls.length - 1]) };
  }) as unknown as NonNullable<Parameters<typeof generateVideoPlan>[1]>;
  return { calls, run };
}

function orderedPlan(charsPerScene: number) {
  const parts = ["opening", "first", "second", "second", "third", "closing"] as const;
  const plan = planWith(charsPerScene);
  return { ...plan, structure: "news" as const, scenes: plan.scenes.map((scene, index) => ({ ...scene, part: parts[index] })) };
}

const narrationOnly = (charsPerScene: number) => ({
  scenes: planWith(charsPerScene).scenes.map(({ narration, captionPhrases }) => ({ narration, captionPhrases }))
});

test("Codex output schema and plan schema agree on the shortest visual list text", () => {
  const variants = (outputSchema as {
    properties: { scenes: { items: { properties: { visual: { anyOf: Array<{ properties: Record<string, unknown> }> } } } } };
  }).properties.scenes.items.properties.visual.anyOf;
  const minimums: number[] = [];
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (record.type === "array") minimums.push((record.items as { minLength: number }).minLength);
    Object.values(record).forEach(visit);
  };
  visit(variants);
  assert.deepEqual(minimums, [2, 2, 2, 2, 2, 2]);
  assert.throws(() => visualSpecSchema.parse({ kind: "title", keywords: ["仕事", "旅"] }));
});

test("a plan that only misses the length is rewritten from the closest draft", async () => {
  const codex = fakeCodex([orderedPlan(64), narrationOnly(30), narrationOnly(52)]);
  const plan = await generateVideoPlan({ source, jobDir: "unused" }, codex.run);
  assert.equal(plan.scenes[0].narration.length, 52);
  assert.equal(plan.structure, "news");
  assert.deepEqual(plan.scenes.map((scene) => scene.visual), orderedPlan(64).scenes.map((scene) => scene.visual));
  assert.equal(codex.calls.length, 3);
  assert.match(codex.calls[1].prompt, /Total now 384 characters\. Write 310 \(cut 74\)/);
  assert.match(codex.calls[2].prompt, /Total now 384 characters/);
  assert.match(codex.calls[1].prompt, /Scene 6: now 64 characters, write 5[12] \(cut 1[23]\)/);
});

test("a draft that is still out of range after three attempts gets two more rewrites", async () => {
  const broken = { ...orderedPlan(50), title: "" };
  const saved = fakeCodex([broken, broken, orderedPlan(64), narrationOnly(64), narrationOnly(52)]);
  assert.equal((await generateVideoPlan({ source, jobDir: "unused" }, saved.run)).scenes[0].narration.length, 52);
  const long = fakeCodex([orderedPlan(64), narrationOnly(64), narrationOnly(64), narrationOnly(64), narrationOnly(64)]);
  assert.equal((await generateVideoPlan({ source, jobDir: "unused" }, long.run)).scenes[0].narration.length, 64);
  assert.equal(long.calls.length, 5);
  const failed = fakeCodex([orderedPlan(30), narrationOnly(30), narrationOnly(30), narrationOnly(30), narrationOnly(30)]);
  await assert.rejects(generateVideoPlan({ source, jobDir: "unused" }, failed.run), /240-440/);
  assert.equal(failed.calls.length, 5);
  const structural = fakeCodex([broken, broken, broken]);
  await assert.rejects(generateVideoPlan({ source, jobDir: "unused" }, structural.run));
  assert.equal(structural.calls.length, 3);
  const usable = fakeCodex([orderedPlan(60), narrationOnly(60), narrationOnly(60)]);
  assert.equal((await generateVideoPlan({ source, jobDir: "unused" }, usable.run)).scenes[0].narration.length, 60);
  assert.equal(usable.calls.length, 3);
});

test("duration recovery accepts narration that fits 70 seconds and never throws away the best usable rewrite", async () => {
  const previousPlan = orderedPlan(60);
  const input = { source, jobDir: "unused", targetCharacters: 300, previousPlan };
  const wide = fakeCodex([narrationOnly(58)]);
  assert.equal((await generateVideoPlan(input, wide.run)).scenes[0].narration.length, 58);
  const codex = fakeCodex([narrationOnly(44), narrationOnly(47)]);
  const plan = await generateVideoPlan(input, codex.run);
  assert.equal(plan.scenes[0].narration.length, 47);
  assert.deepEqual(codex.calls.map((call) => call.logLabel), ["video-recovery-1", "video-recovery-2"]);
  assert.match(codex.calls[1].prompt, /Total now 264 characters/);
  const shorter = { ...input, targetCharacters: 250 };
  const missed = fakeCodex([narrationOnly(56), narrationOnly(55), narrationOnly(57)]);
  assert.equal((await generateVideoPlan(shorter, missed.run)).scenes[0].narration.length, 55);
  await assert.rejects(generateVideoPlan(shorter, fakeCodex([narrationOnly(62), narrationOnly(61), narrationOnly(63)]).run), /225-291 characters, aiming at 250/);
  await assert.rejects(generateVideoPlan(shorter, fakeCodex([narrationOnly(30), narrationOnly(30), narrationOnly(30)]).run), /240-440/);
});

test("scene length targets add up to the total and stay in range", () => {
  const plan = orderedPlan(48);
  assert.deepEqual(sceneCharacterTargets(plan, 310, 38, 62).reduce((sum, count) => sum + count, 0), 310);
  plan.scenes[0].narration = "あ".repeat(110);
  const targets = sceneCharacterTargets(plan, 310, 38, 62);
  assert.equal(targets.reduce((sum, count) => sum + count, 0), 310);
  assert.ok(targets.every((count) => count >= 38 && count <= 62));
});

test("the character limit is 440, but stays 380 when a scene is longer than 65", () => {
  const plan = planWith(48);
  const withLengths = (lengths: number[]) => ({
    ...plan,
    scenes: lengths.map((length, index) => {
      const narration = String.fromCharCode(0x3042 + index).repeat(length);
      return { ...plan.scenes[index % 6], narration, captionPhrases: deriveCaptionPhrases(narration) };
    })
  });
  assert.doesNotThrow(() => videoPlanSchema.parse(withLengths([55, 55, 55, 55, 55, 55, 55, 55])));
  assert.throws(() => videoPlanSchema.parse(withLengths([56, 55, 55, 55, 55, 55, 55, 55])), /240-440 characters; got 441/);
  assert.doesNotThrow(() => videoPlanSchema.parse(withLengths([66, 62, 63, 63, 63, 63])));
  assert.throws(() => videoPlanSchema.parse(withLengths([66, 63, 63, 63, 63, 63])), /240-380 characters; got 381/);
  assert.throws(() => videoPlanSchema.parse(withLengths([40, 40, 40, 40, 40, 39])), /got 239/);
});
