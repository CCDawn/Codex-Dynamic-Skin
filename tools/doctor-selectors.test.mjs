import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { gradeDoctorResult, selectorMatchesScope } from "./doctor-selectors.mjs";

const contract = JSON.parse(await fs.readFile(new URL("./selectors.json", import.meta.url), "utf8"));
const selectorFor = (key) => contract.selectors.find((entry) => entry.key === key)?.selector;
assert.equal(
  selectorFor("shell-main"),
  "main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"])",
  "The shell contract must support both legacy and Codex 26.727 main surfaces.",
);
assert.equal(
  selectorFor("header-tint"),
  "header:is(.app-header-tint, [data-app-shell-header-edge-scroll], [class*=\"_Header_\"], .h-toolbar, .draggable)",
  "The header contract must support legacy, Codex 26.727, and the Codex 26.1117 utility-class headers.",
);
assert.match(selectorFor("shell-main"), /\[class\*=\"MainContentSurface\"\]/);
assert.match(selectorFor("header-tint"), /\[class\*=\"_Header_\"\]/);
assert.match(selectorFor("header-tint"), /\.h-toolbar/);
assert.match(selectorFor("header-tint"), /\.draggable/);
assert.doesNotMatch(selectorFor("shell-main"), /_[A-Za-z]+_[a-z0-9]{4,}/);
assert.doesNotMatch(selectorFor("header-tint"), /_[A-Za-z]+_[a-z0-9]{4,}/);
// #16: the header glass is decorative. Its contract entry must stay optional so
// a future Codex DOM move can only downgrade the top bar, never fail
// structurePass and tear down an otherwise successful injection.
assert.equal(
  contract.selectors.find((entry) => entry.key === "header-tint")?.required,
  false,
  "header-tint must stay a non-required (decorative) L1 anchor after #16.",
);
assert.equal(
  contract.selectors.find((entry) => entry.key === "header-tint")?.tier,
  "L1",
  "header-tint keeps its L1 tier; only its required flag changed.",
);
assert.equal(
  selectorFor("main-content-top-fade"),
  ':is(.app-shell-main-content-top-fade, [data-app-shell-main-content-top-fade]:not(:has(*)), [class*="MainContentTopFade"])',
  "The fade contract must not match the route container Codex 26.924 tags with the same attribute (#415).",
);
assert.match(
  selectorFor("main-content-top-fade"),
  /\[data-app-shell-main-content-top-fade\]:not\(:has\(\*\)\)/,
  "The bare attribute would also match the route wrapper that now carries it, hiding the thread and composer.",
);
assert.equal(
  selectorFor("message"),
  ':is([data-message-author-role], [data-local-conversation-user-anchor], [data-local-conversation-final-assistant])',
  "The message contract must bridge both legacy and Codex 26.727 role boundaries.",
);
// v1.8.8: the 26.1117 floating conversation dock paints through the shell's
// own panel-background token (a Tailwind arbitrary class), not a module hash.
// The anchor must stay optional (the dock only exists when the user opens a
// side conversation) and must never collide with the bg-surface token family.
assert.equal(
  selectorFor("floating-dock"),
  '[class*="app-shell-panel-background"]',
  "The floating dock contract must match the shell's own panel-background token fragment.",
);
assert.doesNotMatch(selectorFor("floating-dock"), /_[A-Za-z]+_[a-z0-9]{4,}/,
  "The floating dock anchor must not match a CSS module hash.");
assert.equal(
  contract.selectors.find((entry) => entry.key === "floating-dock")?.required,
  false,
  "floating-dock is an optional pane (only present with an open side conversation); it must never gate structurePass.",
);
assert.equal(
  contract.selectors.find((entry) => entry.key === "floating-dock")?.tier,
  "L2",
  "floating-dock degrades silently; it must stay a non-required L2 anchor.",
);
// 26.1215: the titlebar end-cluster capsule buttons (显示标签页 / 续订) paint a
// 96% white pill through ::before; the anchor must stay hash-free and optional.
assert.equal(
  selectorFor("titlebar-capsule"),
  '[data-app-shell-titlebar="true"] [data-control-group]',
  "The titlebar capsule contract must match the shell's own titlebar + control-group markers.",
);
assert.doesNotMatch(selectorFor("titlebar-capsule"), /_[A-Za-z]+_[a-z0-9]{4,}/,
  "The titlebar capsule anchor must not match a CSS module hash.");
assert.equal(
  contract.selectors.find((entry) => entry.key === "titlebar-capsule")?.required,
  false,
  "titlebar-capsule is optional (older builds render no titlebar capsules); it must never gate structurePass.",
);
assert.equal(
  contract.selectors.find((entry) => entry.key === "titlebar-capsule")?.tier,
  "L2",
  "titlebar-capsule degrades silently; it must stay a non-required L2 anchor.",
);
assert.equal(
  selectorFor("settings-panel"),
  '[data-settings-panel-slug="general-settings"]',
  "The Settings contract must use the stable Codex 26.727 general-settings panel marker.",
);
const resultFor = (baseState, hits, overlay = false) => gradeDoctorResult(contract, {
  baseState,
  overlay,
  appearance: "dark",
  probes: contract.selectors.map(({ key }) => ({ key, count: hits.includes(key) ? 1 : 0 })),
});

const home = resultFor("home", [
  "shell-main", "left-panel", "header-tint", "home-icon", "home-route", "home-route-css",
]);
assert.equal(home.pass, true);
assert.equal(home.exitCode, 0);
assert.equal(home.tiers.L1.length, 6);
assert.equal(home.tiers.L2.find(({ key }) => key === "project-selector").status, "miss(config)");

const brokenHome = resultFor("home", ["shell-main", "left-panel", "header-tint", "home-icon"]);
assert.equal(brokenHome.pass, false);
assert.equal(brokenHome.exitCode, 1);

// #16: header-tint is decorative (required=false), so a doctor run where only
// the top-bar glass misses must still grade as passing — the same DOM move
// used to fail grading and trigger the launcher's teardown.
const homeWithoutHeader = resultFor("home", [
  "shell-main", "left-panel", "home-icon", "home-route", "home-route-css",
]);
assert.equal(homeWithoutHeader.pass, true);
assert.equal(homeWithoutHeader.exitCode, 0);
assert.equal(
  homeWithoutHeader.tiers.L1.find(({ key }) => key === "header-tint").status,
  "miss",
  "A decorative header miss must be reported without failing the page.",
);

const settings = resultFor("settings", ["settings-panel"]);
assert.equal(settings.pass, true);
assert.equal(settings.tiers.L1.length, 0, "Settings must not inherit home/all L1 requirements");
assert.deepEqual(settings.tiers.L2.map(({ key }) => key), ["settings-panel", "appearance-radio"]);
assert.equal(settings.tiers.L2.find(({ key }) => key === "settings-panel").status, "ok");
assert.equal(settings.tiers.L2.find(({ key }) => key === "appearance-radio").status, "miss");

assert.equal(selectorMatchesScope("home+thread", { baseState: "thread", overlay: false }), true);
assert.equal(selectorMatchesScope("home config", { baseState: "home", overlay: false }), true);
assert.equal(selectorMatchesScope("overlay", { baseState: "home", overlay: true }), true);

console.log("PASS: selector doctor applies state scopes and L1 grading.");
