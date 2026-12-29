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
          getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4).fill(255) }; },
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
          addEventListener(type, listener) { node["on" + type] = listener; },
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

function compileRuntime(source, theme, selectors = [], art = BASE_ART) {
  const replacements = {
    __DREAM_SKIN_SELECTORS_JSON__: JSON.stringify({ schema: "codex-dream-skin-selectors/1", selectors, stableTestids: [] }),
    __DREAM_SKIN_COMPAT_OVERRIDES_JSON__: "{}",
    __DREAM_SKIN_CSS_PREDICATES_JSON__: "[]",
    __DREAM_SKIN_VERSION_JSON__: JSON.stringify("test"),
    __DREAM_SKIN_STYLE_REVISION_JSON__: JSON.stringify("test-style"),
    __DREAM_SKIN_PAYLOAD_REVISION_JSON__: JSON.stringify("test-payload"),
    __DREAM_SKIN_CSS_JSON__: JSON.stringify(""),
    __DREAM_SKIN_ART_JSON__: JSON.stringify(art),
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

test("the glass sample follows the visible crop and resamples once after resize", () => {
  const view = makeFixture();
  const listeners = new Map();
  Object.assign(view.window, {
    innerWidth: 1600, innerHeight: 900,
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
  });
  const theme = { ...THEME, darkCompanion: null, wallpaperFraming: {mode:"cover", zoom:2, x:1, y:0} };
  vm.runInNewContext(compileRuntime(runtimeSource, theme), view.context);
  const image = view.completeImage("blob:transition-1");
  const samples = () => view.canvases.filter(c => c.width === 24).flatMap(c => c.draws);
  assert.deepEqual(samples(), [[image, 1920, 0, 1920, 1080, 0, 0, 24, 16]]);
  view.window.innerWidth = 900;
  listeners.get("resize")();
  listeners.get("resize")();
  assert.equal(view.activeTimers(200).length, 1);
  view.activeTimers(200)[0].callback();
  assert.deepEqual(samples()[1], [image, 2760, 0, 1080, 1080, 0, 0, 24, 16]);
  listeners.get("resize")();
  view.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  assert.equal(listeners.has("resize"), false);
  assert.equal(view.activeTimers(200).length, 0);
});

test("a decoded poster retires the prior still through the normal crossfade", async () => {
  const view = makeFixture();
  view.document.querySelector = s => s === "main" ? view.body : null;
  const create = view.document.createElement;
  const art = "data:image/jpeg;base64,AA==";
  view.document.createElement = tag => {
    const node = create(tag);
    if (tag === "canvas") node.toDataURL = () => art;
    return node;
  };
  const media = { type:"video", transport:"poster", mime:"video/mp4", size:4 };
  vm.runInNewContext(compileRuntime(runtimeSource, { ...THEME, media, darkCompanion:null }, [
    { key:"shell-main", selector:"main" },
  ], null), view.context);
  const state = view.window.__CODEX_DREAM_SKIN_STATE__;
  const [outgoing] = view.snapshotCanvases();
  assert.equal(state.installVideoBlob(new Blob(["data"], {type:media.mime})), true);
  const player = view.document.getElementById("codex-dream-skin-media");
  Object.assign(player, { isConnected:true, readyState:4, videoWidth:320, videoHeight:180 });
  player.onseeked();
  assert.equal(state.posterArtUrl, art);
  assert.equal(outgoing.animations.length, 0);
  view.completeImage(art);
  assert.equal(outgoing.animations.length, 1);
  outgoing.animations[0].finish();
  await flushMicrotasks();
  assert.equal(view.activeTimers(8000).length, 0);
  assert.equal(outgoing.parentElement, null);
  state.cleanup();
});

function videoFixture(createImageBitmap) {
  const view = makeFixture();
  view.window.createImageBitmap = createImageBitmap;
  view.document.querySelector = (s) => s === "main" ? view.body : null;
  const theme = { ...THEME, media: { type: "video", opacity: 0.72 }, darkCompanion: null };
  vm.runInNewContext(compileRuntime(runtimeSource, theme, [
    { key: "shell-main", selector: "main" },
  ]), view.context);
  const video = view.document.getElementById("codex-dream-skin-media");
  assert.ok(video);
  Object.assign(video, {videoWidth: 1920, videoHeight: 1080, readyState: 4});
  video.onplaying();
  return view;
}

test("video tint resizes only the sampling copy, closing all three bitmaps", async () => {
  const sizes = [];
  let closed = 0;
  const view = videoFixture(async (video, options) => {
    sizes.push([video.videoWidth, video.videoHeight, options.resizeWidth, options.resizeHeight]);
    return { close() { closed++; } };
  });
  for (let i = 0; i < 2; i++) {
    await flushMicrotasks();
    const [timer] = view.activeTimers(780);
    view.timers.delete(timer.id);
    timer.callback();
  }
  await flushMicrotasks();
  assert.deepEqual(sizes, Array(3).fill([1920, 1080, 24, 16]));
  assert.equal(closed, 3);
  assert.equal(view.root.getAttribute("data-dream-glass"), "ready");
  assert.equal(view.root.style.getPropertyValue("--dream-tint-side"), "#fcfcfc");
  assert.equal(view.canvases.filter(c => c.width === 24).length, 1);
});

test("pending video tint does not survive cleanup, even on a late bitmap", async () => {
  let finish;
  let closed = 0;
  const view = videoFixture(() => new Promise(resolve => { finish = resolve; }));
  const original = view.window.__CODEX_DREAM_SKIN_STATE__;
  original.cleanup();
  view.window.__CODEX_DREAM_SKIN_STATE__ = original; // heartbeat revival
  finish({ close() { closed++; } });
  await flushMicrotasks();
  assert.equal(closed, 1);
  assert.equal(view.activeTimers(780).length, 0);
  assert.equal(view.root.getAttribute("data-dream-glass"), null);
});

test("video tint can draw directly if a client rejects bitmap resizing", async () => {
  const view = videoFixture(async () => { throw Error("unsupported"); });
  await flushMicrotasks();
  const tile = view.canvases.find(c => c.width === 24);
  assert.equal(tile.draws[0][0].tagName, "VIDEO");
  assert.equal(view.activeTimers(780).length, 1);
});

test("freeze video before the old decoder is unloaded", () => {
  const view = makeFixture();
  const video = view.document.createElement("video");
  Object.assign(video, { id: "codex-dream-skin-media", readyState: 4,
    videoWidth: 1920, videoHeight: 1080, src: "blob:local" });
  view.body.appendChild(video);
  const previous = view.window.__CODEX_DREAM_SKIN_STATE__;
  previous.mediaUrl = video.src;
  previous.cleanup = () => {
    assert.equal(view.document.getElementById(video.id), video);
    assert.equal(view.snapshotCanvases()[0].draws[0][0], video);
    video.remove();
  };
  vm.runInNewContext(compileRuntime(runtimeSource, THEME), view.context);
  assert.equal(video.parentElement, null);
  assert.equal(view.snapshotCanvases()[0].width, 1920);
});

test("the detached wallpaper image can fade without a second decoded surface", async () => {
  const view = makeFixture();
  const image = view.document.createElement("img");
  Object.assign(image, {tagName: "IMG", naturalWidth: 1920, naturalHeight: 1080,
    src: "blob:art", complete: true, animate: view.document.createElement("canvas").animate});
  image.setAttribute("src", image.src);
  view.window.__CODEX_DREAM_SKIN_STATE__.decodedArt = image;
  view.window.__CODEX_DREAM_SKIN_STATE__.stillArtUrls = new Set([image.src]);
  vm.runInNewContext(compileRuntime(runtimeSource, THEME), view.context);
  assert.equal(view.snapshotCanvases().length, 0);
  assert.equal(image.parentElement, view.body);
  assert.equal(image.style.objectFit, "contain");
  view.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  assert.equal(image.parentElement, null);
  assert.equal(image.getAttribute("src"), null);
});

test("animated or unclassified image sources still freeze a full frame", () => {
  const view = makeFixture();
  Object.assign(view.previousArt, {tagName: "IMG", complete: true, src: "blob:unknown"});
  view.window.__CODEX_DREAM_SKIN_STATE__.stillArtUrls = new Set();
  vm.runInNewContext(compileRuntime(runtimeSource, THEME), view.context);
  assert.equal(view.snapshotCanvases()[0].draws[0][0], view.previousArt);
});

test("a video snapshot must match the active install, media size and MIME", () => {
  const view = makeFixture();
  const theme = { ...THEME, darkCompanion: null, media: {type: "video", mime: "video/mp4", size: 4} };
  vm.runInNewContext(compileRuntime(runtimeSource, theme), view.context);
  const state = view.window.__CODEX_DREAM_SKIN_STATE__;
  const valid = new Blob(["data"], {type: "video/mp4"});
  assert.equal(state.installVideoBlob({type: valid.type, size: 4}), false);
  assert.equal(state.installVideoBlob(new Blob(["x"], {type: valid.type})), false);
  assert.equal(state.installVideoBlob(new Blob(["data"], {type: "video/webm"})), false);
  assert.equal(state.mediaUrl, null);
  assert.equal(state.installVideoBlob(valid), true);
  assert.ok(state.mediaUrl.startsWith("blob:"));
  state.cleanup();
  assert.equal(state.installVideoBlob(valid), false);
});

test("a still fading into another theme keeps its zoomed crop and original focal point", () => {
  const view = makeFixture();
  const crop = "inset(37.5% 37.5% 12.5% 12.5%)";
  view.root.style.setProperty("--dream-wallpaper-view-box",crop);
  view.context.getComputedStyle = () => ({
    backgroundSize: "1920px auto", backgroundPosition: "25% 75%", objectViewBox: "none",
  });
  vm.runInNewContext(compileRuntime(runtimeSource, THEME), view.context);
  const [layer] = view.snapshotCanvases();
  assert.equal(layer.style.objectViewBox, crop);
  assert.equal(layer.style.objectPosition, "25% 75%");
  assert.equal(layer.style.objectFit, "cover");
  assert.equal(layer.style.opacity, "0.72");
});

test("interrupted tint restarts once on reveal, then stays frozen", async () => {
  let reads = 0;
  const view = videoFixture(async () => { reads++; return { close() {} }; });
  const state = view.window.__CODEX_DREAM_SKIN_STATE__;
  await flushMicrotasks();
  assert.equal(view.activeTimers(780).length, 1);
  state.setWallpaperReveal(0);
  assert.equal(view.activeTimers(780).length, 0);
  state.setWallpaperReveal(0.72);
  state.setWallpaperReveal(0.74);
  for (let i = 0; i < 2; i++) {
    await flushMicrotasks();
    const [timer] = view.activeTimers(780);
    assert.ok(timer);
    view.timers.delete(timer.id);
    timer.callback();
  }
  await flushMicrotasks();
  assert.equal(view.root.getAttribute("data-dream-glass"), "ready");
  state.setWallpaperReveal(0);
  state.setWallpaperReveal(1);
  assert.equal(reads,4);
  assert.equal(view.activeTimers(780).length, 0);
});

for (const mime of ["video/mp4","video/webm"]) {
  test("status polls leave a healthy 20-second held frame playing: " + mime, async () => {
    const view = makeFixture();
    let clock = 1, reads = 0;
    view.context.Date = class extends Date { static now() { return clock; } };
    view.context.performance.now = () => clock;
    view.context.VideoDecoder = class {};
    view.document.querySelector = s => s === "main" ? view.body : null;
    const theme = {...THEME, darkCompanion:null, media:{type:"video", mime, size:4}};
    vm.runInNewContext(compileRuntime(runtimeSource, theme, [
      {key:"shell-main", selector:"main"},
    ]), view.context);
    const state = view.window.__CODEX_DREAM_SKIN_STATE__;
    const blob = new Blob(["data"],{type:mime});
    blob.slice = () => { reads++; throw Error("unexpected recovery"); };
    assert.ok(state.installVideoBlob(blob));
    const video = view.document.getElementById("codex-dream-skin-media");
    video.readyState = 4;
    video.getVideoPlaybackQuality = () => ({totalVideoFrames:1, droppedVideoFrames:0});
    for (let i = 1; i < 6; i++) {
      clock = 3500*i;
      video.currentTime = clock/1000;
      state.ensure();
      assert.equal(state.playbackStatus().state, "playing");
      await flushMicrotasks();
      assert.equal(video.paused, false);
      assert.equal(state.recoveredFrame(), null);
      assert.equal(reads, 0);
    }
    assert.equal(view.document.getElementById(video.id), video);
    state.cleanup();
  });
}

test("file video with no artwork does not launch an image request or analysis timeout", () => {
  const view = makeFixture();
  const theme = {...THEME, artKey: "video-no-art", darkCompanion: null, media: {type: "video", opacity: 0.58}};
  vm.runInNewContext(compileRuntime(runtimeSource, theme, [], ""), view.context);
  const state = view.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(view.images.length, 0);
  assert.equal(state.metrics.analysisRuns, 0);
  assert.equal(view.activeTimers(6000).length, 0);
  state.cleanup();
});

test("only mutations confined to the outgoing layer skip a route scan", () => {
  const view = makeFixture();
  view.context.MutationObserver = class {
    constructor(callback) { this.callback = callback; }
    observe() {}
    disconnect() {}
  };
  vm.runInNewContext(compileRuntime(runtimeSource, THEME), view.context);
  const state = view.window.__CODEX_DREAM_SKIN_STATE__;
  const [outgoing] = view.snapshotCanvases();
  const record = {type: "childList", target: view.body, addedNodes: [], removedNodes: [outgoing]};
  state.partObserver.callback([record]);
  assert.equal(view.activeTimers(80).length, 0);
  state.partObserver.callback([{...record, addedNodes: [makeNode("main")]}]);
  assert.equal(view.activeTimers(80).length, 1);
  state.cleanup();
});
