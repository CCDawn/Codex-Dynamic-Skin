import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runtimeSource = await fs.readFile(path.join(projectRoot, "runtime", "renderer-inject.js"), "utf8");
const BASE_ART = "data:image/png;base64,AA==";
const DARK_ART = "data:image/png;base64,BA==";
const ANALYSIS = {
  width: 3840,
  height: 2160,
  ratio: 16 / 9,
  wide: true,
  aspect: "wide",
  brightness: 0.5,
  shell: "dark",
  safeArea: "center",
  focusX: 0.5,
  focusY: 0.5,
  taskMode: "ambient",
  accentRgb: { r: 120, g: 140, b: 160 },
};
const THEME = {
  id: "transition-lifetime",
  appearance: "auto",
  ui: "wallpaper-only",
  artKey: "transition-lifetime-art",
  media: { type: "image", opacity: 0.72 },
  darkCompanion: DARK_ART,
};

function styleDeclaration() {
  const values = new Map();
  const priorities = new Map();
  return {
    getPropertyValue(name) { return values.get(name) || ""; },
    getPropertyPriority(name) { return priorities.get(name) || ""; },
    setProperty(name, value, priority = "") {
      values.set(name, String(value));
      if (priority) priorities.set(name, String(priority));
      else priorities.delete(name);
    },
    removeProperty(name) { values.delete(name); priorities.delete(name); },
    [Symbol.iterator]() { return values.keys(); },
  };
}

function makeNode(name) {
  const attributes = new Map();
  const children = [];
  const node = {
    name,
    parentElement: null,
    children,
    style: styleDeclaration(),
    get attributes() {
      return [...attributes].map(([attributeName, value]) => ({ name: attributeName, value }));
    },
    getAttribute(attribute) { return attributes.get(attribute) ?? null; },
    setAttribute(attribute, value) { attributes.set(String(attribute), String(value)); },
    removeAttribute(attribute) { attributes.delete(attribute); },
    hasAttribute(attribute) { return attributes.has(attribute); },
    appendChild(child) {
      if (child.parentElement && child.parentElement !== node) child.parentElement.removeChild?.(child);
      if (!children.includes(child)) children.push(child);
      child.parentElement = node;
      return child;
    },
    removeChild(child) {
      const index = children.indexOf(child);
      if (index >= 0) children.splice(index, 1);
      if (child.parentElement === node) child.parentElement = null;
      return child;
    },
    remove() { node.parentElement?.removeChild?.(node); },
    contains(candidate) {
      for (let current = candidate; current; current = current.parentElement) {
        if (current === node) return true;
      }
      return false;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    matches() { return false; },
  };
  return node;
}

function makeFixture({ cancelRejects = true } = {}) {
  const timers = new Map();
  const intervals = new Map();
  const clearedTimers = [];
  const images = [];
  const canvases = [];
  const createdNodes = [];
  const revoked = [];
  let nextId = 0;
  let nextBlob = 0;

  const root = makeNode("html");
  const rootClasses = new Set(["electron-light"]);
  root.classList = {
    contains(name) { return rootClasses.has(name); },
    add(...names) { names.forEach((name) => rootClasses.add(name)); },
    remove(...names) { names.forEach((name) => rootClasses.delete(name)); },
  };
  const body = makeNode("body");
  root.appendChild(body);

  const makeAnimation = (keyframes, options) => {
    let settled = false;
    let resolved = false;
    let resolveFinished;
    let rejectFinished;
    const finished = new Promise((resolve, reject) => {
      resolveFinished = resolve;
      rejectFinished = reject;
    });
    const animation = {
      keyframes,
      options,
      finished,
      cancelCalls: 0,
      get playState() { return settled ? (resolved ? "finished" : "idle") : "running"; },
      cancel() {
        animation.cancelCalls += 1;
        if (cancelRejects && !settled) {
          settled = true;
          rejectFinished(new Error("animation cancelled"));
        }
      },
      finish() {
        if (settled) return;
        settled = true;
        resolved = true;
        resolveFinished();
      },
      reject() {
        if (settled) return;
        settled = true;
        rejectFinished(new Error("animation rejected"));
      },
    };
    return animation;
  };

  const makeCanvas = () => {
    const node = makeNode("canvas");
    let width = 0;
    let height = 0;
    const widthWrites = [];
    const heightWrites = [];
    Object.defineProperties(node, {
      width: {
        enumerable: true,
        get() { return width; },
        set(value) { width = Number(value); widthWrites.push(width); },
      },
      height: {
        enumerable: true,
        get() { return height; },
        set(value) { height = Number(value); heightWrites.push(height); },
      },
    });
    Object.assign(node, {
      widthWrites,
      heightWrites,
      draws: [],
      animations: [],
      removeCalls: 0,
      getContext(type, options) {
        node.contextType = type;
        node.contextOptions = options;
        return {
          drawImage(...args) { node.draws.push(args); },
          getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
        };
      },
      animate(keyframes, options) {
        const animation = makeAnimation(keyframes, options);
        node.animations.push(animation);
        return animation;
      },
    });
    const remove = node.remove;
    node.remove = () => { node.removeCalls += 1; remove(); };
    return node;
  };

  const document = {
    documentElement: root,
    head: root,
    body,
    hidden: false,
    visibilityState: "visible",
    createElement(tag) {
      if (tag === "canvas") {
        const canvas = makeCanvas();
        canvases.push(canvas);
        createdNodes.push(canvas);
        return canvas;
      }
      const node = makeNode(tag);
      if (tag === "style") {
        node.id = "";
        node.textContent = "";
      }
      if (tag === "video") {
        Object.assign(node, {
          tagName: "VIDEO",
          videoWidth: 0,
          videoHeight: 0,
          readyState: 0,
          paused: true,
          addEventListener() {},
          removeEventListener() {},
          load() {},
          pause() { node.paused = true; },
          play() { node.paused = false; return Promise.resolve(); },
        });
      }
      createdNodes.push(node);
      return node;
    },
    getElementById(id) {
      return createdNodes.find((node) => node.id === id && node.parentElement) || null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
  };

  const queries = new Map();
  class ImageElement {
    constructor() {
      this.naturalWidth = 3840;
      this.naturalHeight = 2160;
      this.loaded = false;
      this.src = "";
      images.push(this);
    }
  }

  const previousArt = { naturalWidth: 3840, naturalHeight: 2160 };
  let previousCleanupCalls = 0;
  const window = {
    __CODEX_DREAM_SKIN_ANALYSIS_CACHE__: new Map([["transition-lifetime-art", ANALYSIS]]),
    __CODEX_DREAM_SKIN_STATE__: {
      decodedArt: previousArt,
      config: { wallpaperReveal: 0.72 },
      cleanup() { previousCleanupCalls += 1; },
    },
    Image: ImageElement,
    matchMedia(query) {
      if (!queries.has(query)) {
        queries.set(query, {
          media: query,
          matches: false,
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() { return true; },
        });
      }
      return queries.get(query);
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    requestAnimationFrame() { return ++nextId; },
    cancelAnimationFrame() {},
  };

  const location = { protocol: "app:", pathname: "/index.html", search: "" };
  const context = {
    window,
    document,
    location,
    getComputedStyle() {
      return {
        backgroundSize: "contain",
        backgroundPosition: "25% 75%",
        objectFit: "cover",
        objectPosition: "25% 75%",
        objectViewBox: "inset(10%)",
      };
    },
    Blob,
    Uint8Array,
    Uint8ClampedArray,
    atob,
    URL: {
      createObjectURL() { nextBlob += 1; return `blob:transition-${nextBlob}`; },
      revokeObjectURL(value) { revoked.push(value); },
    },
    URLSearchParams,
    performance: { now: () => 1 },
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { id, callback, delay });
      return id;
    },
    clearTimeout(id) {
      if (timers.delete(id)) clearedTimers.push(id);
    },
    setInterval(callback, delay) {
      const id = ++nextId;
      intervals.set(id, { id, callback, delay });
      return id;
    },
    clearInterval(id) { intervals.delete(id); },
    console,
  };

  const activeTimers = (delay) => [...timers.values()].filter((timer) => timer.delay === delay);
  const completeImage = (src) => {
    const image = images.find((candidate) => !candidate.loaded && candidate.src === src);
    assert.ok(image, `Expected a pending Image for ${src}`);
    image.loaded = true;
    image.onload?.();
    return image;
  };
  const snapshotCanvases = () => canvases.filter((canvas) => canvas.getAttribute("aria-hidden") === "true");

  return {
    context,
    window,
    document,
    root,
    body,
    canvases,
    images,
    timers,
    intervals,
    clearedTimers,
    previousArt,
    previousCleanupCalls: () => previousCleanupCalls,
    activeTimers,
    completeImage,
    snapshotCanvases,
  };
}

function compileRuntime(source, theme) {
  const replacements = {
    __DREAM_SKIN_SELECTORS_JSON__: JSON.stringify({ schema: "codex-dream-skin-selectors/1", selectors: [], stableTestids: [] }),
    __DREAM_SKIN_COMPAT_OVERRIDES_JSON__: "{}",
    __DREAM_SKIN_CSS_PREDICATES_JSON__: "[]",
    __DREAM_SKIN_VERSION_JSON__: JSON.stringify("test"),
    __DREAM_SKIN_STYLE_REVISION_JSON__: JSON.stringify("test-style"),
    __DREAM_SKIN_PAYLOAD_REVISION_JSON__: JSON.stringify("test-payload"),
    __DREAM_SKIN_CSS_JSON__: JSON.stringify(""),
    __DREAM_SKIN_ART_JSON__: JSON.stringify(BASE_ART),
    __DREAM_SKIN_THEME_JSON__: JSON.stringify(theme),
  };
  let compiled = source;
  for (const [token, value] of Object.entries(replacements)) compiled = compiled.replaceAll(token, value);
  assert.doesNotMatch(compiled, /__DREAM_SKIN_[A-Z_]+__/);
  return compiled;
}

function boot(options = {}) {
  const view = makeFixture(options);
  vm.runInNewContext(compileRuntime(runtimeSource, THEME), view.context, {
    filename: "runtime/renderer-inject.js",
  });
  const state = view.window.__CODEX_DREAM_SKIN_STATE__;
  assert.ok(state, "renderer must publish state");
  return { ...view, state };
}

const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

test("snapshot and fade preserve the original visual contract and release on finish", async () => {
  const view = boot();
  const [outgoing] = view.snapshotCanvases();
  assert.ok(outgoing, "prior artwork must produce an outgoing snapshot canvas");
  assert.equal(view.previousCleanupCalls(), 1);
  assert.equal(outgoing.width, 3840);
  assert.equal(outgoing.height, 2160);
  assert.deepEqual(outgoing.widthWrites, [3840]);
  assert.deepEqual(outgoing.heightWrites, [2160]);
  assert.equal(outgoing.draws.length, 1);
  assert.equal(outgoing.draws[0][0], view.previousArt);
  assert.deepEqual(outgoing.draws[0].slice(1), [0, 0]);
  assert.equal(outgoing.style.position, "fixed");
  assert.equal(outgoing.style.inset, "0");
  assert.equal(outgoing.style.width, "100vw");
  assert.equal(outgoing.style.height, "100vh");
  assert.equal(outgoing.style.zIndex, "-1");
  assert.equal(outgoing.style.pointerEvents, "none");
  assert.equal(outgoing.style.objectFit, "contain");
  assert.equal(outgoing.style.objectPosition, "25% 75%");
  assert.equal(outgoing.style.objectViewBox, "inset(10%)");
  assert.equal(outgoing.style.opacity, "0.72");
  assert.equal(outgoing.parentElement, view.body);
  assert.equal(view.activeTimers(8000).length, 1);

  view.completeImage("blob:transition-1");
  assert.equal(outgoing.animations.length, 1);
  const animation = outgoing.animations[0];
  assert.equal(JSON.stringify(animation.keyframes), JSON.stringify([{ opacity: "0.72" }, { opacity: 0 }]));
  assert.equal(animation.options.duration, 320);
  assert.equal(animation.options.easing, "ease-out");
  assert.equal(animation.options.fill, "forwards");

  animation.finish();
  await flushMicrotasks();
  assert.equal(outgoing.parentElement, null);
  assert.equal(view.body.contains(outgoing), false);
  assert.equal(outgoing.width, 0);
  assert.equal(outgoing.height, 0);
  assert.deepEqual(outgoing.widthWrites, [3840, 0]);
  assert.deepEqual(outgoing.heightWrites, [2160, 0]);
  assert.equal(view.activeTimers(8000).length, 0);

  assert.equal(view.state.cleanup(), true);
  assert.deepEqual(outgoing.widthWrites, [3840, 0], "cleanup must not reset an already released canvas");
  assert.equal(outgoing.removeCalls, 1);
});

test("a cancelled fade releases its canvas backing store once", async () => {
  const view = boot();
  const [outgoing] = view.snapshotCanvases();
  view.completeImage("blob:transition-1");
  const animation = outgoing.animations[0];

  animation.cancel();
  await flushMicrotasks();
  assert.equal(outgoing.parentElement, null);
  assert.equal(outgoing.width, 0);
  assert.equal(outgoing.height, 0);
  assert.deepEqual(outgoing.widthWrites, [3840, 0]);
  assert.deepEqual(outgoing.heightWrites, [2160, 0]);
  assert.equal(view.activeTimers(8000).length, 0);

  assert.equal(view.state.cleanup(), true);
  assert.deepEqual(outgoing.widthWrites, [3840, 0]);
  assert.equal(outgoing.removeCalls, 1);
});

test("cleanup releases pending and active outgoing canvases", async () => {
  const pending = boot();
  const [pendingOutgoing] = pending.snapshotCanvases();
  assert.equal(pending.state.cleanup(), true);
  assert.equal(pendingOutgoing.parentElement, null);
  assert.equal(pendingOutgoing.width, 0);
  assert.equal(pendingOutgoing.height, 0);
  assert.deepEqual(pendingOutgoing.widthWrites, [3840, 0]);
  assert.equal(pending.activeTimers(8000).length, 0);

  const active = boot();
  const [activeOutgoing] = active.snapshotCanvases();
  active.completeImage("blob:transition-1");
  const animation = activeOutgoing.animations[0];
  assert.equal(active.state.cleanup(), true);
  assert.equal(activeOutgoing.parentElement, null);
  assert.equal(activeOutgoing.width, 0);
  assert.equal(activeOutgoing.height, 0);
  assert.deepEqual(activeOutgoing.widthWrites, [3840, 0]);
  assert.deepEqual(activeOutgoing.heightWrites, [2160, 0]);
  assert.equal(active.activeTimers(8000).length, 0);

  animation.reject();
  await flushMicrotasks();
  assert.deepEqual(activeOutgoing.widthWrites, [3840, 0]);
  assert.equal(activeOutgoing.removeCalls, 1);
});

test("a stale timeout callback cannot remove a replacement transition", async () => {
  const view = boot({ cancelRejects: false });
  const [original] = view.snapshotCanvases();
  const oldTimer = view.activeTimers(8000)[0];
  assert.ok(oldTimer);
  view.completeImage("blob:transition-1");
  const oldAnimation = original.animations[0];

  view.root.setAttribute("data-theme", "dark");
  view.state.ensure({ root: true });
  view.completeImage("blob:transition-2");
  const [, replacement] = view.snapshotCanvases();
  assert.ok(replacement, "dark companion switch must create a new outgoing canvas");
  assert.equal(original.width, 0);
  assert.equal(original.height, 0);
  assert.deepEqual(original.widthWrites, [3840, 0]);
  assert.deepEqual(original.heightWrites, [2160, 0]);
  assert.equal(original.removeCalls, 1);
  assert.equal(replacement.width, 3840);
  assert.equal(replacement.height, 2160);
  assert.equal(replacement.parentElement, view.body);
  assert.equal(replacement.animations.length, 1);
  const newTimers = view.activeTimers(8000);
  assert.equal(newTimers.length, 1, "switch must arm a timeout for the replacement transition");
  const newTimer = newTimers[0];
  assert.notEqual(newTimer.id, oldTimer.id);

  oldTimer.callback();
  assert.equal(replacement.parentElement, view.body);
  assert.equal(replacement.width, 3840);
  assert.equal(replacement.height, 2160);
  assert.equal(view.timers.has(newTimer.id), true, "stale timeout must not clear the new timer");
  assert.deepEqual(original.widthWrites, [3840, 0], "stale timeout must not reset the old canvas twice");
  assert.equal(original.removeCalls, 1);

  oldAnimation.finish();
  await flushMicrotasks();
  assert.equal(replacement.parentElement, view.body);
  assert.equal(replacement.width, 3840);
  assert.equal(replacement.height, 2160);
  assert.equal(view.timers.has(newTimer.id), true, "stale animation callback must not clear the new timer");
  assert.deepEqual(original.widthWrites, [3840, 0]);
  assert.equal(original.removeCalls, 1);

  newTimer.callback();
  assert.equal(replacement.parentElement, null);
  assert.equal(replacement.width, 0);
  assert.equal(replacement.height, 0);
  assert.deepEqual(replacement.widthWrites, [3840, 0]);
  assert.deepEqual(replacement.heightWrites, [2160, 0]);
  assert.equal(view.activeTimers(8000).length, 0);
  assert.equal(view.state.cleanup(), true);
  assert.deepEqual(replacement.widthWrites, [3840, 0]);
  assert.equal(replacement.removeCalls, 1);
});

test("a stale canceled animation cannot remove a replacement transition", async () => {
  const view = boot();
  const [original] = view.snapshotCanvases();
  view.completeImage("blob:transition-1");
  const oldAnimation = original.animations[0];

  view.root.setAttribute("data-theme", "dark");
  view.state.ensure({ root: true });
  view.completeImage("blob:transition-2");
  const [, replacement] = view.snapshotCanvases();
  assert.ok(replacement);
  const newTimer = view.activeTimers(8000)[0];
  assert.ok(newTimer);

  oldAnimation.cancel();
  await flushMicrotasks();
  assert.equal(replacement.parentElement, view.body);
  assert.equal(replacement.width, 3840);
  assert.equal(replacement.height, 2160);
  assert.equal(view.timers.has(newTimer.id), true);
  assert.equal(view.state.cleanup(), true);
});

test("the 8s timeout releases the canvas and a duplicate callback is inert", async () => {
  const view = boot();
  const [outgoing] = view.snapshotCanvases();
  const timer = view.activeTimers(8000)[0];
  assert.ok(timer);

  timer.callback();
  assert.equal(outgoing.parentElement, null);
  assert.equal(outgoing.width, 0);
  assert.equal(outgoing.height, 0);
  assert.deepEqual(outgoing.widthWrites, [3840, 0]);
  assert.deepEqual(outgoing.heightWrites, [2160, 0]);
  assert.equal(view.activeTimers(8000).length, 0);

  timer.callback();
  assert.deepEqual(outgoing.widthWrites, [3840, 0]);
  assert.equal(outgoing.removeCalls, 1);
  assert.equal(view.state.cleanup(), true);
  assert.deepEqual(outgoing.widthWrites, [3840, 0]);
  assert.equal(outgoing.removeCalls, 1);
});
