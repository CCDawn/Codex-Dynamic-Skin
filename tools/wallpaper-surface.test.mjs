import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

const css = await fs.readFile(new URL("../runtime/dream-skin.css", import.meta.url), "utf8");
const flat = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const rules = [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.trim(), body: body.trim() }));
const activeFilters = (body) =>
  [...body.matchAll(/(?:^|;)\s*(?:-webkit-)?backdrop-filter\s*:\s*([^;]+)/gi)]
    .some(([, value]) => !/^none(?:\s*!important)?$/i.test(value.trim()));
const clippedTarget = /:has\([^)]*ClippedBody[^)]*\)\s*>\s*\[class\*="ClippedBody-"\]/;

test("wallpaper-only tints stay gated to ready glass and preserve user alpha", () => {
  for (const [tint, owner] of [
    ["--dream-tint-side", /__DREAM_SELECTOR_LEFT_PANEL__|aside\.app-shell-left-panel/],
    ["--dream-tint-composer", /__DREAM_SELECTOR_COMPOSER_CHROME__|\.composer-surface-chrome|\[class\*="ComposerLayoutRoot"\]/],
  ]) {
    const tinted = rules.filter(({ body }) => new RegExp(`var\\(\\s*${tint}\\b`).test(body));
    assert.ok(tinted.length, `${tint} must have a wallpaper-only owner`);
    for (const { selector, body } of tinted) {
      assert.match(selector, /\[data-dream-ui\s*=\s*["']?wallpaper-only["']?\]/);
      assert.match(selector, /\[data-dream-glass\s*=\s*["']?ready["']?\]/);
      assert.match(selector, owner, `${tint} must belong to its surface`);
      assert.match(body, /--ds-card-fill\s*:[^;]*var\(--ds-native-surface\b/);
      assert.match(body, /--ds-card-fill\s*:[^;]*var\(--ds-card-alpha\b/);
    }
  }
  const alphaRules = rules.filter(({ selector, body }) =>
    selector.includes("[data-dream-ui=\"wallpaper-only\"]") && /--ds-card-alpha\s*:/.test(body));
  assert.ok(alphaRules.length, "--ds-card-alpha must be resolved in wallpaper-only");
  assert.ok(alphaRules.some(({ body }) => {
    const value = body.match(/--ds-card-alpha\s*:\s*([^;]+)/)?.[1] ?? "";
    const user = value.indexOf("--ds-user-surface-alpha");
    const fallback = value.indexOf("--ds-upload-panel-alpha");
    return user >= 0 && (fallback < 0 || user < fallback);
  }), "--ds-card-alpha must prefer the user panel slider");
});

test("video keeps full-window geometry, reveal opacity, and configured fit", () => {
  const video = rules.find(({ selector, body }) =>
    selector.includes("#codex-dream-skin-media") && body.includes("object-fit"));
  assert.ok(video, "video media rule missing");
  assert.match(video.body, /(?:^|;)\s*position\s*:\s*fixed\s*;/);
  assert.match(video.body, /(?:^|;)\s*inset\s*:\s*0\s*(?:!important\s*)?;/);
  assert.match(video.body, /(?:^|;)\s*width\s*:\s*(?:100vw|100%)\s*(?:!important\s*)?;/);
  assert.match(video.body, /(?:^|;)\s*height\s*:\s*(?:100vh|100%)\s*(?:!important\s*)?;/);
  assert.match(video.body, /(?:^|;)\s*opacity\s*:\s*var\(\s*--dream-wallpaper-reveal\b/);
  assert.match(video.body, /(?:^|;)\s*object-fit\s*:\s*var\(\s*--dream-wallpaper-fit\b/);
});

test("composer keeps one glass layer, visible focus feedback, and a clear clip body", () => {
  const glass = rules.filter(({ selector, body }) =>
    selector.includes("ComposerLayout") && activeFilters(body));
  assert.ok(glass.length > 0, "composer needs an active glass layer");
  assert.ok(glass.some(({ selector }) => !selector.includes(":focus-within")),
    "empty composer must use the same glass layer");
  for (const { selector } of glass) {
    assert.ok(selector.includes("ComposerLayoutRoot") || selector.includes("ComposerLayoutBody"));
    assert.doesNotMatch(selector, clippedTarget, "clip layer must not add another glass filter");
  }
  const clipped = rules.filter(({ selector }) => clippedTarget.test(selector));
  assert.ok(clipped.some(({ body }) =>
    /(?:^|;)\s*background(?:-color)?\s*:\s*transparent\b/i.test(body)),
    "composer clip layer must stay transparent");
  for (const { body } of clipped) {
    const paints = [...body.matchAll(/(?:^|;)\s*background(?:-color|-image)?\s*:\s*([^;]+)/gi)];
    assert.ok(paints.every(([, value]) => /^(?:transparent|none)(?:\s*!important)?$/i.test(value.trim())),
      "clip layer must not paint over the input");
    assert.ok(!activeFilters(body), "clip layer must not add another glass filter");
  }
  const focused = rules.filter(({ selector }) =>
    selector.includes("ComposerLayout") && selector.includes(":focus-within"));
  assert.ok(focused.some(({ body }) =>
    [...body.matchAll(/(?:^|;)\s*(outline|box-shadow|border(?:-color|-width)?|filter)\s*:\s*([^;]+)/gi)]
      .some(([,, value]) => !/^(?:none\b|0(?:px)?(?:\s*!important)?$)/i.test(value.trim()))),
    "focused composer must provide a visible cue");
});

test("window-control contrast is paint-only and scoped to the native overlay", () => {
  const rule = rules.find(({selector, body}) =>
    selector.includes("data-app-shell-application-menu-bar") && body.includes("titlebar-area-width"));
  assert.ok(rule?.selector.endsWith("::after"));
  assert.match(rule.body, /env\(titlebar-area-width, 100vw\)/);
  assert.match(rule.body, /pointer-events: none/);
  assert.match(rule.body, /-webkit-app-region: initial/);
  assert.match(rule.body, /width: clamp\(0px, calc\(100vw - var\(--ds-controls-start\)/);
});

test("both shell styles clear the same non-interactive corner plate", () => {
  const plate = rules.find(({selector}) => selector.endsWith(".inset-y-0.end-0.bg-surface"));
  assert.ok(plate);
  assert.match(plate.selector, /data-dream-ui="wallpaper-only"/);
  assert.match(plate.selector, /data-dream-ui="full"/);
  assert.match(plate.body, /border-radius: 0 !important/);
  assert.match(plate.body, /background-color: transparent !important/);
});
