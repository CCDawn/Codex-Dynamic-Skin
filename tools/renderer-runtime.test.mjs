import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

function styleDeclaration() {
  const values = new Map();
  const priorities = new Map();
  return {
    priorities, values,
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

function classList(initial) {
  const values = new Set(initial);
  const writes = [];
  return {
    values,
    writes,
    contains(value) { return values.has(value); },
    add(...names) { writes.push(["add", ...names]); names.forEach((name) => values.add(name)); },
    remove(...names) { writes.push(["remove", ...names]); names.forEach((name) => values.delete(name)); },
    toggle(name, enabled) { writes.push(["toggle", name, enabled]); if (enabled) values.add(name); else values.delete(name); },
  };
}

function makeFixture({
  nativeAppearance = "dark", settings = false, settingsPanel = false, adopted = true,
  generic = false, genericComposer = true, genericHome = false, genericSearch = false,
  modernMessages = false, modernComposerLayout = false, cachedPages = false,
  pathname = "/index.html", initialRoute = "",
  // #16 contracts: simulate anchors going away the way a Codex update does —
  // headerMissing models the 26.1117 top bar (decorative), shellMissing a
  // required L1 anchor.
  headerMissing = false, shellMissing = false,
  reducedMotion = false, hidden = false, visibilityState = hidden ? "hidden" : "visible",
  hardwareConcurrency = 8, deviceMemory = 8, saveData = false, navigatorAvailable = true,
} = {}) {
  const attrs = new Map();
  const rootStyle = styleDeclaration();
  const rootClasses = classList([nativeAppearance === "dark" ? "electron-dark" : "electron-light"]);
  const nodes = new Map();
  const domNodes = new Set();
  const selectorNodes = new Map();
  const observers = [];
  const timers = new Map();
  const intervals = new Map();
  const listeners = new Map();
  const listenerCallbacks = new Map();
  const mediaQueries = new Map();
  const frames = new Map();
  const frameActivity = { requested: 0, cancelled: 0 };
  const revoked = [];
  let nextId = 0;
  let nextBlob = 0;
  const eventTarget = (prefix) => ({
    addEventListener(type, callback) {
      const key = `${prefix}:${type}`;
      if (!listenerCallbacks.has(key)) listenerCallbacks.set(key, new Set());
      listenerCallbacks.get(key).add(callback);
      listeners.set(key, callback);
    },
    removeEventListener(type, callback) {
      const key = `${prefix}:${type}`;
      const callbacks = listenerCallbacks.get(key);
      callbacks?.delete(callback);
      if (!callbacks?.size) {
        listenerCallbacks.delete(key);
        listeners.delete(key);
      } else {
        listeners.set(key, [...callbacks].at(-1));
      }
    },
    dispatchEvent(event) {
      for (const callback of [...(listenerCallbacks.get(`${prefix}:${event.type}`) || [])]) {
        callback(event);
      }
      return true;
    },
  });
  const listenerCount = (key) => key
    ? listenerCallbacks.get(key)?.size || 0
    : [...listenerCallbacks.values()].reduce((total, callbacks) => total + callbacks.size, 0);
  const requestAnimationFrame = (callback) => {
    frameActivity.requested += 1;
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  };
  const cancelAnimationFrame = (id) => {
    frameActivity.cancelled += 1;
    frames.delete(id);
  };
  const attributesFor = (values) => [...values].map(([name, value]) => ({ name, value }));
  const makeDomNode = (name, parentElement = null, values = new Map(), matchedSelectors = []) => {
    const selectorMatches = new Set(matchedSelectors);
    const node = {
      name,
      parentElement,
      style: styleDeclaration(),
      get attributes() { return attributesFor(values); },
      getAttribute(attribute) { return values.get(attribute) ?? null; },
      hasAttribute(attribute) { return values.has(attribute); },
      setAttribute(attribute, value) { values.set(attribute, String(value)); },
      removeAttribute(attribute) { values.delete(attribute); },
      appendChild(child) {
        child.parentElement = node;
        if (child.id) nodes.set(child.id, child);
        return child;
      },
      matches(selector) {
        if (selector === '[data-app-shell-active-page="false"]') {
          return values.get("data-app-shell-active-page") === "false";
        }
        return selectorMatches.has(selector);
      },
      closest(selector) {
        let current = node;
        while (current) {
          if (current.matches?.(selector)) return current;
          current = current.parentElement;
        }
        return null;
      },
      contains(candidate) {
        let current = candidate;
        while (current) {
          if (current === node) return true;
          current = current.parentElement;
        }
        return false;
      },
      querySelector(selector) {
        return [...domNodes].find((candidate) =>
          candidate !== node && node.contains(candidate) && candidate.matches?.(selector),
        ) || null;
      },
    };
    domNodes.add(node);
    return node;
  };
  const root = makeDomNode("root", null, attrs);
  root.classList = rootClasses;
  root.style = rootStyle;
  root.appendChild = (node) => {
    node.parentElement = root;
    if (node.id) nodes.set(node.id, node);
    return node;
  };
  const body = makeDomNode("body", root);
  body.appendChild = (node) => {
    node.parentElement = body;
    if (node.id) nodes.set(node.id, node);
    return node;
  };
  const register = (selector, node) => {
    const current = selectorNodes.get(selector) || [];
    current.push(node);
    selectorNodes.set(selector, current);
  };
  const partFixtures = {};
  if (!settings && !settingsPanel && generic) {
    const mainSelector = 'main, [role="main"]';
    const inputSelector = 'textarea, [contenteditable="true"], [role="textbox"]';
    const sidebarSelector = 'aside, nav[aria-label]';
    const composerSelector = '[data-testid*="composer" i], [data-testid*="prompt" i], ' +
      '[class*="composer" i], [class*="prompt" i]';
    const composerLayoutRootSelector = '[class*="ComposerLayoutRoot"]';
    const overlaySelector = '[role="dialog"], [aria-modal="true"]';
    partFixtures.shell = makeDomNode("generic-shell", body);
    partFixtures.sidebar = makeDomNode("generic-sidebar", partFixtures.shell, new Map(), [sidebarSelector]);
    partFixtures.main = makeDomNode("generic-main", partFixtures.shell, new Map(), [mainSelector]);
    if (genericComposer) {
      partFixtures.composer = makeDomNode(
        "generic-composer", partFixtures.main, new Map(),
        [modernComposerLayout ? composerLayoutRootSelector : composerSelector],
      );
      const inputParent = modernComposerLayout
        ? (partFixtures.composerFooter = makeDomNode(
          "generic-composer-footer", partFixtures.composer, new Map(), [composerSelector],
        ))
        : partFixtures.composer;
      partFixtures.input = makeDomNode("generic-input", inputParent, new Map(), [inputSelector]);
    }
    partFixtures.unrelatedAside = makeDomNode(
      "generic-content-aside", partFixtures.main, new Map(), [sidebarSelector],
    );
    partFixtures.dialog = makeDomNode("generic-dialog", partFixtures.main, new Map(), [overlaySelector]);
    partFixtures.dialogInput = makeDomNode(
      "generic-dialog-input", partFixtures.dialog, new Map(), [inputSelector],
    );
    if (genericSearch) {
      partFixtures.searchForm = makeDomNode("generic-search-form", partFixtures.main, new Map(), ["form"]);
      partFixtures.searchInput = makeDomNode(
        "generic-search-input", partFixtures.searchForm, new Map(), [inputSelector],
      );
    }
    register(mainSelector, partFixtures.main);
    if (genericSearch) register(inputSelector, partFixtures.searchInput);
    if (genericComposer) register(inputSelector, partFixtures.input);
    register(inputSelector, partFixtures.dialogInput);
    register(sidebarSelector, partFixtures.sidebar);
    register(sidebarSelector, partFixtures.unrelatedAside);
    if (genericHome) {
      partFixtures.homeIcon = makeDomNode("generic-home-icon", partFixtures.main);
      register('[data-testid="home-icon"]', partFixtures.homeIcon);
      register('[role="main"]:has([data-testid="home-icon"])', partFixtures.main);
      register('[role="main"]', partFixtures.main);
    }
  } else if (!settings && !settingsPanel) {
    partFixtures.sidebar = makeDomNode("sidebar", body);
    partFixtures.main = makeDomNode("main", body);
    partFixtures.header = makeDomNode("header", body);
    partFixtures.home = makeDomNode("home", partFixtures.main);
    partFixtures.homeHero = makeDomNode("home-hero", partFixtures.home);
    partFixtures.homeIcon = makeDomNode("home-icon", partFixtures.homeHero);
    partFixtures.projectList = makeDomNode("project-list", partFixtures.home);
    partFixtures.thread = makeDomNode("thread", partFixtures.main);
    partFixtures.legacyMessage = makeDomNode("legacy-message", partFixtures.thread);
    partFixtures.userMessage = makeDomNode(
      "user-message", partFixtures.thread,
      new Map([["data-local-conversation-user-anchor", "true"]]),
    );
    partFixtures.userMessageBubble = makeDomNode(
      "user-message-bubble", partFixtures.userMessage, new Map(),
      ['[class*="max-w-"][class*="rounded-2xl"][class*="text-start"]'],
    );
    partFixtures.assistantMessage = makeDomNode(
      "assistant-message", partFixtures.thread,
      new Map([["data-local-conversation-final-assistant", "true"]]),
    );
    partFixtures.composer = makeDomNode("composer", partFixtures.main);
    partFixtures.composerToolbar = makeDomNode("composer-toolbar", partFixtures.composer);
    register("aside.app-shell-left-panel", partFixtures.sidebar);
    if (!shellMissing) {
      register("main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"])", partFixtures.main);
    }
    if (!headerMissing) {
      register("header:is(.app-header-tint, [data-app-shell-header-edge-scroll], [class*=\"_Header_\"], .h-toolbar, .draggable)", partFixtures.header);
    }
    register('[data-testid="home-icon"]', partFixtures.homeIcon);
    register('[data-feature="game-source"]', partFixtures.homeHero);
    register('[role="main"]:has([data-testid="home-icon"])', partFixtures.home);
    register('[role="main"]', partFixtures.home);
    register(".group\\/project-selector", partFixtures.projectList);
    register(".thread-scroll-container", partFixtures.thread);
    const messageSelector =
      ':is([data-message-author-role], [data-local-conversation-user-anchor], [data-local-conversation-final-assistant])';
    register(messageSelector, partFixtures.legacyMessage);
    if (modernMessages) {
      register(messageSelector, partFixtures.userMessage);
      register(messageSelector, partFixtures.assistantMessage);
    }
    register(':is(.composer-surface-chrome, [class*="ComposerLayoutRoot"], [data-composer-surface-variant][data-composer-radius-variant])', partFixtures.composer);
    register(':is(.composer-surface-chrome [class*="_footer_"], [class*="ComposerLayoutRoot"] [class*="ComposerLayoutFooter"], [data-composer-surface-variant][data-composer-radius-variant] :is([data-composer-footer-responsive], [class*="ComposerLayoutFooter"], [class*="_footer_"]))', partFixtures.composerToolbar);
  }
  if (cachedPages) {
    const page = (name, active) => makeDomNode(name, body,
      new Map([["data-app-shell-active-page", String(active)]]));
    partFixtures.homePage = page("cached-home-page", false);
    partFixtures.threadPage = page("active-thread-page", true);
    partFixtures.settingsPage = page("cached-settings-page", false);
    partFixtures.main.parentElement = partFixtures.homePage;
    partFixtures.header.parentElement = partFixtures.main;
    for (const key of ["main", "header", "composer", "composerToolbar"]) {
      const original = partFixtures[key];
      const parent = key === "main" ? partFixtures.threadPage
        : key === "composerToolbar" ? partFixtures.activeComposer : partFixtures.activeMain;
      const active = makeDomNode(`active-${key}`, parent);
      partFixtures[`active${key[0].toUpperCase()}${key.slice(1)}`] = active;
      for (const [selector, candidates] of selectorNodes) {
        if (candidates.includes(original)) register(selector, active);
      }
    }
    partFixtures.thread.parentElement = partFixtures.activeMain;
    register(".thread-scroll-container[data-app-action-timeline-scroll]", partFixtures.thread);
    partFixtures.themePreview = makeDomNode("cached-theme-preview", partFixtures.settingsPage);
    register('[data-testid="theme-preview"]', partFixtures.themePreview);
    // The skin intentionally hides this icon; its semantic presence still
    // identifies an active Home and must not require a visible icon box.
    partFixtures.homeIcon.style.setProperty("display", "none");
    partFixtures.homeIcon.checkVisibility = () => false;
    partFixtures.homeIcon.getBoundingClientRect = () => ({ width: 0, height: 0 });
  }
  if (settingsPanel) register('[data-settings-panel-slug="general-settings"]',
    makeDomNode("settings:general-settings", body));
  if (settings) {
    for (const selector of ['input[name="appearance-theme"]', '[data-testid="theme-preview"]']) {
      register(selector, makeDomNode(`settings:${selector}`, body));
    }
  }
  const makeStyleNode = () => {
    const node = {
      id: "",
      textContent: "",
      parentElement: null,
      dataset: {},
      remove() { if (node.id) nodes.delete(node.id); node.parentElement = null; },
    };
    return node;
  };
  const videoElements = [];
  const canvasElements = [];
  // A DOM-ish HTMLMediaElement: enough surface for the poster transport to
  // attach listeners, seek, capture a frame and reclaim the element, with
  // readyState and media events driven explicitly by each scenario.
  const makeVideoElement = () => {
    const node = makeDomNode("video");
    const mediaListeners = new Map();
    Object.defineProperty(node, "isConnected", { get: () => Boolean(node.parentElement) });
    const inheritedRemoveAttribute = node.removeAttribute;
    Object.assign(node, {
      tagName: "video",
      autoplay: false,
      controls: false,
      loop: false,
      muted: false,
      defaultMuted: false,
      playsInline: false,
      preload: "",
      playbackRate: 1,
      paused: true,
      readyState: 0,
      currentTime: 0,
      duration: 30,
      videoWidth: 320,
      videoHeight: 180,
      src: "",
      loadCount: 0,
      addEventListener(type, callback) {
        const current = mediaListeners.get(type) || [];
        current.push(callback);
        mediaListeners.set(type, current);
      },
      removeEventListener(type, callback) {
        mediaListeners.set(type, (mediaListeners.get(type) || [])
          .filter((item) => item !== callback));
      },
      emit(type) {
        for (const callback of [...(mediaListeners.get(type) || [])]) callback();
      },
      pause() { node.paused = true; },
      play() { node.paused = false; return Promise.resolve(); },
      load() { node.readyState = 0; node.loadCount += 1; },
      removeAttribute(attribute) {
        inheritedRemoveAttribute(attribute);
        // Mirror the DOM: clearing the src attribute empties the property, so
        // stop-then-restart flows observe the same element state as a browser.
        if (attribute === "src") node.src = "";
      },
      remove() { if (node.id) nodes.delete(node.id); node.parentElement = null; },
    });
    videoElements.push(node);
    return node;
  };
  const makeCanvasElement = () => {
    const node = {
      width: 0,
      height: 0,
      captured: null,
      encoded: null,
      getContext(type) {
        node.contextType = type;
        return {
          drawImage(source, x, y, width, height) {
            node.captured = { source, x, y, width, height };
          },
        };
      },
      toDataURL(mime, quality) {
        node.encoded = { mime, quality, width: node.width, height: node.height };
        return "data:image/jpeg;base64,cG9zdGVyLWZyYW1l";
      },
    };
    canvasElements.push(node);
    return node;
  };
  const document = {
    ...eventTarget("document"),
    documentElement: root,
    head: root,
    body,
    hidden,
    visibilityState,
    adoptedStyleSheets: adopted ? [] : undefined,
    createElement(tag) {
      if (tag === "style") return makeStyleNode();
      if (tag === "video") return makeVideoElement();
      if (tag === "canvas") return makeCanvasElement();
      return { tagName: tag };
    },
    getElementById(id) { return nodes.get(id) || null; },
    querySelector(selector) {
      return (selectorNodes.get(selector) || [])[0] || null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-ds-part]") {
        return [...domNodes].filter((node) => node.getAttribute?.("data-ds-part") !== null);
      }
      return [...(selectorNodes.get(selector) || [])];
    },
  };
  const navigation = eventTarget("navigation");
  class MockMutationObserver {
    constructor(callback) { this.callback = callback; this.options = null; this.observations = []; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; this.observations.push({ target, options }); }
    disconnect() { this.disconnected = true; }
  }
  class MockSheet {
    replaceSync(text) { this.text = text; }
  }
  const window = {
    ...eventTarget("window"),
    navigation,
    navigator: navigatorAvailable ? {
      hardwareConcurrency,
      deviceMemory,
      connection: { saveData, ...eventTarget("connection") },
    } : undefined,
    matchMedia(query) {
      if (!mediaQueries.has(query)) {
        mediaQueries.set(query, {
          ...eventTarget(`media:${query}`),
          media: query,
          matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotion
            : query === "(prefers-color-scheme: dark)" ? nativeAppearance === "dark" : false,
        });
      }
      return mediaQueries.get(query);
    },
    requestAnimationFrame,
    cancelAnimationFrame,
  };
  const context = {
    window,
    document,
    location: {
      protocol: "app:",
      pathname,
      search: initialRoute ? `?initialRoute=${encodeURIComponent(initialRoute)}` : "",
    },
    MutationObserver: MockMutationObserver,
    CSSStyleSheet: adopted ? MockSheet : undefined,
    Blob,
    Uint8Array,
    atob,
    URL: {
      createObjectURL() { nextBlob += 1; return `blob:fixture-${nextBlob}`; },
      revokeObjectURL(value) { revoked.push(value); },
    },
    URLSearchParams,
    performance: { now: () => 1 },
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback, delay) { const id = ++nextId; intervals.set(id, { callback, delay }); return id; },
    clearInterval(id) { intervals.delete(id); },
    requestAnimationFrame,
    cancelAnimationFrame,
    console,
  };
  const payloadFor = (theme = {}, cssText = ".fixture { color: red; }") => {
    const template = fixture.template;
    // The established fixtures exercise the complete reskin, so they pin
    // ui:"full" explicitly; the renderer default is "wallpaper-only".
    return template
      .replace("__DREAM_SKIN_CSS_JSON__", JSON.stringify(cssText))
      .replace("__DREAM_SKIN_ART_JSON__", JSON.stringify("data:image/png;base64,AA=="))
      .replace("__DREAM_SKIN_THEME_JSON__", JSON.stringify({ id: "fixture", appearance: "auto", ui: "full", ...theme }))
      .replace("__DREAM_SKIN_VERSION_JSON__", JSON.stringify("test"))
      .replace("__DREAM_SKIN_STYLE_REVISION_JSON__", JSON.stringify("css-rev"))
      .replace("__DREAM_SKIN_PAYLOAD_REVISION_JSON__", JSON.stringify("payload-rev"));
  };
  const flushTimers = (maximumDelay = Infinity) => {
    for (const [id, timer] of [...timers]) {
      if (timer.delay <= maximumDelay) { timers.delete(id); timer.callback(); }
    }
  };
  const addDynamicMessage = () => {
    const messageSelector = [...selectorNodes.keys()].find((selector) =>
      selector.includes("data-message-author-role"),
    ) || '[data-message-author-role]';
    const node = makeDomNode(`message-${(selectorNodes.get(messageSelector) || []).length + 1}`, partFixtures.thread || body);
    register(messageSelector, node);
    return node;
  };
  return {
    addDynamicMessage, attrs, canvasElements, context, document, domNodes, flushTimers,
    frameActivity, frames, intervals, listenerCount, listeners, mediaQueries,
    nodes, observers, partFixtures, payloadFor, revoked, root,
    rootClasses, rootStyle, timers, videoElements, window,
  };
}

function unscopedCssRules(css) {
  const rules = [];
  let start = 0;
  let quote = null;
  let index = 0;
  while (index < css.length) {
    if (!quote && css.startsWith("/*", index)) {
      const end = css.indexOf("*/", index + 2);
      index = end < 0 ? css.length : end + 2;
      continue;
    }
    const character = css[index];
    if (quote) {
      if (character === "\\") index += 2;
      else { if (character === quote) quote = null; index += 1; }
      continue;
    }
    if (character === "\"" || character === "'") { quote = character; index += 1; continue; }
    if (character === "{") {
      const prelude = css.slice(start, index).trim();
      if (prelude && !prelude.startsWith("@") &&
        !prelude.includes('html[data-dream-skin="active"]') &&
        !prelude.includes(':root[data-dream-skin="active"]')) {
        rules.push(prelude);
      }
      start = index + 1;
    } else if (character === "}") {
      start = index + 1;
    }
    index += 1;
  }
  return rules;
}

function assertAnimationLifecycle(css) {
  const motionQuery = "(prefers-reduced-motion: reduce)";
  const animationListeners = [
    "document:visibilitychange", "window:pagehide", "window:pageshow",
    `media:${motionQuery}:change`, "connection:change",
  ];
  const install = (options = {}, animation = undefined, theme = {}) => {
    const view = makeFixture(options);
    vm.runInNewContext(view.payloadFor({ ...theme, animation }), view.context);
    return view;
  };
  const changeMotionPreference = (view, matches) => {
    const query = view.mediaQueries.get(motionQuery);
    assert.ok(query, "Enabled effects must observe the reduced-motion preference");
    query.matches = matches;
    query.dispatchEvent({ type: "change", matches });
  };
  const changeVisibility = (view, isHidden, state = isHidden ? "hidden" : "visible") => {
    view.document.hidden = isHidden;
    view.document.visibilityState = state;
    view.document.dispatchEvent({ type: "visibilitychange" });
  };
  const assertNoFrameLoop = (view, expectedTimers = []) => {
    assert.equal(view.frameActivity.requested, 0, "Ambient effects must not request JavaScript frames");
    assert.equal(view.frames.size, 0);
    // The fork arms a page-level revival heartbeat (10s, cross-install by
    // design) on top of the 30s renderer safety interval; both are
    // long-interval safety timers, so exclude the heartbeat before counting.
    const nonHeartbeat = [...view.intervals.values()].filter((entry) => entry.delay !== 10000);
    assert.equal(nonHeartbeat.length, 1, "Animation must retain only the existing renderer safety interval");
    assert.equal(nonHeartbeat[0].delay, 30000);
    assert.deepEqual([...view.timers.values()].map(t => t.delay), expectedTimers,
      "Only an explicitly expected one-shot decoder release may be scheduled");
  };
  const assertMotion = (view, expected, expectedTimers = []) => {
    assert.equal(view.attrs.get("data-dream-motion"), expected);
    assertNoFrameLoop(view, expectedTimers);
  };

  const staticView = install();
  assert.equal(staticView.attrs.get("data-dream-animation"), "off");
  assertMotion(staticView, "off");
  const staticArt = staticView.rootStyle.getPropertyValue("--dream-skin-art");
  const staticNodeCount = staticView.domNodes.size;
  const staticListenerCount = staticView.listenerCount();
  assert.ok(staticArt.includes("blob:fixture-1"), "Static themes must retain their wallpaper");
  assert.equal(staticView.mediaQueries.has(motionQuery), false,
    "Static themes do not need animation preference listeners");
  // The fork installs a media-sync document:visibilitychange listener in every
  // install (removed by cleanup), so the static install is the per-key
  // baseline that animation listeners add on top of.
  const baselineListeners = new Map(
    animationListeners.map((key) => [key, staticView.listenerCount(key)]),
  );
  const baselineOf = (key) => baselineListeners.get(key) ?? 0;
  for (const key of animationListeners) assert.equal(staticView.listenerCount(key), baselineOf(key));
  staticView.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  for (const animation of [
    { enabled: false, preset: "aurora", power: "auto" },
    { enabled: "true", preset: "aurora", power: "auto" },
    { enabled: true, preset: "https://example.com/template.html", power: "auto" },
    { enabled: true, preset: "Aurora", power: "auto" },
    { enabled: true, preset: "aurora", power: "high" },
    { enabled: true, preset: "starfield" },
    null,
    "aurora",
  ]) {
    const disabled = install({ reducedMotion: true, saveData: true }, animation);
    assert.equal(disabled.attrs.get("data-dream-animation"), "off",
      "Disabled or unrecognized effects must leave the static image active");
    assertMotion(disabled, "off");
    for (const key of animationListeners) assert.equal(disabled.listenerCount(key), baselineOf(key));
    disabled.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  }

  for (const preset of ["aurora", "starfield"]) {
    const running = install({}, { enabled: true, preset, power: "auto" });
    assert.equal(running.attrs.get("data-dream-animation"), preset);
    assertMotion(running, "running");
    assert.equal(running.rootStyle.getPropertyValue("--dream-skin-art"), staticArt,
      "Enabling atmosphere must preserve the selected wallpaper");
    assert.equal(running.domNodes.size, staticNodeCount,
      "Built-in atmosphere must not replace or add native content nodes");
    for (const key of animationListeners) assert.equal(running.listenerCount(key), baselineOf(key) + 1);
    running.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  }

  const reduced = install({ reducedMotion: true }, { enabled: true, preset: "aurora", power: "auto" });
  assertMotion(reduced, "reduced");
  changeMotionPreference(reduced, false);
  assertMotion(reduced, "running");
  changeMotionPreference(reduced, true);
  assertMotion(reduced, "reduced");
  changeVisibility(reduced, true);
  assertMotion(reduced, "hidden");
  changeMotionPreference(reduced, false);
  assertMotion(reduced, "hidden");
  changeVisibility(reduced, false);
  assertMotion(reduced, "running");
  // Either visibility signal can indicate a minimized/background renderer.
  changeVisibility(reduced, false, "hidden");
  assertMotion(reduced, "hidden");
  changeVisibility(reduced, true, "visible");
  assertMotion(reduced, "hidden");
  changeVisibility(reduced, false);
  assertMotion(reduced, "running");
  reduced.window.dispatchEvent({ type: "pagehide" });
  assertMotion(reduced, "suspended");
  changeVisibility(reduced, false);
  changeMotionPreference(reduced, false);
  reduced.window.navigator.connection.dispatchEvent({ type: "change" });
  assertMotion(reduced, "suspended");
  changeVisibility(reduced, true);
  reduced.window.dispatchEvent({ type: "pageshow" });
  assertMotion(reduced, "hidden");
  changeVisibility(reduced, false);
  assertMotion(reduced, "running");
  reduced.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  const initiallyHidden = install({ hidden: true }, { enabled: true, preset: "starfield", power: "auto" });
  assertMotion(initiallyHidden, "hidden");
  changeVisibility(initiallyHidden, false);
  assertMotion(initiallyHidden, "running");
  initiallyHidden.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  for (const [options, expected] of [
    [{ hardwareConcurrency: 4 }, "low-power"],
    [{ hardwareConcurrency: 2 }, "low-power"],
    [{ deviceMemory: 4 }, "low-power"],
    [{ deviceMemory: 2 }, "low-power"],
    [{ saveData: true }, "low-power"],
    [{ hardwareConcurrency: 0, deviceMemory: 0 }, "running"],
    [{ hardwareConcurrency: 5, deviceMemory: 8 }, "running"],
    [{ navigatorAvailable: false }, "running"],
  ]) {
    const limited = install(options, { enabled: true, preset: "aurora", power: "auto" });
    assertMotion(limited, expected);
    limited.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  }
  const dataSaver = install({ saveData: true }, { enabled: true, preset: "starfield", power: "auto" });
  dataSaver.window.navigator.connection.saveData = false;
  dataSaver.window.navigator.connection.dispatchEvent({ type: "change" });
  assertMotion(dataSaver, "running");
  dataSaver.window.navigator.connection.saveData = true;
  dataSaver.window.navigator.connection.dispatchEvent({ type: "change" });
  assertMotion(dataSaver, "low-power");
  dataSaver.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  const userLow = install({}, { enabled: true, preset: "aurora", power: "low" });
  assertMotion(userLow, "low-power");
  userLow.window.navigator.connection.dispatchEvent({ type: "change" });
  assertMotion(userLow, "low-power");
  changeMotionPreference(userLow, true);
  assertMotion(userLow, "reduced");
  changeMotionPreference(userLow, false);
  assertMotion(userLow, "low-power");
  userLow.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  const customStyle = install({}, { enabled: false });
  const originalSheet = customStyle.document.adoptedStyleSheets[0];
  vm.runInNewContext(customStyle.payloadFor({}, ".fixture { color: cyan; }"), customStyle.context);
  assert.notEqual(customStyle.document.adoptedStyleSheets[0], originalSheet);
  assert.match(customStyle.document.adoptedStyleSheets[0].text, /cyan/);
  customStyle.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  const repeated = install({}, { enabled: true, preset: "aurora", power: "auto" });
  const oldState = repeated.window.__CODEX_DREAM_SKIN_STATE__;
  vm.runInNewContext(repeated.payloadFor({
    animation: { enabled: true, preset: "starfield", power: "auto" },
  }), repeated.context);
  assert.equal(oldState.cleanup(), false, "Stale cleanup must not disable a replacement effect");
  assert.equal(repeated.attrs.get("data-dream-animation"), "starfield");
  assertMotion(repeated, "running");
  for (const key of animationListeners) assert.equal(repeated.listenerCount(key), baselineOf(key) + 1,
    `Repeated injection must retain exactly one ${key} callback`);
  assert.equal(repeated.listenerCount(), staticListenerCount + animationListeners.length);
  changeMotionPreference(repeated, true);
  assertMotion(repeated, "reduced");
  vm.runInNewContext(repeated.payloadFor(), repeated.context);
  assert.equal(repeated.attrs.get("data-dream-animation"), "off");
  assertMotion(repeated, "off");
  for (const key of animationListeners) assert.equal(repeated.listenerCount(key), baselineOf(key));
  assert.equal(repeated.listenerCount(), staticListenerCount);
  vm.runInNewContext(repeated.payloadFor({
    animation: { enabled: true, preset: "aurora", power: "auto" },
  }), repeated.context);
  const replacement = repeated.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(repeated.document.adoptedStyleSheets.length, 1);
  assert.equal(repeated.document.adoptedStyleSheets[0], oldState.styleSheet,
    "Identical CSS should reuse one parsed sheet through rapid theme changes");
  assert.equal(repeated.window.__CODEX_DREAM_SKIN_HEARTBEAT__.state, replacement);

  assert.equal(replacement.cleanup(), true);
  assert.equal(repeated.listenerCount(), 0, "Pause/restore must remove all animation and renderer listeners");
  const remainingIntervals = [...repeated.intervals.values()].filter((entry) => entry.delay !== 10000);
  assert.equal(remainingIntervals.length, 0,
    "Cleanup must clear every install-scoped interval; the page-level heartbeat stays armed but inert");
  assert.equal(repeated.timers.size, 0);
  assert.equal(repeated.document.adoptedStyleSheets.length, 0);
  assert.equal(repeated.attrs.size, 0);
  assert.equal(repeated.rootStyle.values.size, 0);
  assert.equal(repeated.window.__CODEX_DREAM_SKIN_STATE__, undefined);
  changeVisibility(repeated, false);
  repeated.window.dispatchEvent({ type: "pageshow" });
  repeated.window.navigator.connection.dispatchEvent({ type: "change" });
  repeated.mediaQueries.get(motionQuery).dispatchEvent({ type: "change", matches: false });
  assert.equal(repeated.attrs.size, 0, "Events after pause must not recreate motion or skin attributes");

  const ambient = { enabled: true, preset: "aurora", power: "auto" };
  const coveredStatic = install({}, ambient, {
    ui: "wallpaper-only",
    media: { type: "image", opacity: 0 },
  });
  assert.equal(coveredStatic.attrs.get("data-dream-ui"), "wallpaper-only");
  assert.equal(coveredStatic.rootStyle.getPropertyValue("--dream-wallpaper-reveal"), "0.00");
  assert.equal(coveredStatic.rootStyle.getPropertyValue("--dream-wallpaper-cover"), "100%");
  assertMotion(coveredStatic, "covered");
  const coveredState = coveredStatic.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(coveredState.setWallpaperReveal(0.4), 0.4);
  assertMotion(coveredStatic, "running");
  assert.equal(coveredState.setWallpaperReveal(0), 0);
  assertMotion(coveredStatic, "covered");
  changeVisibility(coveredStatic, true);
  assertMotion(coveredStatic, "hidden");
  changeVisibility(coveredStatic, false);
  assertMotion(coveredStatic, "covered");
  coveredState.setWallpaperReveal(0.4);
  changeVisibility(coveredStatic, true);
  assertMotion(coveredStatic, "hidden");
  changeVisibility(coveredStatic, false);
  assertMotion(coveredStatic, "running");
  coveredStatic.window.dispatchEvent({ type: "pagehide" });
  assertMotion(coveredStatic, "suspended");
  coveredStatic.window.dispatchEvent({ type: "pageshow" });
  assertMotion(coveredStatic, "running");
  coveredState.setWallpaperReveal(0);
  assertMotion(coveredStatic, "covered");
  coveredStatic.window.dispatchEvent({ type: "pagehide" });
  assertMotion(coveredStatic, "suspended");
  coveredStatic.window.dispatchEvent({ type: "pageshow" });
  assertMotion(coveredStatic, "covered");
  coveredStatic.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  const fullRevealZero = install({}, ambient, {
    ui: "full",
    media: { type: "image", opacity: 0 },
  });
  assert.equal(fullRevealZero.attrs.get("data-dream-ui"), "full");
  assertMotion(fullRevealZero, "running");
  const fullRevealState = fullRevealZero.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(fullRevealState.setWallpaperReveal(0.4), 0.4);
  assertMotion(fullRevealZero, "running");
  assert.equal(fullRevealState.setWallpaperReveal(0), 0);
  assertMotion(fullRevealZero, "running");
  changeVisibility(fullRevealZero, true);
  assertMotion(fullRevealZero, "hidden");
  changeVisibility(fullRevealZero, false);
  assertMotion(fullRevealZero, "running");
  fullRevealZero.window.__CODEX_DREAM_SKIN_STATE__.cleanup();

  const liveVideo = install({}, ambient, {
    ui: "wallpaper-only",
    media: { type: "video", mime: "video/mp4", size: 11, opacity: 0 },
  });
  const liveVideoState = liveVideo.window.__CODEX_DREAM_SKIN_STATE__;
  const liveVideoElement = liveVideo.videoElements[0];
  assert.ok(liveVideoElement, "Video wallpapers must retain their media element.");
  assert.equal(liveVideoElement.paused, true, "Reveal 0 still pauses video playback.");
  assertMotion(liveVideo, "running");
  const liveVideoBytes = Buffer.from("video-frame");
  assert.equal(liveVideoState.beginMedia({ mime: "video/mp4", size: liveVideoBytes.length }), true);
  assert.equal(liveVideoState.appendMedia(liveVideoBytes.toString("base64")), true);
  assert.equal(liveVideoState.commitMedia(), true);
  assert.equal(liveVideoElement.paused, true, "Video stays paused while reveal remains 0.");
  assert.equal(liveVideoElement.autoplay, false);
  assert.equal(liveVideoElement.src, "", "A hidden file must not be attached to the native decoder.");
  assert.equal(liveVideoState.playbackStatus().state, "paused");
  assert.equal(liveVideoState.setWallpaperReveal(0.5), 0.5);
  assert.equal(liveVideoElement.src, liveVideoState.mediaUrl);
  assert.notEqual(liveVideoState.playbackStatus().state, "paused", "Resume invalidates the idle status immediately.");
  assert.equal(liveVideoElement.paused, false, "Increasing reveal resumes video playback.");
  assertMotion(liveVideo, "running");
  changeVisibility(liveVideo, true);
  assert.equal(liveVideoElement.paused, true, "A hidden page pauses video playback.");
  assertMotion(liveVideo, "hidden", [30000]);
  changeVisibility(liveVideo, false);
  assert.equal(liveVideoElement.paused, false, "Showing the page resumes video playback.");
  assertMotion(liveVideo, "running");
  assert.equal(liveVideoState.setWallpaperReveal(0), 0);
  assert.equal(liveVideoElement.paused, true, "Returning reveal to 0 pauses video playback.");
  assertMotion(liveVideo, "running", [30000]);
  changeVisibility(liveVideo, true);
  changeVisibility(liveVideo, false);
  assert.equal(liveVideoElement.paused, true);
  liveVideoState.cleanup();
  assert.equal(liveVideo.timers.size, 0);

  for (const [performanceMode, delay] of [["smooth", 30000], ["balanced", 15000], ["saver", 8000], ["?bad", 30000]]) {
    const player = install({}, ambient, {
      performanceMode, ui: "wallpaper-only",
      media: { type: "video", mime: "video/mp4", size: liveVideoBytes.length, opacity: 1 },
    });
    const state = player.window.__CODEX_DREAM_SKIN_STATE__;
    assert.equal(player.attrs.get("data-dream-performance"), performanceMode === "?bad" ? "smooth" : performanceMode);
    assert.ok(state.beginMedia({ mime: "video/mp4", size: liveVideoBytes.length }));
    assert.ok(state.appendMedia(liveVideoBytes.toString("base64")));
    assert.ok(state.commitMedia());
    const element = player.videoElements[0];
    const originalUrl = element.src;
    const power = (covered, battery) => player.window.dispatchEvent({
      type:"dream-skin-power",detail:{covered,battery},
    });
    power(true,true);
    assert.equal(element.paused,true);
    assert.equal(player.attrs.get("data-dream-performance"),"saver");
    power(false,false);
    assert.equal(element.paused,false);
    assert.equal(player.attrs.get("data-dream-performance"),performanceMode === "?bad" ? "smooth" : performanceMode);
    element.currentTime = 7.25;
    changeVisibility(player, true);
    assertMotion(player, "hidden", [delay]);
    state.ensure();
    assert.equal(player.timers.size, 1, "Heartbeat must not keep postponing decoder release");
    const [[id, timer]] = player.timers;
    player.timers.delete(id);
    timer.callback();
    assert.equal(element.src, "");
    element.currentTime = 0;
    state.ensure();
    assert.equal(element.src, "", "Idle heartbeat must not restart decoding");
    assert.equal(state.mediaUrl, originalUrl);
    changeVisibility(player, false);
    assert.equal(element.src, originalUrl);
    assert.equal(element.currentTime, 7.25);
    assert.equal(element.paused, false);
    assertMotion(player, "running");
    state.cleanup();
    assert.equal(player.attrs.has("data-dream-performance"), false);
    assert.ok(player.revoked.includes(originalUrl));
  }

  const layer = css.match(/html\[data-dream-skin="active"\]:is\(\[data-dream-animation="aurora"\], \[data-dream-animation="starfield"\]\) body::before\s*\{([^}]+)\}/)?.[1];
  assert.ok(layer, "The built-in layer must require an active skin and a recognized preset");
  assert.match(layer, /position:\s*fixed;/);
  assert.match(layer, /pointer-events:\s*none;/);
  assert.match(layer, /animation-play-state:\s*paused;/,
    "The layer must remain frozen until the renderer explicitly permits motion");
  assert.match(css, /html\[data-dream-skin="active"\]:is\(\[data-dream-animation="aurora"\], \[data-dream-animation="starfield"\]\):not\(\[data-dream-art-wide="true"\]\)\s*:is\([^}]*\[data-ds-part="main"\][^}]*\[data-ds-part="home"\][^}]*\)\s*\{[^}]*background:\s*rgb\(var\(--ds-bg-rgb\)\s*\/\s*\.66\)\s*!important;/,
    "Opt-in atmosphere must remain visible behind compact and generic reading surfaces");
  assert.doesNotMatch(layer, /(?:filter|will-change)\s*:/,
    "The ambient layer must avoid costly filters and permanent compositor allocation");
  assert.match(css, /html\[data-dream-skin="active"\]\[data-dream-motion="low-power"\] body::before\s*\{[^}]*animation-name:\s*none;/,
    "Low-power mode must release the animated compositor layer rather than just pausing it");
  const drift = css.match(/@keyframes dream-skin-ambient-drift\s*\{\s*from\s*\{([^}]+)\}\s*to\s*\{([^}]+)\}\s*\}/);
  assert.ok(drift);
  for (const frame of drift.slice(1)) {
    assert.deepEqual([...frame.matchAll(/([a-z-]+)\s*:/g)].map((match) => match[1]), ["transform"],
      "Built-in animation frames must change only a compositable transform");
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*html\[data-dream-skin="active"\]:is\(\[data-dream-animation="aurora"\], \[data-dream-animation="starfield"\]\) body::before\s*\{[^}]*animation:\s*none\s*!important;/,
    "CSS must independently stop the effect when reduced motion is requested");
  assert.doesNotMatch(unscopedCssRules(css).join("\n"), /data-dream-(?:animation|motion)|body::(?:before|after)/,
    "Animation layer rules must not survive skin pause/restore");
}

export async function runRendererRuntimeTest(assetRoot) {
  const template = await fs.readFile(path.join(assetRoot, "renderer-inject.js"), "utf8");
  const css = await fs.readFile(path.join(assetRoot, "dream-skin.css"), "utf8");
  fixture.template = template;

  assert.match(template, /adoptedStyleSheets/);
  assert.match(template, /CSSStyleSheet/);
  assert.match(template, /window\.navigation/);
  assert.match(template, /electron-dark/);
  assert.doesNotMatch(template, /electron-opaque|home-suggestion-list-item/,
    "Runtime payload must not carry retired selector documentation/fossils.");
  assert.doesNotMatch(template, /classList\.(add|remove|toggle)/);
  assert.doesNotMatch(template, /getBoundingClientRect|ResizeObserver/);
  assert.match(template, /childList:\s*true/);
  assert.match(template, /subtree:\s*true/);
  // The new contract intentionally keeps the `data-dream-*` attribute names
  // and `--dream-*` custom properties.  Only the retired DOM marker classes
  // and the measured fossil selector must be absent from the canonical CSS.
  assert.doesNotMatch(css, /(?:^|[.#\s])(?:codex-dream-skin|dream-skin-home|dream-home|dream-task)(?:[\s.#:{>]|$)|home-suggestion-list-item/);
  assert.match(css, /html\[data-dream-skin="active"\]/);

  // UI modes: every reskin rule (cards, colors, fonts, layout, scrims) lives
  // behind html[data-dream-ui="full"]. The wallpaper-only default keeps only
  // the wallpaper layers, surface transparency and accessibility active, so
  // an official UI session can never restyle borders, foregrounds or layout.
  assert.match(
    css,
    /html\[data-dream-skin="active"\]\[data-dream-ui="wallpaper-only"\] body \{\s*background-image: var\(--dream-skin-art, none\) !important;/,
    "Wallpaper-only mode must paint the image wallpaper once on the window body.",
  );
  assert.match(css,
    /html\[data-dream-skin="active"\]\[data-dream-ui="wallpaper-only"\] body \{[^}]*background-position: var\(--dream-wallpaper-position, center\) !important;[^}]*background-size: var\(--dream-wallpaper-image-size, cover\) !important;/,
    "Images and captured posters must use the selected crop and fill by default.");
  assert.match(css, /#codex-dream-skin-media \{[^}]*object-fit: var\(--dream-wallpaper-fit, cover\);[^}]*object-view-box: var\(--dream-wallpaper-view-box, none\);/,
    "File videos and scene streams must share the selected framing.");
  const embedded = '.messaging-root.messaging-embedded:not([data-floating])';
  const paper = 'html[data-dream-skin="active"][data-dream-ui="wallpaper-only"]';
  const singleLineCss = css.replace(/\s+/g, " ");
  for (const rule of [
    `${paper} ${embedded}, ${paper} ${embedded} :is(.thread-pane, .composer-disclaimer) { background-color: transparent !important; }`,
    `${paper} div[aria-hidden="true"].pointer-events-none[class*="--app-shell-content-fade"][style*="--orbit-messaging-header-"]:empty { background-image: none !important; }`,
    `${paper} [data-thread-summary-card-host] [data-summary-panel-variant] { --app-shell-panel-background: transparent; }`,
  ]) {
    assert.ok(singleLineCss.includes(rule), `Missing embedded messaging surface rule: ${rule}`);
  }
  assert.match(
    css,
    /html\[data-dream-skin="active"\]:has\(#codex-dream-skin-media\) body \{\s*background-image: none !important;\s*background-color: transparent !important;\s*\}/,
    "The video media layer's body transparency must stay active in both UI modes.",
  );
  const shellMain = '(?:__DREAM_SELECTOR_SHELL_MAIN__|main:is\\(\\.main-surface, \\[data-app-shell-main-surface\\], \\[class\\*="MainContentSurface"\\]\\))';
  const leftPanel = '(?:__DREAM_SELECTOR_LEFT_PANEL__|aside\\.app-shell-left-panel)';
  const composerChrome = '(?:__DREAM_SELECTOR_COMPOSER_CHROME__|:is\\(\\.composer-surface-chrome, \\[class\\*="ComposerLayoutRoot"\\], \\[data-composer-surface-variant\\]\\[data-composer-radius-variant\\]\\))';
  const floatingDock = '(?:__DREAM_SELECTOR_FLOATING_DOCK__|\\[class\\*="app-shell-panel-background"\\])';
  const titlebarCapsule = '(?:__DREAM_SELECTOR_TITLEBAR_CAPSULE__|\\[data-app-shell-titlebar="true"\\] \\[data-control-group\\])';
  assert.ok(
    css.replace(/\s+/g, " ").includes(
      'html[data-dream-skin="active"] main:is(.main-surface, [data-app-shell-main-surface], [class*="MainContentSurface"]) ' +
      '[class*="--thread-content-responsive-max-width:"] > div[data-app-shell-fade="true"][aria-hidden="true"].pointer-events-none.top-0:empty ' +
      '{ background-image: none !important; }',
    ),
    "Codex 26.1215's top fade must not paint a solid band over wallpaper outside the old thread wrapper.",
  );
  const videoReading = 'html[data-dream-skin="active"][data-dream-ui="wallpaper-only"]:has(#codex-dream-skin-media)';
  for (const target of [".shell-debug-panel-margins", ".thread-scroll-container[data-app-action-timeline-scroll]"]) {
    const rule = css.replace(/\s+/g, " ").split(videoReading + " " + target + " {")[1]?.split("}")[0];
    assert.ok(rule?.includes("var(--ds-reading-fill)") && rule.includes("linear-gradient("),
      "Video contrast must stay anchored to the native toolbar and reading area: " + target);
  }
  assert.ok(css.includes("--ds-reading-alpha: clamp(0, calc((var(--dream-wallpaper-reveal, 1) - 0.35) * 2), 0.74)"),
    "The reading tint must track live reveal changes and leave low-opacity video alone.");
  const threadFade = 'div[aria-hidden="true"].pointer-events-none.absolute.inset-x-0.top-0.z-20[class*="bg-[image:var(--app-shell-content-fade,"]:empty';
  assert.ok(
    css.replace(/\s+/g, " ").includes(
      'html[data-dream-skin="active"] main:is(.main-surface, [data-app-shell-main-surface], [class*="MainContentSurface"]) ' +
      '[data-app-shell-main-content-layout="thread-edge-scroll"] ' + threadFade + ' { background-image: none !important; }',
    ),
    "Codex 26.1120's empty thread-top gradient must clear in both modes without clearing viewer headers.",
  );
  // Wallpaper-only card material: the relative-color fill every panel and leaf
  // card carries, and the catch-all's :not() chain repeated on each non-sidebar
  // line so a target that also carries a bg-surface* class still out-ranks it.
  const cardMaterial = 'var\\(--ds-card-fill\\) !important';
  const dsExclusions = ':not\\(\\[role="dialog"\\]\\):not\\(\\[role="menu"\\]\\):not\\(\\[role="listbox"\\]\\):not\\(button\\):not\\(a\\):not\\(input\\):not\\(textarea\\):not\\(select\\)';
  for (const keptRule of [
    /html\[data-dream-skin="active"\] \[data-app-shell-page-surface="true"\],/,
    new RegExp(`html\\[data-dream-skin="active"\\] ${shellMain}\\s*\\n\\s*:is\\(div, section, aside\\)\\[class~="bg-token-main-surface-primary"\\] \\{\\s*background: transparent !important;`),
    new RegExp(`html\\[data-dream-skin="active"\\] ${shellMain}:not\\(:has\\(\\[role="main"\\]\\)\\) \\[role="main"\\] \\{\\s*background: transparent !important;`),
    // 26.1106 paints the page surface on the shell-main element itself; the
    // background clear is the wallpaper-only contract, not a reskin.
    new RegExp(`html\\[data-dream-skin="active"\\] ${shellMain} \\{\\s*background: transparent !important;\\s*\\}`),
    /html\[data-dream-skin="active"\] \[data-app-shell-focus-area\] > \.bg-surface \{\s*background: transparent !important;/,
    /html\[data-dream-skin="active"\] \[data-app-shell-pane-frame\],\s*html\[data-dream-skin="active"\] \[data-app-shell-pane-frame\] \.bg-surface \{\s*background: transparent !important;/,
    // 26.1106 conversation decorations (top fade, composer fade, surface
    // plate) must clear in both modes, otherwise they read as fog bands over
    // the wallpaper once the surfaces behind them turn transparent.
    /html\[data-dream-skin="active"\] :is\(\.app-shell-main-content-top-fade, \[data-app-shell-main-content-top-fade\]:not\(:has\(\*\)\), \[class\*="MainContentTopFade"\]\) \{\s*background: transparent !important;\s*background-image: none !important;\s*\}/,
    new RegExp(`html\\[data-dream-skin="active"\\] ${shellMain} \\[class~="pointer-events-none"\\]\\[class~="absolute"\\]\\[class~="from-surface"\\],\\s*html\\[data-dream-skin="active"\\] ${shellMain} \\[class~="pointer-events-none"\\]\\[class~="absolute"\\]\\[class~="bg-surface"\\] \\{\\s*background: transparent !important;\\s*background-image: none !important;`),
    // The conversation cards (quota banner, composer body) follow the panel
    // transparency slider: --ds-user-surface-alpha needs a wallpaper-only
    // consumer or the slider does nothing to the conversation area. The
    // square ComposerLayoutRoot wrapper must clear instead, or translucent
    // white spikes poke out behind the rounded card (26.1106).
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] ${shellMain} ${composerChrome} \\{\\s*background: transparent !important;\\s*\\}`),
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] ${shellMain} aside\\[class\\*="banner-"\\] \\{\\s*background-color: var\\(--ds-card-fill\\) !important;\\s*\\}`),
    // Codex 26.1117's floating conversation dock paints an opaque native pane
    // through bg-[var(--app-shell-panel-background,...)] — no bg-surface token
    // and no module name — so neither the token-family rules nor the catch-all
    // reach it. The dock is a panel, not window background: wallpaper-only
    // gives its pane the same card material as the sidebar column, and full
    // mode keeps the themed panel material; interactive controls and overlay
    // containers keep their own paint through the same :not() chain as the
    // catch-all.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] ${floatingDock}:not\\(\\[role="dialog"\\]\\):not\\(\\[role="menu"\\]\\):not\\(\\[role="listbox"\\]\\):not\\(button\\):not\\(a\\):not\\(input\\):not\\(textarea\\):not\\(select\\) \\{\\s*background-color: ${cardMaterial};\\s*\\}`),
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="full"\\] ${floatingDock}:not\\(\\[role="dialog"\\]\\):not\\(\\[role="menu"\\]\\):not\\(\\[role="listbox"\\]\\):not\\(button\\):not\\(a\\):not\\(input\\):not\\(textarea\\):not\\(select\\) \\{\\s*background-color: rgb\\(var\\(--ds-panel-rgb\\) / var\\(--ds-upload-panel-alpha, 1\\)\\) !important;\\s*\\}`),
    // Codex 26.1215's titlebar end-cluster capsule buttons (显示标签页 / 续订)
    // paint a 96% white gradient pill on ::before, outside the panel slider's
    // reach. The pill now carries the same material as every other leaf panel:
    // card alpha in wallpaper-only, themed panel material in full mode.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] ${titlebarCapsule}::before \\{\\s*background-image: none !important;\\s*background-color: ${cardMaterial};\\s*\\}`),
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="full"\\] ${titlebarCapsule}::before \\{\\s*background-image: none !important;\\s*background-color: rgb\\(var\\(--ds-panel-rgb\\) / var\\(--ds-upload-panel-alpha, 1\\)\\) !important;\\s*\\}`),
    // Static wallpapers have no media element, so --dream-wallpaper-reveal had
    // no consumer once the window stopped carrying a panel tint. The veil
    // covers the body art with the native base surface as the reveal drops;
    // the :has() gate is mandatory or video themes would dim twice. The
    // aurora/starfield presets paint body::before too, so with animation off
    // the veil stays on body::before behind an explicit preset-exclusion gate
    // (declarations unchanged), and with a preset on it moves to body::after,
    // which paints after body::before so wallpaper and animation dim together.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\]:not\\(:has\\(#codex-dream-skin-media\\)\\):not\\(:is\\(\\[data-dream-animation="aurora"\\], \\[data-dream-animation="starfield"\\]\\)\\) body::before \\{\\s*content: "" !important;\\s*position: fixed !important;\\s*inset: 0 !important;\\s*z-index: -1 !important;\\s*pointer-events: none !important;\\s*background-color: var\\(--codex-base-surface, var\\(--ds-native-surface\\)\\) !important;\\s*background-image: none !important;\\s*opacity: calc\\(1 - var\\(--dream-wallpaper-reveal, 1\\)\\) !important;\\s*\\}`),
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\]:not\\(:has\\(#codex-dream-skin-media\\)\\):is\\(\\[data-dream-animation="aurora"\\], \\[data-dream-animation="starfield"\\]\\) body::after \\{\\s*content: "" !important;\\s*position: fixed !important;\\s*inset: 0 !important;\\s*z-index: -1 !important;\\s*pointer-events: none !important;\\s*background-color: var\\(--codex-base-surface, var\\(--ds-native-surface\\)\\) !important;\\s*background-image: none !important;\\s*opacity: calc\\(1 - var\\(--dream-wallpaper-reveal, 1\\)\\) !important;\\s*\\}`),
    // A negative-z cover only paints above body's own wallpaper once body is
    // a stacking context; without the isolation the reveal slider measurably
    // changes 0 pixels for static wallpapers.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\]:not\\(:has\\(#codex-dream-skin-media\\)\\) body \\{\\s*isolation: isolate;\\s*\\}`),
    // 26.1120 gives the panel slider a new job: the window shell stops carrying
    // a tint entirely and the slider resolves once into --ds-card-alpha on the
    // root element, so every card and panel below composes to one alpha.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\{[^}]*--ds-card-alpha: var\\(--ds-user-surface-alpha, var\\(--ds-upload-panel-alpha, 0\\.70\\)\\);[^}]*\\}`),
    // The shared card-material rule paints exactly five targets: the sidebar
    // column plus summary panels, user bubbles and the OUTERMOST turn-diff /
    // resource-card matches (the :is(...) guards skip nested matches). The
    // four non-sidebar lines repeat the catch-all's :not() chain so a target
    // that also carries a bg-surface* class still wins.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] ${leftPanel},\\s*html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[data-summary-panel-variant\\]${dsExclusions},\\s*html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[class\\*="bg-user-message"\\]${dsExclusions},\\s*html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[class\\*="turn-diff"\\]${dsExclusions}:not\\(:is\\(\\[class\\*="turn-diff"\\]\\) \\*\\),\\s*html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[class\\*="resource-card"\\]${dsExclusions}:not\\(:is\\(\\[class\\*="resource-card"\\]\\) \\*\\) \\{\\s*background-color: ${cardMaterial};\\s*\\}`),
    // With the surface fills gone the cards need their hairline edges back:
    // Bubbles and resource cards share the shell-aware edge color.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[class\\*="bg-user-message"\\] \\{\\s*box-shadow: 0 0 0 1px var\\(--ds-card-edge\\) !important;\\s*\\}`),
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[class\\*="turn-diff"\\]:not\\(:is\\(\\[class\\*="turn-diff"\\]\\) \\*\\),\\s*html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] \\[class\\*="resource-card"\\]:not\\(:is\\(\\[class\\*="resource-card"\\]\\) \\*\\) \\{\\s*box-shadow: 0 0 0 1px var\\(--ds-card-edge\\) !important;\\s*\\}`),
    // The window itself has no tint: wallpaper-only paints the wallpaper once
    // on body, and #root and every pane under it stay clear.
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] #root,\\s*html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] #root main \\{\\s*background-color: transparent !important;\\s*\\}`),
  ]) {
    assert.match(css, keptRule, "Surface-transparency rules must stay active in wallpaper-only mode.");
  }
  for (const token of [
    "--ds-native-surface: var(--color-surface, var(--ds-surface-fallback));",
    "--ds-surface-fallback: #1a1c1f;",
    "--ds-card-fill: rgb(from var(--ds-native-surface) r g b / var(--ds-card-alpha));",
    "--ds-card-edge: rgb(255 255 255 / 0.16);",
  ]) assert.ok(singleLineCss.includes(token), token);
  assert.ok(singleLineCss.includes(paper + '[data-dream-shell="light"] { --ds-surface-fallback: #fff; --ds-card-edge: rgb(26 28 31 / 0.12);'));
  assert.ok(singleLineCss.includes(paper + ' ' + embedded +
    ' .message-row:not(.self) .message-bubble[data-orbit-message-text-part] { background-color: var(--ds-card-fill) !important;'));
  assert.match(css, /:is\(\[role="dialog"\].*?\[role="menu"\].*?\[role="listbox"\].*?\) \{\s*background-color: rgb\(from var\(--ds-native-surface\) r g b \/ 0\.98\) !important;/);
  const clippedComposerSelector = '[class*="ComposerLayoutRoot"][data-composer-surface-variant][data-composer-radius-variant]:has(> [class*="ClippedBody-"])';
  const bodyGuard = ':not(:where([data-composer-surface-variant][data-composer-radius-variant] > [class*="ClippedBody-"]))';
  const legacyBody = '[class*="ComposerLayoutBody"]';
  const composerSelector = paper + " " + clippedComposerSelector + ", " + paper + " " + legacyBody.repeat(6) + bodyGuard;
  assert.ok(singleLineCss.includes(paper + " " + clippedComposerSelector + ":focus-within, " +
    paper + " " + legacyBody + bodyGuard + ":focus-within { outline: 1px solid"));
  assert.ok(singleLineCss.includes(paper + " " + clippedComposerSelector +
    ' > [class*="ClippedBody-"] { background: transparent !important; box-shadow: none !important; backdrop-filter: none !important;'));
  assert.ok(singleLineCss.includes(paper + ' [data-composer-body] .ProseMirror p.placeholder::before { opacity: 1 !important;'));
  assert.ok(singleLineCss.includes(paper + ' [data-composer-request-card] { background-color: var(--ds-card-fill) !important;'));
  assert.ok(singleLineCss.includes(':not(:has([data-testid="image-preview-dismiss-area"])):not([aria-modal="true"].inset-0) { background-color: rgb(from var(--ds-native-surface)'));
  assert.ok(singleLineCss.includes(':is([class*="bg-surface"], [class*="bg-token-surface"]):not(:where( button, a, input, textarea, select,'));
  const threadViewport = paper + ' .thread-scroll-container[data-app-action-timeline-scroll]:has(> [class*="footer-"] [data-thread-scroll-footer])';
  assert.ok(singleLineCss.includes(threadViewport + " { container-type: size; }"));
  assert.ok(singleLineCss.includes(threadViewport + ' > [class*="scrollColumn-"] { animation: dream-skin-transcript-clip linear both; animation-timeline: scroll(nearest block);'));
  assert.ok(singleLineCss.includes("calc(100% - 100cqh + var(--thread-scroll-padding-bottom, 0px))"));
  assert.ok(singleLineCss.includes("to { clip-path: inset(0 0 var(--thread-scroll-padding-bottom, 0px) 0); }"));
  const composerBodyRule = singleLineCss.split(composerSelector + " {")[1]?.split("}")[0];
  assert.ok(composerBodyRule?.includes("background-color: var(--ds-card-fill) !important;"));
  assert.ok(composerBodyRule, "The wallpaper-only composer body rule must exist.");
  assert.doesNotMatch(
    composerBodyRule,
    /rgb\(\s*26\s+28\s+31\s*\/\s*var\(--ds-card-alpha\)\s*\)/i,
    "The composer must not force the dark literal over a light native surface.",
  );
  assert.match(
    composerBodyRule,
    /box-shadow:\s*var\(--ds-composer-shadow\)\s*!important;/,
    "The composer shadow must resolve through the shell-aware shared shadow token.",
  );
  assert.match(
    composerBodyRule,
    /backdrop-filter:\s*blur\(20px\)\s+saturate\(1\.05\)\s*!important;/,
    "Wallpaper-only composer frosting must be preserved.",
  );
  assert.match(
    composerBodyRule,
    /-webkit-backdrop-filter:\s*blur\(20px\)\s+saturate\(1\.05\)\s*!important;/,
    "The prefixed composer frosting must be preserved.",
  );
  const darkComposerShadow = css.match(
    /html\[data-dream-skin="active"\]\[data-dream-ui="wallpaper-only"\]\s*\{([^}]*--ds-composer-shadow:[^}]*)\}/,
  )?.[1]?.match(/--ds-composer-shadow:\s*([^;]+);/)?.[1];
  const lightComposerShadow = css.match(
    /html\[data-dream-skin="active"\]\[data-dream-ui="wallpaper-only"\]\[data-dream-shell="light"\]\s*\{([^}]*--ds-composer-shadow:[^}]*)\}/,
  )?.[1]?.match(/--ds-composer-shadow:\s*([^;]+);/)?.[1];
  assert.ok(darkComposerShadow, "Wallpaper-only must keep the existing dark/default composer shadow.");
  assert.ok(lightComposerShadow, "Light shell must provide a lighter composer shadow.");
  assert.match(
    darkComposerShadow,
    /^0 0 0 1px rgb\(255 255 255 \/ 0\.14\), 0 16px 38px rgb\(0 0 0 \/ 0\.32\)$/,
    "Dark wallpaper-only composer shadow must retain its existing contrast and depth.",
  );
  const shadowAlphaValues = (value) => [...value.matchAll(/rgb\([^)]*\/\s*([0-9.]+)\s*\)/g)].map((match) => Number(match[1]));
  const darkShadowAlphas = shadowAlphaValues(darkComposerShadow);
  const lightShadowAlphas = shadowAlphaValues(lightComposerShadow);
  assert.ok(darkShadowAlphas.length >= 2 && lightShadowAlphas.length >= 2,
    "Both composer shadows must expose parseable RGB alpha values.");
  assert.ok(Math.max(...lightShadowAlphas) < Math.max(...darkShadowAlphas),
    `Light composer shadow (${lightComposerShadow}) must be lighter than the dark shadow (${darkComposerShadow}).`);
  assert.ok(Math.max(...lightShadowAlphas) <= 0.12,
    `Light composer shadow alpha must stay light; got ${Math.max(...lightShadowAlphas)}.`);
  // The tint the slider used to paint on the window shell is gone: no #root or
  // main.bg-surface alpha fill may come back, the old #root sidebar clear is
  // retired (the aside carries the card material itself), and the retired
  // fixed conversation tints must never reappear as literals.
  assert.doesNotMatch(
    css,
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] #root \\{\\s*background-color: rgb\\(`),
    "Wallpaper-only must not paint an alpha fill on #root; the leaf cards carry the material instead.",
  );
  assert.doesNotMatch(
    css,
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] main\\.bg-surface \\{`),
    "The full-window main.bg-surface alpha rule must stay deleted.",
  );
  assert.doesNotMatch(
    css,
    new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="wallpaper-only"\\] #root ${leftPanel}`),
    "The retired #root sidebar rule must not come back; the aside carries the card material itself.",
  );
  assert.doesNotMatch(css, /rgb\(26 28 31 \/ 0\.55\)/,
    "The composer's fixed 0.55 tint must stay routed through --ds-card-alpha.");
  assert.doesNotMatch(css, /rgb\(26 28 31 \/ 0\.10\)/,
    "The retired fixed user-bubble fill must not reappear anywhere.");
  assert.doesNotMatch(css, /rgb\(26 28 31 \/ 0\.06\)/,
    "The retired fixed turn-diff / resource-card fill must not reappear anywhere.");
  for (const [label, ungated] of [
    ["the sidebar card", new RegExp(`html\\[data-dream-skin="active"\\] ${leftPanel} \\{`)],
    ["the main surface card", new RegExp(`html\\[data-dream-skin="active"\\] ${shellMain} \\{\\s*(position|border|border-radius|box-shadow)`)],
    ["the composer card", new RegExp(`html\\[data-dream-skin="active"\\] ${composerChrome} \\{`)],
    ["native text-token rebinding", /html\[data-dream-skin="active"\] \{\s*--color-text:/],
    ["forced dark color-scheme", /:root\[data-dream-skin="active"\] \{\s*color-scheme:/],
    ["the titlebar scrim variables", /html\[data-dream-skin="active"\]\[data-dream-art-wide="true"\] \{\s*--ds-titlebar-edge:/],
  ]) {
    assert.doesNotMatch(css, ungated, `${label} must be gated behind [data-dream-ui="full"].`);
  }
  assert.match(css, new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="full"\\] ${leftPanel} \\{`));
  assert.match(css, new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="full"\\] ${shellMain} \\{`));
  assert.match(css, new RegExp(`html\\[data-dream-skin="active"\\]\\[data-dream-ui="full"\\] ${composerChrome} \\{`));
  assert.match(css, /:root\[data-dream-skin="active"\]\[data-dream-ui="full"\] \{\s*color-scheme: dark !important;/);

  // Codex 26.924 gave Projects, Pull Requests and Customize their own
  // full-window opaque surfaces, and each one hides a different layer than
  // the other two. Every anchor below was counted on the live 26.924
  // renderer; each rule stays route-scoped on purpose, because an unscoped
  // `.bg-surface` reset would also strip dialogs, menus and form cards.
  assert.match(
    css,
    /html\[data-dream-skin="active"\] \[data-app-shell-focus-area\] > \.bg-surface \{\s*background: transparent !important;\s*\}/,
    "Projects route focus area must drop its opaque surface.",
  );
  assert.match(
    css,
    /html\[data-dream-skin="active"\] \[data-app-shell-pane-frame\],\s*html\[data-dream-skin="active"\] \[data-app-shell-pane-frame\] \.bg-surface \{\s*background: transparent !important;\s*\}/,
    "Pull Requests detail pane stacks frame, section and container; clearing the frame alone leaves two nested opaque layers.",
  );
  assert.match(
    css,
    /html\[data-dream-skin="active"\] \[data-app-shell-focus-area\] \[data-sticky\]:not\(:has\(\[data-codex-composer-root\]\)\)::before \{\s*background: transparent !important;\s*backdrop-filter: none !important;\s*\}/,
    "The sticky utility header must clear both paint and backdrop filtering to avoid a dark blurred wallpaper band.",
  );
  assert.doesNotMatch(
    css,
    /html\[data-dream-skin="active"\] \.bg-surface\s*\{/,
    "Utility route surfaces must stay route-scoped; an unscoped .bg-surface reset would also strip dialogs, menus and form cards.",
  );
  const sidebar = "(?:__DREAM_SELECTOR_LEFT_PANEL__|aside\\.app-shell-left-panel)";
  const noInlineColor = "svg:not\\(\\[style\\^=[\"']color:[\"']\\]\\):not\\(\\[style\\*=[\"'];color:[\"']\\]\\):not\\(\\[style\\*=[\"']; color:[\"']\\]\\)";
  assert.match(
    css,
    new RegExp(`${sidebar} ${noInlineColor}\\s*\\{\\s*color:\\s*rgb\\(var\\(--ds-muted-rgb\\) / \\.96\\) !important;`),
    "Sidebar base icon tint must exempt only an inline color declaration.",
  );
  assert.match(
    css,
    new RegExp(`${sidebar} button:hover ${noInlineColor},\\s*[\\s\\S]{0,160}${sidebar} a:hover ${noInlineColor}\\s*\\{\\s*color:\\s*var\\(--ds-accent\\) !important;`),
    "Sidebar hover tint must exempt only an inline color declaration.",
  );
  assert.match(
    css,
    new RegExp(`${sidebar} \\[aria-current=\\\"page\\\"\\] ${noInlineColor}\\s*\\{\\s*color:\\s*var\\(--ds-accent\\) !important;`),
    "Sidebar current-page tint must exempt only an inline color declaration.",
  );
  assert.doesNotMatch(
    css,
    /(?:__DREAM_SELECTOR_LEFT_PANEL__|aside\.app-shell-left-panel) svg\s*\{\s*color:\s*rgb\(var\(--ds-muted-rgb\) \/ \.96\) !important;/,
    "Sidebar base tint must not override every SVG.",
  );
  assert.doesNotMatch(
    css,
    /(?:__DREAM_SELECTOR_LEFT_PANEL__|aside\.app-shell-left-panel) button:hover svg\s*,\s*[\s\S]{0,160}(?:__DREAM_SELECTOR_LEFT_PANEL__|aside\.app-shell-left-panel) a:hover svg\s*\{\s*color:\s*var\(--ds-accent\) !important;/,
    "Sidebar hover tint must not override every SVG.",
  );
  assert.doesNotMatch(
    css,
    /(?:__DREAM_SELECTOR_LEFT_PANEL__|aside\.app-shell-left-panel) \[aria-current="page"\] svg\s*\{\s*color:\s*var\(--ds-accent\) !important;/,
    "Sidebar current-page tint must not override every SVG.",
  );
  // Home gating must stay single-level: CSS forbids :has() inside :has(),
  // and Chromium drops any rule that nests it (the v1.3.1 regression).  The
  // canonical CSS therefore gates on the :has()-free home-route-css alias.
  assert.match(css, /main:is\(\.main-surface, \[data-app-shell-main-surface\], \[class\*=\"MainContentSurface\"\]\):has\(\[role="main"\]\)/);
  assert.match(css, /main:is\(\.main-surface, \[data-app-shell-main-surface\], \[class\*=\"MainContentSurface\"\]\):not\(:has\(\[role="main"\]\)\)/);
  // Codex 26.1117 reduced the top bar to plain utility classes (.h-toolbar,
  // .draggable); the contract keeps the three legacy fallbacks in front and
  // the CSS must expand to the same combined :is() list (#16).
  assert.match(css, /header:is\(\.app-header-tint, \[data-app-shell-header-edge-scroll\], \[class\*=\"_Header_\"\], \.h-toolbar, \.draggable\)/);
  // Codex 26.924 tags the route wrapper with the same attribute, so the bare
  // form would hide the thread and composer with the fade (#415).
  assert.match(css, /:is\(\.app-shell-main-content-top-fade, \[data-app-shell-main-content-top-fade\]:not\(:has\(\*\)\), \[class\*=\"MainContentTopFade\"\]\)/);
  assert.doesNotMatch(css, /:has\([^()]*:has\(/);
  assert.doesNotMatch(
    css,
    /content:\s*var\(--dream-skin-(?:brand-subtitle|status|quote)/,
    "Core CSS must not inject fixed branding or status labels over native content.",
  );
  assert.match(
    css,
    /:is\(\[class~="group\/application-menu-top-bar"\], \[class\*="_ApplicationMenuTopBar_"\]\)[\s\S]{0,140}background:\s*rgb\(var\(--ds-panel-rgb\) \/ var\(--ds-upload-panel-alpha, \.38\)\)/,
    "The current Windows application menu bar must use the themed acrylic surface.",
  );
  const backingSheet = css.match(/\.inset-y-0\.end-0\.bg-surface\s*\{([^}]*)\}/)?.[1];
  assert.match(backingSheet, /border-radius:\s*0 !important;/);
  assert.match(css, /\.inset-y-0\.end-0\.bg-surface::after\s*\{\s*box-shadow:\s*none !important;/,
    "The native inset outline must not leave a second curved seam beside the sidebar");
  const titlebarDecoration = css.match(/\[data-app-shell-titlebar="true"\]::after\s*\{([^}]*)\}/)?.[1];
  assert.ok(titlebarDecoration, "The native titlebar decoration must exist");
  assert.match(titlebarDecoration, /position:\s*fixed;/);
  assert.match(titlebarDecoration, /position-anchor:\s*--ds-titlebar-main;/);
  assert.match(titlebarDecoration,
    /background: linear-gradient\(90deg, var\(--ds-titlebar-edge\), var\(--ds-titlebar-mid\) 64%, var\(--ds-titlebar-far\)\)/,
    "The native main titlebar must paint its scrim at the window top, including full-bleed routes");
  assert.match(titlebarDecoration, /-webkit-app-region:\s*initial;/,
    "Electron decoration must not inherit drag: pointer-events alone cannot prevent native mouse interception");
  assert.match(titlebarDecoration, /pointer-events:\s*none;/);
  assert.doesNotMatch(css, /-webkit-app-region:\s*(?:no-drag|drag)\s*[;!]/,
    "Theme CSS must preserve native window dragging and native button hit regions");

  // Matching appearances retain the host palette. Only mismatch scopes may
  // supply native syntax colors; a generic ds-text mix washes code nearly white.
  const syntaxRules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*--color-codex-syntax-[^{}]*)\}/g)];
  assert.equal(syntaxRules.length, 2, "Syntax palette overrides must be limited to the two appearance mismatches");
  const syntaxKinds = ["keyword", "literal", "string", "variable", "name", "attribute", "comment"];
  for (const [shell, native, palette] of [
    ["dark", "light", ["#f8a6c8", "#f1a275", "#83d197", "#b897f4", "#63a8f8", "#f9dc78", "#b9b9b9"]],
    ["light", "dark", ["#ab4f7a", "#ac4f23", "#3a843f", "#643cae", "#1f4e94", "#b8802b", "#4f4f4f"]],
  ]) {
    const selector = `html[data-dream-skin="active"][data-dream-ui="full"][data-dream-shell="${shell}"][data-theme="${native}"] [data-markdown-copy="code-block"]`;
    const rule = syntaxRules.find((match) => match[1].trim() === selector);
    assert.ok(rule, `${shell} code palette must only bridge the opposite native appearance`);
    const colors = Object.fromEntries([...rule[2].matchAll(/--color-codex-syntax-([a-z]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
    assert.deepEqual(colors, Object.fromEntries(syntaxKinds.map((kind, index) => [kind, palette[index]])),
      "Native syntax categories must retain their distinct colors, including readable comments");
  }
  assert.match(css,
    /\[data-app-shell-titlebar="true"\] \[data-app-shell-header-slot="start"\]\s*\{\s*background: linear-gradient\(90deg, var\(--ds-titlebar-sidebar\), var\(--ds-titlebar-edge\)\)/,
    "The native sidebar titlebar slot must bridge into the main scrim");
  assert.doesNotMatch(css,
    /(?:^|[;{])\s*(?:color|opacity|--ds-on-accent|--ds-text|--ds-muted|--ds-theme-color-text|--ds-theme-color-muted)\s*:[^;{}]*--ds-upload-/m,
    "Uploaded background alpha must not change foreground colors or element opacity");
  // Room's 33% panels can overlap existing conversation glyphs in attachment
  // suggestions and cmdk search. Blur the painted popup, not its outer portal,
  // without replacing the author's alpha or changing legacy opaque themes.
  const popupRules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const previewRules = popupRules.filter((rule) => rule[1].includes('[data-testid="image-preview-dismiss-area"]'));
  const exclusions = previewRules.filter(rule => rule[1].includes(':not(:has([data-testid="image-preview-dismiss-area"]))'));
  assert.equal(exclusions.length, 1, "Only the wallpaper-only dialog fill excludes native image previews");
  assert.ok(exclusions[0][1].trim().startsWith(paper));
  const tablePreviewRules = previewRules.filter(rule => !exclusions.includes(rule));
  assert.equal(tablePreviewRules.length, 5, "Table expansion needs scoped scrim, alpha-only backdrop blur, fullscreen shell, panel and nested-background rules");
  for (const rule of tablePreviewRules) {
    assert.ok(rule[1].trim().startsWith('html[data-dream-skin="active"]') && /\btable\b/.test(rule[1]),
      "Every table-preview override must require an actual table so unrelated media previews and dialogs retain native styling");
  }
  const tableScrim = tablePreviewRules.find((rule) => rule[1].includes('.codex-dialog-overlay:has(~ [role="dialog"]'));
  assert.ok(tableScrim && /background:\s*rgb\(var\(--ds-bg-rgb\) \/ var\(--ds-upload-bg-alpha, \.9\)\)\s*!important/.test(tableScrim[2]),
    "Only the table preview's associated overlay should honor uploaded background alpha with the legacy 90% fallback");
  const tableBackdropBlur = tablePreviewRules.filter((rule) => /backdrop-filter:\s*blur\(/.test(rule[2]));
  assert.equal(tableBackdropBlur.length, 1, "Only the table overlay should blur underlying conversation text");
  assert.ok(tableBackdropBlur[0][1].trim().startsWith('html[data-dream-skin="active"][data-dream-ui="full"][data-dream-upload-alpha="true"] .codex-dialog-overlay:has(')
    && /backdrop-filter:\s*blur\(12px\)\s*!important/.test(tableBackdropBlur[0][2]),
    "Table backdrop blur must require uploaded alpha and target the overlay, not the isolated preview panel");
  assert.match(css,
    /@layer\s+utilities\s*\{\s*html\[data-dream-skin="active"\]\[data-dream-ui="full"\]\s+\.codex-dialog-overlay:has\(~ \[role="dialog"\] \[data-testid="image-preview-dismiss-area"\] table\)\s*\{[^{}]*background:[^{}]*!important;/,
    "Table scrim must override native layered !bg-black/90 inside the same utilities layer");
  const tableShell = tablePreviewRules.find((rule) => rule[1].trim().endsWith('[role="dialog"][aria-modal="true"]:has([data-testid="image-preview-dismiss-area"] table)'));
  assert.ok(tableShell && /background:\s*transparent\s*!important/.test(tableShell[2])
    && /backdrop-filter:\s*none\s*!important/.test(tableShell[2]),
    "Fullscreen table dialog must not add a second painted or blurred card behind the preview panel");
  const tablePanel = tablePreviewRules.find((rule) => rule[1].includes('> :has(table)'));
  assert.ok(tablePanel && /background:\s*rgb\(var\(--ds-panel-2-rgb\) \/ var\(--ds-upload-panel-alt-alpha, 1\)\)\s*!important/.test(tablePanel[2]),
    "Actual table panel must paint the uploaded panelAlt alpha once, remaining opaque when alpha is absent");
  const nestedTableBackground = tablePreviewRules.find((rule) => rule[1].includes('[class~="bg-inherit"]'));
  assert.ok(nestedTableBackground && /background:\s*transparent\s*!important/.test(nestedTableBackground[2]),
    "Nested inherited table backgrounds must not accumulate the panel alpha");
  // A fixed light skin over native dark must not combine dark syntax/labels
  // with native dark backgrounds, even when no uploaded alpha is present.
  const mismatchScope = 'html[data-dream-skin="active"][data-dream-ui="full"]:is([data-dream-shell="light"][data-theme="dark"], [data-dream-shell="dark"][data-theme="light"])';
  const mismatchSurface = popupRules.find((rule) => rule[1].trim() === mismatchScope);
  assert.ok(mismatchSurface, "Surface bridging must cover both mismatches while excluding matching appearances");
  for (const token of ["surface", "surface-secondary", "surface-tertiary", "surface-elevated", "token-dropdown-background"]) {
    assert.ok(mismatchSurface[2].includes(`--color-${token}: rgb(var(--ds-panel-rgb) / var(--ds-upload-panel-alpha, 1));`),
      `${token} must use the skin panel with an opaque fallback for legacy themes`);
  }
  for (const [target, property, panel, alpha] of [
    [':is([role="menu"], [data-ds-part="dialog"])', "background-color", "panel", "panel"],
  ]) {
    const rule = popupRules.find((entry) => entry[1].replace(/\s+/g, " ").trim() === `${mismatchScope} ${target}`);
    assert.ok(rule, `${target} needs a local mismatch-only background bridge`);
    assert.ok(rule[2].includes(`${property}: rgb(var(--ds-${panel}-rgb) / var(--ds-upload-${alpha}-alpha, 1)) !important;`),
      `${target} must preserve declared alpha and otherwise remain opaque`);
  }
  for (const target of ['[data-markdown-copy="code-block"]', '[data-markdown-table="true"] [data-block-actions="true"]']) {
    const themedBackgrounds = popupRules.filter((rule) => rule[1].trim().endsWith(target)
      && /(?:^|;)\s*background:\s*rgb\(/.test(rule[2]));
    assert.equal(themedBackgrounds.length, 1, `${target} must use one unified theme background rule`);
    assert.equal(themedBackgrounds[0][1].replace(/\s+/g, " ").trim(), `html[data-dream-skin="active"][data-dream-ui="full"] ${target}`,
      "Markdown surfaces must follow the skin palette in matching and mismatched native appearances, with or without uploaded alpha");
    assert.ok(themedBackgrounds[0][2].includes('background: rgb(var(--ds-panel-2-rgb) / var(--ds-upload-panel-alt-alpha, 1)) !important;'),
      "Code blocks and table toolbars must preserve panelAlt alpha, defaulting to opaque when absent");
  }
  const popupNeutral = popupRules.find((rule) => rule[1].includes('[role="menu"]')
    && rule[1].includes('[data-markdown-copy="code-block"]')
    && /--color-text-primary:\s*var\(--ds-text\)/.test(rule[2]));
  assert.ok(popupNeutral && /color:\s*var\(--ds-text\)/.test(popupNeutral[2]),
    "Themed menu/code backgrounds must be paired with skin foreground tokens");
  const attachmentPopup = '[data-composer-overlay-floating-ui="true"] > :has(> [data-mention-list-scroll-area])';
  const popupBlur = popupRules.find((rule) => rule[1].includes(attachmentPopup)
    && /backdrop-filter:\s*blur\(24px\)\s*!important/.test(rule[2]));
  assert.ok(popupBlur, "Attachment suggestions must blur the backdrop on their painted list container");
  assert.ok(popupBlur[1].includes('[role="menu"]') && popupBlur[1].includes('[data-ds-part="dialog"]'),
    "Menus and cmdk search dialogs must also obscure underlying conversation glyphs");
  assert.ok(popupBlur[1].trim().startsWith('html[data-dream-skin="active"][data-dream-ui="full"][data-dream-upload-alpha="true"]'),
    "Popup overlap blur must require uploaded alpha so legacy themes retain their rendering");
  assert.doesNotMatch(popupBlur[2], /(?:background(?:-color)?|opacity|--ds-upload-[\w-]+)\s*:/,
    "Popup readability must not replace uploaded alpha with an opaque background");
  const popupText = popupRules.find((rule) => rule[1].includes('[data-composer-overlay-floating-ui="true"]')
    && rule[1].includes('[data-dream-upload-alpha="true"]')
    && /--color-codex-description:\s*var\(--ds-text\)/.test(rule[2]));
  assert.ok(popupText && popupText[1].includes('[role="menu"]') && popupText[1].includes('[data-ds-part="dialog"]'),
    "Uploaded-alpha attachment, menu and search descriptions must retain readable foreground tokens");
  assert.match(css, /--ds-task-full-veil/);
  assert.match(css, /data-dream-task-mode="full"/);
  assert.match(css, /background-image:\s*var\(--ds-task-full-veil\),\s*var\(--ds-full-art\)/);
  assert.match(css, /--ds-full-art:\s*var\(--dream-skin-art\);/);
  assert.match(css, /\[data-dream-art-dim="true"\]\s*\{[^}]*--ds-art-cover:[^;]*var\(--dream-wallpaper-cover\)[^}]*--ds-full-art:\s*linear-gradient\([^;]+,\s*var\(--dream-skin-art\);/);
  assert.match(css, /\[data-dream-ui="full"\][^{]*body\s*\{\s*background-image: var\(--ds-full-art\)/);
  assert.match(
    css,
    /(?:__DREAM_SELECTOR_COMPOSER_CHROME__|:is\(\.composer-surface-chrome,[^)]*\)|\.composer-surface-chrome)\s*\{[^}]*background:\s*rgb\(var\(--ds-panel-rgb\) \/ var\(--ds-upload-panel-alpha, \.94\)\)/,
    "Composer background must honor uploaded alpha with the historical 94% fallback",
  );
  assert.match(
    css,
    /data-composer-utility-bar-variant="home"\][\s\S]{0,180}> \[class\*="ComposerLayoutBody"\][\s\S]{0,220}background:\s*transparent\s*!important;[\s\S]{0,180}backdrop-filter:\s*none\s*!important;/,
    "The Home-only native Composer body must stay transparent behind the public root.",
  );
  assert.match(
    css,
    /data-composer-placement="thread"\][\s\S]{0,260}> \[class\*="ComposerLayoutBody"\][\s\S]{0,220}background:\s*transparent\s*!important;[\s\S]{0,180}backdrop-filter:\s*none\s*!important;/,
    "The thread Composer body must stay transparent behind the public ComposerLayoutRoot.",
  );
  assert.match(
    css,
    /(?:__DREAM_SELECTOR_HOME_UTILITY__|:is\(\[class\*="_homeUtilityBar_"\], \[class\*="_ComposerHomeUtilityBar_"\]\))[\s\S]{0,100}position:\s*relative;[\s\S]{0,60}z-index:\s*3;/,
    "The Home project utility must remain above the composer surface.",
  );
  assert.match(
    css,
    /\[role="main"\]:has\(\[data-testid="home-icon"\]\):has\(:is\(\[class\*="_homeUtilityBar_"\], \[class\*="_ComposerHomeUtilityBar_"\]\)\)\s*:is\(\.composer-surface-chrome,[^)]*\)\s*\{[^}]*border-radius:\s*22px\s*!important;/,
    "The Home Composer must keep rounded corners below the utility bar.",
  );
  assert.match(
    css,
    /\[class~="h-full"\]\[class~="bg-gradient-to-t"\]\[class~="from-surface"\]\[class~="via-surface"\]/,
    "The current 148px sticky composer fade must be removed by its full utility signature.",
  );
  assert.match(
    css,
    /\[class~="h-7"\]\[class~="bg-gradient-to-t"\]\[class~="from-surface"\]\[class~="to-transparent"\]/,
    "The current 28px composer-top fade must be removed by its full utility signature.",
  );
  assert.match(
    css,
    /\[data-markdown-table="true"\][\s\S]{0,220}margin-inline:\s*0\s*!important/,
    "Markdown wide tables must remain aligned with the themed message body.",
  );
  assert.match(
    css,
    /\[data-response-annotation-conversation\]\[data-response-annotation-target\][\s\S]{0,900}backdrop-filter:\s*blur\(20px\)/,
    "Streaming reasoning needs a readable single themed surface.",
  );
  assert.match(
    css,
    /\[data-local-conversation-final-assistant\][\s\S]{0,160}\[data-response-annotation-conversation\]\[data-response-annotation-target\][\s\S]{0,260}background:\s*transparent\s*!important/,
    "Final assistant messages must not retain a nested reasoning surface.",
  );
  assert.match(
    css,
    /\[data-local-conversation-item-target-ids\][\s\S]{0,900}backdrop-filter:\s*blur\(18px\)/,
    "Expanded command details need a readable themed surface.",
  );
  assert.match(
    css,
    /button\[class~="bg-primary-solid"\][\s\S]{0,520}color:\s*var\(--ds-on-accent\)\s*!important/,
    "Current composer actions must retain computed accent foreground contrast.",
  );
  assert.match(
    css,
    /(?:__DREAM_SELECTOR_SHELL_MAIN__|main:is\(\.main-surface, \[data-app-shell-main-surface\], \[class\*="MainContentSurface"\]\))[\s\S]{0,180}\[data-vscode-context\]\[tabindex="0"\]:focus-visible[\s\S]{0,120}outline:\s*none\s*!important;/,
    "The non-interactive Codex route wrapper must not draw a window-sized focus outline.",
  );
  assert.match(
    css,
    /:not\(:has\(main:is\(\.main-surface, \[data-app-shell-main-surface\], \[class\*=\"MainContentSurface\"\]\)\)\)[\s\S]{0,120}\[data-ds-part="sidebar"\]/,
    "Core CSS must style the validated generic sidebar when the exact shell selector is absent.",
  );
  assert.match(
    css,
    /:not\(:has\(main:is\(\.main-surface, \[data-app-shell-main-surface\], \[class\*=\"MainContentSurface\"\]\)\)\)[\s\S]{0,180}\[data-ds-part="main"\]/,
    "Core CSS must paint a validated generic main surface.",
  );
  assert.match(
    css,
    /:not\(:has\(main:is\(\.main-surface, \[data-app-shell-main-surface\], \[class\*=\"MainContentSurface\"\]\)\)\)[\s\S]{0,120}\[data-ds-part="composer"\]/,
    "Core CSS must style the validated generic composer.",
  );
  // Every home/project selector must stay behind the root skin gate.  A
  // marker-class-to-:has() conversion must never leave native layout rules
  // active after pause/restore.
  const unscoped = unscopedCssRules(css).join("\n");
  assert.doesNotMatch(unscoped, /\[role="main"\]:has\(\[data-testid="home-icon"\]\)/);
  assert.doesNotMatch(unscoped, /\.group\\\/project-selector/);

  const home = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(home.payloadFor({ art: { safeArea: "left", taskMode: "banner" } }), home.context);
  const state = home.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(home.attrs.get("data-dream-skin"), "active");
  assert.equal(home.attrs.get("data-dream-shell"), "dark");
  assert.equal(home.attrs.get("data-ds-part"), "root");
  assert.equal(state.styleMode, "adopted");
  assert.equal(home.document.adoptedStyleSheets.length, 1);
  assert.equal(state.scope.baseState, "home");
  assert.equal(state.scope.level, "L1");

  // #16 regression contract: header-tint is decorative. When a Codex update
  // drops every legacy header fallback (as 26.1117 did) the renderer must
  // keep level L1 with an empty missingL1 — only the "header" theme part is
  // downgraded. A required anchor (shell-main) missing must still fail to L0.
  const headerless = makeFixture({ headerMissing: true });
  vm.runInNewContext(headerless.payloadFor(), headerless.context);
  const headerlessState = headerless.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(headerlessState.scope.level, "L1",
    "A missing decorative header must not downgrade the scope level (#16).");
  assert.equal(headerlessState.scope.missingL1.length, 0,
    "missingL1 must only ever list required anchors — header-tint is optional.");
  assert.equal(headerless.partFixtures.header.getAttribute("data-ds-part"), null,
    "Without a header anchor the decorative header part is simply not tagged.");

  const shellless = makeFixture({ shellMissing: true });
  vm.runInNewContext(shellless.payloadFor(), shellless.context);
  const shelllessState = shellless.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(shelllessState.scope.level, "L0",
    "A missing required shell-main anchor must still downgrade to L0.");
  assert.deepEqual([...shelllessState.scope.missingL1], ["shell-main"]);
  assert.equal(home.rootStyle.values.get("--dream-skin-brand-subtitle"), '"CODEX DREAM SKIN"');
  assert.equal(home.rootStyle.values.get("--dream-skin-status"), '"DREAM SKIN ONLINE"');
  assert.equal(home.rootStyle.values.get("--ds-theme-surface-radius"), "12px");
  assert.equal(home.rootStyle.values.get("--ds-theme-surface-opacity"), "1");
  assert.equal(home.rootStyle.values.get("--ds-theme-surface-blur"), "0px");
  const publicDefaults = {
    "--ds-theme-font-family": "system",
    "--ds-theme-font-scale": "1",
    "--ds-theme-surface-border-alpha": "0.14",
    "--ds-theme-surface-shadow": "soft",
    "--ds-theme-image-zoom": "1",
    "--ds-theme-image-dim": "0",
    "--ds-theme-image-task-intensity": "0.35",
    "--ds-theme-density-scale": "standard",
    "--ds-theme-motion-level": "standard",
  };
  for (const [variable, expected] of Object.entries(publicDefaults)) {
    assert.equal(home.rootStyle.values.get(variable), expected);
  }
  assert.equal(home.rootStyle.values.get("--ds-theme-image-focus-x"), "0.72");
  assert.equal(home.rootStyle.values.get("--ds-theme-image-focus-y"), "0.5");
  assert.equal(state.metrics.routePasses, 1);
  assert.equal(state.metrics.partPasses, 1);
  assert.equal(state.metrics.layoutReads, 0, "Runtime must not perform layout reads");
  assert.equal(home.rootClasses.writes.length, 0, "Runtime must not write classes");
  const partObserver = home.observers.find((observer) => observer.options?.childList);
  const rootObserver = home.observers.find((observer) => observer.options?.attributes);
  assert.ok(partObserver?.options?.subtree, "Dynamic parts require one subtree child-list observer");
  assert.ok(rootObserver && !rootObserver.options?.childList && !rootObserver.options?.subtree);
  const expectedParts = {
    sidebar: "sidebar",
    main: "main",
    header: "header",
    home: "home",
    homeHero: "home-hero",
    projectList: "project-list",
    thread: "thread",
    legacyMessage: "message",
    composer: "composer",
    composerToolbar: "composer-toolbar",
  };
  for (const [fixtureKey, part] of Object.entries(expectedParts)) {
    assert.equal(home.partFixtures[fixtureKey].getAttribute("data-ds-part"), part,
      `${part} must be exposed through the public Safe CSS bridge`);
  }
  assert.equal(home.partFixtures.main.closest('[data-app-shell-active-page="false"]'), null,
    "The original Home fixture retains legacy DOM without active-page markers.");

  const cached = makeFixture({ cachedPages: true });
  cached.window.navigator.platform = "Win32";
  cached.partFixtures.thread.clientWidth = 800;
  cached.partFixtures.thread.clientHeight = 600;
  vm.runInNewContext(cached.payloadFor({
    media: { type: "video", mime: "video/mp4", size: 12 },
  }), cached.context);
  const cachedState = cached.window.__CODEX_DREAM_SKIN_STATE__;
  const cachedParts = cached.partFixtures;
  assert.equal(cachedState.scope.baseState, "thread",
    "Cached Home and Settings preceding the active thread must not choose its scope.");
  assert.equal(cachedState.scope.level, "L1");
  for (const key of ["main", "header", "home", "homeHero", "composer", "composerToolbar"]) {
    assert.equal(cachedParts[key].getAttribute("data-ds-part"), null,
      `Inactive Home ${key} must not receive a public theme part.`);
  }
  assert.equal(cachedParts.activeMain.getAttribute("data-ds-part"), "main");
  assert.equal(cachedParts.activeComposer.getAttribute("data-ds-part"), "composer");
  assert.equal(cachedParts.thread.getAttribute("data-ds-part"), "thread");
  const cachedObserver = cached.observers.find((observer) => observer.options?.childList);
  assert.equal(cachedObserver.options.attributes, true,
    "Attribute-only route activation must be observed.");
  assert.ok(cachedObserver.options.attributeFilter.includes("data-app-shell-active-page"));
  assert.ok(!cachedObserver.options.attributeFilter.includes("data-ds-part")
    && !cachedObserver.options.attributeFilter.some((name) => name.startsWith("data-dream-has-"))
    && !cachedObserver.options.attributeFilter.includes("style"),
    "The part observer must ignore its own writes and native scroll positioning styles.");
  const switchCachedPage = (activeHome) => {
    cachedParts.homePage.setAttribute("data-app-shell-active-page", String(activeHome));
    cachedParts.threadPage.setAttribute("data-app-shell-active-page", String(!activeHome));
    cachedObserver.callback([cachedParts.homePage, cachedParts.threadPage].map((target) => ({
      type: "attributes", attributeName: "data-app-shell-active-page", target,
    })));
    cached.flushTimers(80);
  };
  const video = cached.videoElements[0];
  assert.ok(video.parentElement === cachedParts.thread, "Mount inside the active Windows timeline");
  switchCachedPage(true);
  assert.ok(video.parentElement === cached.document.body, "Leave the inactive cached timeline");
  assert.equal(cachedState.scope.baseState, "home",
    "Activating cached Home must refresh scope even though its icon is intentionally hidden.");
  assert.equal(cachedState.scope.level, "L1");
  assert.equal(cachedParts.home.getAttribute("data-ds-part"), "home");
  assert.equal(cachedParts.composer.getAttribute("data-ds-part"), "composer");
  assert.equal(cachedParts.activeMain.getAttribute("data-ds-part"), null);
  assert.equal(cachedParts.activeComposer.getAttribute("data-ds-part"), null);
  assert.equal(cachedParts.thread.getAttribute("data-ds-part"), null);
  switchCachedPage(false);
  assert.ok(video.parentElement === cachedParts.thread, "Follow the reactivated timeline");
  assert.equal(cached.videoElements.length, 1, "Reuse the player across cached route changes");
  assert.equal(cachedState.scope.baseState, "thread");
  assert.equal(cachedParts.home.getAttribute("data-ds-part"), null);
  assert.equal(cachedParts.composer.getAttribute("data-ds-part"), null);
  assert.equal(cachedParts.activeComposer.getAttribute("data-ds-part"), "composer");
  assert.equal(cachedState.metrics.routePasses, 3,
    "Both attribute-only route changes must refresh scope once.");
  assert.equal(cachedState.metrics.layoutReads, 0);
  // A stale marker from an older injection is absent from the current part set.
  // Cleanup must still remove it from an inactive page through the full DOM.
  cachedParts.homeIcon.setAttribute("data-ds-part", "home-hero");
  assert.equal(cachedState.cleanup(), true);
  assert.ok([...cached.domNodes].every((node) => node.getAttribute("data-ds-part") === null),
    "Cleanup must remove active parts and stale markers inside inactive pages.");

  const composerBridgeCss = `@layer dreamskin-community {
    [data-ds-part="composer"] {
      --ds-community-composer-border-color: rgba(255, 255, 255, 0.28) !important;
      --ds-community-composer-border-width: 1px !important;
      --ds-community-composer-border-style: solid !important;
    }
  }`;
  const bridgedComposer = makeFixture({ nativeAppearance: "dark" });
  bridgedComposer.partFixtures.composer.style.setProperty("border-color", "red");
  bridgedComposer.partFixtures.composer.style.setProperty("border-width", "2px", "important");
  bridgedComposer.partFixtures.composer.style.setProperty("border-style", "dashed");
  vm.runInNewContext(bridgedComposer.payloadFor({}, composerBridgeCss), bridgedComposer.context);
  for (const property of ["border-color", "border-width", "border-style"]) {
    assert.equal(
      bridgedComposer.partFixtures.composer.style.getPropertyValue(property),
      `var(--ds-community-composer-${property})`,
      `${property} must be bridged to the validated community cascade`,
    );
    assert.equal(bridgedComposer.partFixtures.composer.style.getPropertyPriority(property), "important");
  }
  assert.equal(bridgedComposer.window.__CODEX_DREAM_SKIN_STATE__.cleanup(), true);
  assert.equal(bridgedComposer.partFixtures.composer.style.getPropertyValue("border-color"), "red");
  assert.equal(bridgedComposer.partFixtures.composer.style.getPropertyPriority("border-width"), "important");

  const petOverlay = makeFixture({ nativeAppearance: "dark", initialRoute: "/avatar-overlay" });
  vm.runInNewContext(petOverlay.payloadFor(), petOverlay.context);
  assert.equal(petOverlay.window.__CODEX_DREAM_SKIN_STATE__, undefined,
    "The avatar overlay must reject Dream Skin before installing renderer state.");
  assert.equal(petOverlay.window.__CODEX_DREAM_SKIN_DISABLED__, true);
  assert.equal(petOverlay.document.adoptedStyleSheets.length, 0);
  assert.equal(petOverlay.attrs.get("data-dream-skin"), undefined);

  const petComposition = makeFixture({
    nativeAppearance: "dark", pathname: "/avatar-overlay-composition-surface.html",
  });
  vm.runInNewContext(petComposition.payloadFor(), petComposition.context);
  assert.equal(petComposition.window.__CODEX_DREAM_SKIN_STATE__, undefined,
    "Pet composition surfaces must remain transparent and unthemed.");
  assert.equal(petComposition.document.adoptedStyleSheets.length, 0);

  const navigatedPet = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(navigatedPet.payloadFor(), navigatedPet.context);
  navigatedPet.context.location.pathname = "/avatar-overlay-composition-surface.html";
  vm.runInNewContext(navigatedPet.payloadFor(), navigatedPet.context);
  assert.equal(navigatedPet.window.__CODEX_DREAM_SKIN_STATE__, undefined,
    "Reapplying on a Pet route must clean an older renderer injection.");
  assert.equal(navigatedPet.document.adoptedStyleSheets.length, 0);
  assert.equal(navigatedPet.attrs.get("data-dream-skin"), undefined);
  assert.equal(navigatedPet.revoked.length, 1,
    "Pet cleanup must revoke the previous wallpaper blob URL.");
  const dynamicMessage = home.addDynamicMessage();
  partObserver.callback([{ type: "childList" }]);
  home.flushTimers(80);
  assert.equal(dynamicMessage.getAttribute("data-ds-part"), "message");
  assert.equal(state.metrics.routePasses, 2,
    "DOM mutations must refresh SPA route scope alongside public parts");

  const modernMessages = makeFixture({ nativeAppearance: "dark", modernMessages: true });
  vm.runInNewContext(modernMessages.payloadFor(), modernMessages.context);
  assert.equal(modernMessages.partFixtures.legacyMessage.getAttribute("data-ds-part"), "message",
    "The legacy message role attribute must remain supported.");
  assert.equal(modernMessages.partFixtures.userMessage.getAttribute("data-ds-part"), null,
    "Codex 26.818 full-width user anchors must not receive the public message part.");
  assert.equal(modernMessages.partFixtures.userMessageBubble.getAttribute("data-ds-part"), "message",
    "Codex 26.818 user bubbles must expose the public message part at their adaptive boundary.");
  assert.equal(modernMessages.partFixtures.assistantMessage.getAttribute("data-ds-part"), "message",
    "Codex 26.727 assistant message containers must expose the public message part.");

  const generic = makeFixture({ nativeAppearance: "dark", generic: true });
  vm.runInNewContext(generic.payloadFor(), generic.context);
  assert.equal(generic.partFixtures.sidebar.getAttribute("data-ds-part"), "sidebar");
  assert.equal(generic.partFixtures.main.getAttribute("data-ds-part"), "main");
  assert.equal(generic.partFixtures.composer.getAttribute("data-ds-part"), "composer");
  assert.equal(generic.partFixtures.input.getAttribute("data-ds-part"), null,
    "The composer wrapper, not its input, should receive the public part when available.");
  assert.equal(generic.partFixtures.unrelatedAside.getAttribute("data-ds-part"), null,
    "An aside inside the main content must not be exposed as the app sidebar.");
  assert.equal(generic.partFixtures.dialogInput.getAttribute("data-ds-part"), null,
    "Dialog inputs must not be mistaken for the app composer.");

  const modernComposer = makeFixture({
    nativeAppearance: "dark", generic: true, modernComposerLayout: true,
  });
  vm.runInNewContext(modernComposer.payloadFor(), modernComposer.context);
  assert.equal(modernComposer.partFixtures.composer.getAttribute("data-ds-part"), "composer",
    "The ComposerLayoutRoot wrapper must receive the public composer part.");
  assert.equal(modernComposer.partFixtures.composerFooter.getAttribute("data-ds-part"), null,
    "The broad composer fallback must not stop at ComposerLayoutFooter.");

  const genericSearch = makeFixture({
    nativeAppearance: "dark", generic: true, genericComposer: false, genericSearch: true,
  });
  vm.runInNewContext(genericSearch.payloadFor(), genericSearch.context);
  assert.equal(genericSearch.partFixtures.searchForm.getAttribute("data-ds-part"), null,
    "A generic search form must not be exposed as the app composer.");
  assert.equal(genericSearch.partFixtures.searchInput.getAttribute("data-ds-part"), null,
    "A generic search textbox must not be exposed as the app composer.");

  const genericSearchBeforeComposer = makeFixture({
    nativeAppearance: "dark", generic: true, genericComposer: true, genericSearch: true,
  });
  vm.runInNewContext(
    genericSearchBeforeComposer.payloadFor(), genericSearchBeforeComposer.context,
  );
  assert.equal(
    genericSearchBeforeComposer.partFixtures.searchInput.getAttribute("data-ds-part"), null,
    "A preceding search textbox must remain unmarked.",
  );
  assert.equal(
    genericSearchBeforeComposer.partFixtures.composer.getAttribute("data-ds-part"), "composer",
    "A preceding search textbox must not hide the real semantic composer.",
  );

  const genericHome = makeFixture({ nativeAppearance: "dark", generic: true, genericHome: true });
  vm.runInNewContext(genericHome.payloadFor(), genericHome.context);
  assert.equal(genericHome.partFixtures.main.getAttribute("data-ds-part"), "home",
    "The specific home part must win when generic home and main are one node.");
  assert.equal(genericHome.window.__CODEX_DREAM_SKIN_STATE__.scope.baseState, "home");

  const full = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(full.payloadFor({ art: { taskMode: "full" } }), full.context);
  assert.equal(full.attrs.get("data-dream-task-mode"), "full");
  assert.equal(full.attrs.get("data-dream-art-task-mode"), "full");

  // Wallpaper-only (renderer default): the official UI stays untouched — no
  // wallpaper-derived accent, no --ds-* palette or font writes, no shape or
  // layout tokens — while the wallpaper layers, surface transparency and the
  // user alpha knob remain live. The CSS side mirrors this split through
  // html[data-dream-ui], asserted in the static block above.
  const wallpaper = makeFixture({ nativeAppearance: "dark" });
  const wallpaperPayload = wallpaper
    .payloadFor({ userTransparency: 40, colors: { panel: "#1e1e1e55" } })
    .replace(',"ui":"full"', "");
  vm.runInNewContext(wallpaperPayload, wallpaper.context);
  const wallpaperState = wallpaper.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(wallpaper.attrs.get("data-dream-ui"), "wallpaper-only",
    "A theme.json without ui must default to wallpaper-only.");
  const framed = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(framed.payloadFor({
    ui: "wallpaper-only",
    artMetadata: { ratio: 0.5 },
    wallpaperFraming: { mode: "cover", zoom: 2, x: 0.25, y: 0 },
  }), framed.context);
  assert.equal(framed.rootStyle.values.get("--dream-wallpaper-position"), "25% 0%");
  assert.equal(framed.rootStyle.values.get("--dream-wallpaper-image-size"), "max(200vw, 100vh) auto");
  assert.equal(framed.rootStyle.values.get("--dream-wallpaper-view-box"), "inset(0% 37.5% 50% 12.5%)");
  framed.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  assert.equal(framed.rootStyle.values.has("--dream-wallpaper-view-box"), false);
  assert.equal(wallpaperState.ui, "wallpaper-only");
  assert.equal(wallpaper.attrs.get("data-dream-skin"), "active");
  for (const variable of [
    "--ds-bg", "--ds-panel", "--ds-panel-2", "--ds-green", "--ds-lime", "--ds-cyan",
    "--ds-purple", "--ds-text", "--ds-muted", "--ds-line", "--ds-on-accent",
    "--ds-accent-rgb", "--ds-panel-rgb", "--ds-theme-color-accent", "--ds-theme-color-text",
    "--ds-theme-font-family", "--ds-theme-font-scale", "--ds-theme-surface-radius",
    "--ds-theme-surface-shadow", "--ds-theme-density-scale", "--ds-theme-motion-level",
    "--dream-skin-name", "--dream-skin-tagline", "--dream-skin-quote",
  ]) {
    assert.equal(wallpaper.rootStyle.values.has(variable), false,
      `${variable} must not be written in wallpaper-only mode`);
  }
  assert.equal(Number(wallpaper.rootStyle.values.get("--ds-user-surface-alpha")), 0.6,
    "The user transparency knob stays live in wallpaper-only mode");
  assert.equal(Number(wallpaper.rootStyle.values.get("--ds-upload-panel-alpha")), 0.6);
  assert.equal(wallpaper.attrs.get("data-dream-upload-alpha"), "true");
  assert.equal(wallpaper.partFixtures.sidebar.getAttribute("data-ds-part"), "sidebar",
    "The Safe CSS part bridge stays available in wallpaper-only mode");
  assert.ok(wallpaper.document.adoptedStyleSheets.length === 1);

  const wallpaperVideo = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(wallpaperVideo.payloadFor({
    ui: "wallpaper-only",
    media: { type: "video", mime: "video/mp4", size: 12 },
  }), wallpaperVideo.context);
  assert.equal(wallpaperVideo.attrs.get("data-dream-ui"), "wallpaper-only");
  assert.equal(wallpaperVideo.videoElements.length, 1,
    "The video wallpaper layer stays active in wallpaper-only mode");
  assert.equal(wallpaperVideo.videoElements[0].parentElement, wallpaperVideo.document.body);
  assert.equal(wallpaperVideo.rootStyle.values.has("--ds-green"), false,
    "Video wallpaper sessions must not adopt a wallpaper-derived accent");

  // Persisted media.opacity must populate --dream-wallpaper-reveal on initial
  // mount so static image wallpapers (and restarted video sessions) honor the
  // saved reveal without waiting for a live slider drag.
  const wallpaperStaticReveal = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(wallpaperStaticReveal.payloadFor({
    ui: "wallpaper-only",
    media: { type: "image", opacity: 0.45 },
  }), wallpaperStaticReveal.context);
  assert.equal(wallpaperStaticReveal.rootStyle.values.get("--dream-wallpaper-reveal"), "0.45");
  assert.equal(wallpaperStaticReveal.rootStyle.values.get("--dream-wallpaper-cover"), "55%");
  assert.equal(wallpaperStaticReveal.window.__CODEX_DREAM_SKIN_STATE__.setWallpaperReveal(0.8), 0.8);
  assert.equal(wallpaperStaticReveal.window.__CODEX_DREAM_SKIN_STATE__.config.wallpaperReveal, 0.8);
  assert.equal(wallpaperStaticReveal.rootStyle.values.get("--dream-wallpaper-reveal"), "0.80");
  assert.equal(wallpaperStaticReveal.rootStyle.values.get("--dream-wallpaper-cover"), "20%");

  const explicitFull = makeFixture({ nativeAppearance: "dark" });
  const explicitFullResult = vm.runInNewContext(
    explicitFull.payloadFor({ ui: "full" }), explicitFull.context,
  );
  assert.equal(explicitFullResult.ui, "full");
  assert.equal(explicitFull.attrs.get("data-dream-ui"), "full");
  assert.equal(explicitFull.rootStyle.values.get("--ds-theme-surface-radius"), "12px",
    "full mode keeps writing the reskin tokens");

  // Full image themes follow native light/dark switches in place without
  // discarding either explicit concentration control: the user transparency
  // override and the live wallpaper reveal must survive theme reapplication.
  const fullImageTheme = {
    appearance: "auto",
    ui: "full",
    art: { safeArea: "left", taskMode: "ambient" },
    media: { type: "image", opacity: 0.35 },
    userTransparency: 65,
    colors: { panel: "#ff336633", background: "#33ff6640", panelAlt: "#3366ff4d" },
  };
  const fullImage = makeFixture({ nativeAppearance: "dark" });
  fullImage.attrs.set("data-theme", "dark");
  vm.runInNewContext(fullImage.payloadFor(fullImageTheme), fullImage.context);
  const fullImageState = fullImage.window.__CODEX_DREAM_SKIN_STATE__;
  const expectedUserAlpha = (100 - fullImageTheme.userTransparency) / 100;
  let expectedWallpaperReveal = fullImageTheme.media.opacity;
  const switchFullImageShell = (shell) => {
    fullImage.attrs.set("data-theme", shell);
    fullImage.observers
      .find((observer) => observer.options?.attributeFilter?.includes("data-theme"))
      .callback([]);
    fullImage.flushTimers(64);
  };
  const assertFullImageOverrides = (expectedShell) => {
    assert.equal(fullImage.attrs.get("data-dream-shell"), expectedShell);
    assert.equal(fullImage.attrs.get("data-dream-ui"), "full",
      "Full image themes must retain their reskin mode across light/dark switches.");
    assert.equal(fullImage.attrs.get("data-dream-upload-alpha"), "true");
    assert.equal(Number(fullImage.rootStyle.values.get("--ds-home-art-alpha")), expectedUserAlpha);
    assert.equal(Number(fullImage.rootStyle.values.get("--ds-user-surface-alpha")), expectedUserAlpha,
      "Explicit user transparency must survive light/dark theme reapplication.");
    for (const name of ["--ds-upload-panel-alpha", "--ds-upload-bg-alpha", "--ds-upload-panel-alt-alpha"]) {
      assert.equal(Number(fullImage.rootStyle.values.get(name)), expectedUserAlpha,
        `${name} must keep the explicit user transparency override.`);
    }
    assert.equal(Number(fullImage.rootStyle.values.get("--dream-wallpaper-reveal")), expectedWallpaperReveal,
      "The active wallpaper concentration must survive light/dark theme reapplication.");
    assert.equal(fullImage.rootStyle.values.get("--dream-wallpaper-cover"),
      `${Math.round((1 - expectedWallpaperReveal) * 100)}%`);
    assert.equal(fullImageState.config.wallpaperReveal, expectedWallpaperReveal);
    assert.equal(fullImage.attrs.get("data-dream-art-dim"), expectedWallpaperReveal < 1 ? "true" : undefined);
    assert.ok(fullImage.rootStyle.values.get("--dream-skin-art")?.startsWith('url("blob:'),
      "The image wallpaper layer must stay installed across light/dark switches.");
  };
  assertFullImageOverrides("dark");
  expectedWallpaperReveal = 0.72;
  assert.equal(fullImageState.setWallpaperReveal(expectedWallpaperReveal), expectedWallpaperReveal);
  switchFullImageShell("light");
  assert.strictEqual(fullImage.window.__CODEX_DREAM_SKIN_STATE__, fullImageState,
    "A native appearance switch must update the same full image install in place.");
  assertFullImageOverrides("light");
  switchFullImageShell("dark");
  assertFullImageOverrides("dark");
  fullImageState.ensure({ root: true });
  assertFullImageOverrides("dark");
  for (expectedWallpaperReveal of [0, 0.4, 1]) {
    fullImageState.setWallpaperReveal(expectedWallpaperReveal);
    assertFullImageOverrides("dark");
  }
  fullImageState.cleanup();

  const landscape = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(landscape.payloadFor({
    artMetadata: { wide: false, aspect: "wide", focusX: 0.5, focusY: 0.5, taskMode: "ambient" },
  }), landscape.context);
  assert.equal(landscape.attrs.get("data-dream-art-wide"), "true",
    "Landscape artwork classified as wide must use the immersive layout without requiring 16:9.");

  const explicitColors = {
    background: "#abc",
    panel: "#abcd",
    panelAlt: "#11223344",
    accent: "#010203",
    accentAlt: "rgba(4, 5, 6, .5)",
    secondary: "rgb(999, 2, 3)",
    highlight: "#abcdef",
    text: "#000",
    muted: "#fff8",
    line: "rgba(7, 8, 9, .25)",
  };
  const explicitLight = makeFixture({ nativeAppearance: "light" });
  vm.runInNewContext(explicitLight.payloadFor({
    appearance: "auto",
    colorMode: "explicit",
    explicitColorKeys: Object.keys(explicitColors),
    colors: explicitColors,
  }), explicitLight.context);
  const renderedColors = {
    background: "--ds-bg",
    panel: "--ds-panel",
    panelAlt: "--ds-panel-2",
    accent: "--ds-green",
    accentAlt: "--ds-lime",
    secondary: "--ds-cyan",
    highlight: "--ds-purple",
    text: "--ds-text",
    muted: "--ds-muted",
    line: "--ds-line",
  };
  for (const [key, variable] of Object.entries(renderedColors)) {
    assert.equal(explicitLight.rootStyle.values.get(variable), explicitColors[key],
      `Light auto appearance must preserve explicit ${key}`);
  }
  const publicColorVariables = {
    "--ds-theme-color-background": "background",
    "--ds-theme-color-panel": "panel",
    "--ds-theme-color-panel-alt": "panelAlt",
    "--ds-theme-color-accent": "accent",
    "--ds-theme-color-accent-alt": "accentAlt",
    "--ds-theme-color-secondary": "secondary",
    "--ds-theme-color-highlight": "highlight",
    "--ds-theme-color-text": "text",
    "--ds-theme-color-muted": "muted",
    "--ds-theme-color-line": "line",
  };
  for (const [variable, colorKey] of Object.entries(publicColorVariables)) {
    const backgroundValues = {
      background: `rgb(170 187 204 / ${221 / 255})`,
      panel: `rgb(170 187 204 / ${221 / 255})`,
      panelAlt: `rgb(17 34 51 / ${68 / 255})`,
    };
    assert.equal(explicitLight.rootStyle.values.get(variable), backgroundValues[colorKey] ?? explicitColors[colorKey],
      `${variable} must expose resolved background alpha and unchanged foreground colors`);
  }
  const renderedRgb = {
    "--ds-bg-rgb": "170 187 204",
    "--ds-panel-rgb": "170 187 204",
    "--ds-panel-2-rgb": "17 34 51",
    "--ds-accent-rgb": "1 2 3",
    "--ds-accent-alt-rgb": "4 5 6",
    "--ds-secondary-rgb": "255 2 3",
    "--ds-highlight-rgb": "171 205 239",
    "--ds-text-rgb": "0 0 0",
    "--ds-muted-rgb": "255 255 255",
    "--ds-line-rgb": "7 8 9",
  };
  for (const [variable, expected] of Object.entries(renderedRgb)) {
    assert.equal(explicitLight.rootStyle.values.get(variable), expected,
      `${variable} must support official hex forms and clamp RGB channels`);
  }

  const contrastCases = [
    { accent: "#ffffff", lightInk: "rgb(0 0 0)", darkInk: "rgb(0 0 0)" },
    { accent: "#000000", lightInk: "rgb(255 255 255)", darkInk: "rgb(255 255 255)" },
    { accent: "#fff0", lightInk: "rgb(0 0 0)", darkInk: "rgb(255 255 255)" },
    { accent: "#00000000", lightInk: "rgb(0 0 0)", darkInk: "rgb(255 255 255)" },
    { accent: "rgba(255, 255, 255, 0.05)", lightInk: "rgb(0 0 0)", darkInk: "rgb(255 255 255)" },
    { accent: "rgba(999, 999, 999, 0.1)", lightInk: "rgb(0 0 0)", darkInk: "rgb(255 255 255)" },
  ];
  for (const nativeAppearance of ["light", "dark"]) {
    for (const { accent, lightInk, darkInk } of contrastCases) {
      const contrast = makeFixture({ nativeAppearance });
      vm.runInNewContext(contrast.payloadFor({
        appearance: "auto",
        colorMode: "explicit",
        explicitColorKeys: ["accent"],
        colors: { accent },
      }), contrast.context);
      assert.equal(contrast.rootStyle.values.get("--ds-green"), accent);
      assert.equal(
        contrast.rootStyle.values.get("--ds-on-accent"),
        nativeAppearance === "light" ? lightInk : darkInk,
        `Explicit ${accent} must keep readable button text in the ${nativeAppearance} shell`,
      );
    }
  }

  for (const { nativeAppearance, panel, expectedInk } of [
    { nativeAppearance: "light", panel: "#0000", expectedInk: "rgb(255 255 255)" },
    { nativeAppearance: "dark", panel: "#fff0", expectedInk: "rgb(255 255 255)" },
  ]) {
    const transparentSurfaces = makeFixture({ nativeAppearance });
    vm.runInNewContext(transparentSurfaces.payloadFor({
      appearance: "auto",
      colorMode: "explicit",
      explicitColorKeys: ["panel", "accent"],
      colors: {
        panel,
        accent: "rgba(0, 0, 0, 0)",
      },
    }), transparentSurfaces.context);
    assert.equal(
      transparentSurfaces.rootStyle.values.get("--ds-on-accent"),
      expectedInk,
      `Transparent accent ink must model the ${panel} composer background alpha`,
    );
  }

  const adaptiveAccent = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(adaptiveAccent.payloadFor({
    colorMode: "explicit",
    explicitColorKeys: ["accent"],
    colors: { accent: "#ffffff" },
  }), adaptiveAccent.context);
  assert.equal(adaptiveAccent.rootStyle.values.get("--ds-on-accent"), "rgb(0 0 0)");
  vm.runInNewContext(adaptiveAccent.payloadFor(), adaptiveAccent.context);
  assert.equal(adaptiveAccent.rootStyle.values.has("--ds-on-accent"), false,
    "Reapplying an adaptive accent must restore the shell-specific CSS foreground default");

  rootObserver.callback([]);
  home.flushTimers(64);
  assert.equal(state.metrics.routePasses, 2, "Attribute safety pass must not be a route pass");
  const navigationHandler = home.listeners.get("navigation:navigate");
  assert.equal(typeof navigationHandler, "function");
  navigationHandler();
  home.flushTimers(180);
  assert.equal(state.metrics.navigationEvents, 1);
  assert.equal(state.metrics.routePasses, 3);

  const settings = makeFixture({ nativeAppearance: "light", settings: true });
  vm.runInNewContext(settings.payloadFor(), settings.context);
  assert.equal(settings.window.__CODEX_DREAM_SKIN_STATE__.scope.baseState, "settings");
  assert.equal(settings.window.__CODEX_DREAM_SKIN_STATE__.scope.level, "L0");
  assert.equal(settings.attrs.get("data-dream-skin"), "active");
  assert.equal(settings.document.adoptedStyleSheets.length, 1);

  const currentSettings = makeFixture({ nativeAppearance: "light", settingsPanel: true });
  vm.runInNewContext(currentSettings.payloadFor(), currentSettings.context);
  const currentSettingsScope = currentSettings.window.__CODEX_DREAM_SKIN_STATE__.scope;
  assert.equal(currentSettingsScope.baseState, "settings",
    "Codex 26.727 general-settings must classify as Settings without legacy appearance controls.");
  assert.equal(currentSettingsScope.level, "L0");
  assert.equal(currentSettingsScope.missingL1.length, 0);
  assert.equal(currentSettings.attrs.get("data-dream-skin"), "active");
  assert.equal(currentSettings.document.adoptedStyleSheets.length, 1);

  const alphaNames = ["--ds-upload-panel-alpha", "--ds-upload-bg-alpha", "--ds-upload-panel-alt-alpha"];
  for (const [panel, expected] of [["#1e1e1e55", 85 / 255], ["#1230", 0], ["#123f", 1],
    ["rgba(30, 30, 30, 0)", 0], ["rgba(30, 30, 30, 1)", 1], ["rgba(30, 30, 30, .4)", 0.4]]) {
    const uploaded = makeFixture();
    vm.runInNewContext(uploaded.payloadFor({ colorMode: "explicit", colors: { panel } }), uploaded.context);
    assert.equal(uploaded.attrs.get("data-dream-upload-alpha"), "true");
    for (const name of alphaNames) assert.equal(Number(uploaded.rootStyle.values.get(name)), expected, name);
    assert.equal(uploaded.rootStyle.values.get("--ds-theme-surface-opacity"), "1",
      "Background alpha must not change public element opacity");
    vm.runInNewContext(uploaded.payloadFor({ colors: { panel: "#1e1e1e" } }), uploaded.context);
    assert.equal(uploaded.attrs.get("data-dream-upload-alpha"), "true");
    for (const name of alphaNames) assert.equal(uploaded.rootStyle.values.get(name), "0.7",
      "Switching back to legacy colors must restore default30% transparency");
  }
  for (const theme of [{}, { colors: { panel: "#123" } }, { colors: { panel: "rgb(30, 30, 30)" } },
    { colors: { panel: "#1e1e1e55" }, explicitColorKeys: [] }]) {
    const legacyAlpha = makeFixture();
    vm.runInNewContext(legacyAlpha.payloadFor(theme), legacyAlpha.context);
    assert.equal(legacyAlpha.attrs.get("data-dream-upload-alpha"), "true");
    for (const name of alphaNames) assert.equal(legacyAlpha.rootStyle.values.get(name), "0.7");
  }
  const specificAlpha = makeFixture();
  vm.runInNewContext(specificAlpha.payloadFor({ colorMode: "explicit", colors: {
    panel: "#1e1e1e55", background: "#0000", panelAlt: "rgba(40, 40, 40, 1)",
  } }), specificAlpha.context);
  assert.equal(specificAlpha.rootStyle.values.get("--ds-upload-bg-alpha"), "0");
  assert.equal(specificAlpha.rootStyle.values.get("--ds-upload-panel-alt-alpha"), "1");
  specificAlpha.window.__CODEX_DREAM_SKIN_STATE__.cleanup();
  assert.equal(specificAlpha.attrs.has("data-dream-upload-alpha"), false);
  for (const name of alphaNames) assert.equal(specificAlpha.rootStyle.values.has(name), false);
  const backgroundOnly = makeFixture();
  vm.runInNewContext(backgroundOnly.payloadFor({ colors: { background: "#0008" } }), backgroundOnly.context);
  assert.equal(backgroundOnly.attrs.get("data-dream-upload-alpha"), "true");
  assert.equal(backgroundOnly.rootStyle.values.get("--ds-upload-panel-alpha"), "0.7");
  assert.equal(backgroundOnly.rootStyle.values.get("--ds-upload-panel-alt-alpha"), "0.7");
  assert.equal(Number(backgroundOnly.rootStyle.values.get("--ds-upload-bg-alpha")), 136 / 255);

  const predicates = makeFixture();
  const nativeQueryAll = predicates.document.querySelectorAll;
  const editorOwned = predicates.partFixtures.composer;
  const originalClosest = editorOwned.closest.bind(editorOwned);
  editorOwned.closest = (selector) => selector === '[contenteditable="true"], .ProseMirror'
    ? editorOwned : originalClosest(selector);
  let predicateMatches = [predicates.partFixtures.main, editorOwned];
  const mainMatches = predicates.partFixtures.main.matches.bind(predicates.partFixtures.main);
  predicates.partFixtures.main.matches = (selector) => selector === ':has([role="main"])'
    ? predicateMatches.includes(predicates.partFixtures.main) : mainMatches(selector);
  editorOwned.matches = (selector) => selector === ':has([role="main"])';
  predicates.document.querySelectorAll = (selector) => selector === '[role="main"]'
    ? [...(predicateMatches.includes(predicates.partFixtures.main) ? [predicates.partFixtures.home] : []),
        { parentElement: editorOwned }]
    : nativeQueryAll(selector);
  vm.runInNewContext(predicates.payloadFor({}, '.fixture:has([role="main"]) { color: red; }'), predicates.context);
  const predicateState = predicates.window.__CODEX_DREAM_SKIN_STATE__;
  const predicateObserver = predicates.observers.find((observer) => observer.options?.childList);
  const predicateCss = predicates.document.adoptedStyleSheets[0].text;
  assert.ok(!predicateCss.includes(':has('), "Stylesheet must not retain structural :has invalidation");
  const marker = predicateCss.match(/\[(data-dream-has-\d+)\]/)[1];
  assert.equal(predicates.partFixtures.main.getAttribute(marker), "true");
  assert.equal(editorOwned.getAttribute(marker), null,
    "Never decorate native editor DOM: ProseMirror normalizes unexpected attributes");
  const beforePredicates = predicateState.metrics.predicatePasses;
  predicateObserver.callback([{ type: "attributes", attributeName: "class", oldValue: "scrolling", target: predicates.partFixtures.main }]);
  predicates.flushTimers(100);
  assert.equal(predicateState.metrics.predicatePasses, beforePredicates,
    "Unrelated native scroll classes must not rescan structural selectors");
  predicates.partFixtures.main.setAttribute("class", "MainContentSurfacea scrolled");
  predicateObserver.callback([{ type: "attributes", attributeName: "class", oldValue: "MainContentSurfacea", target: predicates.partFixtures.main }]);
  predicateObserver.callback([{ type: "attributes", attributeName: "role", oldValue: null, target: predicates.partFixtures.home }]);
  predicates.flushTimers(100);
  assert.equal(predicateState.metrics.predicatePasses, beforePredicates,
    "Existing shell classes and unchanged attributes must not turn scrolling into rescans");
  predicateMatches = [];
  predicateObserver.callback([{ type: "attributes", attributeName: "role", target: predicates.partFixtures.home }]);
  predicates.flushTimers(100);
  assert.equal(predicates.partFixtures.main.getAttribute(marker), null,
    "Structural attribute changes must invalidate cached matches");
  predicateMatches = [predicates.partFixtures.main];
  for (let i = 0; i < 5; i++) predicateObserver.callback([{ type: "childList" }]);
  predicates.flushTimers(100);
  assert.equal(predicateState.metrics.predicatePasses, beforePredicates + 2,
    "Streaming DOM bursts must coalesce into one predicate pass");
  predicates.partFixtures.main.parentElement = null;
  predicateState.cleanup();
  assert.equal(predicates.partFixtures.main.getAttribute(marker), null,
    "Cleanup must remove private markers from detached routes too");

  const localBackgrounds = makeFixture();
  const communityCss = `@layer dreamskin-community {
  html[data-dream-skin="active"] [data-ds-part="sidebar"] {
    background-color: #123456 !important;
    color: #abcdef !important;
    opacity: .8 !important;
  }
  html[data-dream-skin="active"] [data-ds-part="composer"] {
    background-color: rgba(12%, 24%, 36%, 45%) !important;
  }
  html[data-dream-skin="active"] [data-ds-part="main"] {
    background-color: transparent !important;
  }
}`;
  vm.runInNewContext(localBackgrounds.payloadFor({}, communityCss), localBackgrounds.context);
  const adaptedCss = localBackgrounds.document.adoptedStyleSheets[0].text;
  assert.ok(adaptedCss.includes("rgb(from #123456 r g b / var(--ds-user-surface-alpha, 0.70))"));
  assert.ok(adaptedCss.includes("rgb(from rgba(12%, 24%, 36%, 45%) r g b / var(--ds-user-surface-alpha, alpha))"));
  assert.ok(adaptedCss.includes("background-color: transparent !important;"));
  assert.ok(adaptedCss.includes("color: #abcdef !important;"));
  assert.ok(adaptedCss.includes("opacity: .8 !important;"));

  for (const transparency of [0, 30, 75, 100]) {
    const custom = makeFixture();
    vm.runInNewContext(custom.payloadFor({ userTransparency: transparency, colors: {
      panel: "#1e1e1e55", background: "#0000", panelAlt: "rgba(40, 40, 40, 1)",
      text: "#fafafa",
    } }), custom.context);
    for (const name of alphaNames) assert.equal(Number(custom.rootStyle.values.get(name)), (100 - transparency) / 100);
    assert.equal(custom.rootStyle.values.get("--ds-user-surface-alpha"), String((100 - transparency) / 100));
    assert.equal(custom.rootStyle.values.get("--ds-theme-surface-opacity"), "1");
    assert.equal(custom.rootStyle.values.get("--ds-theme-color-text"), "#fafafa");
    vm.runInNewContext(custom.payloadFor({ colors: { panel: "#1e1e1e55" } }), custom.context);
    assert.equal(Number(custom.rootStyle.values.get("--ds-upload-panel-alpha")), 85 / 255);
    assert.equal(custom.rootStyle.values.has("--ds-user-surface-alpha"), false,
      "Reset/switch must remove a previous user override");
  }
  for (const invalid of [-1, 101, "30", null]) {
    const custom = makeFixture();
    vm.runInNewContext(custom.payloadFor({ userTransparency: invalid }), custom.context);
    assert.equal(custom.rootStyle.values.get("--ds-upload-panel-alpha"), "0.7");
  }

  for (const nativeTheme of ["dark", "light"]) {
    const opposite = nativeTheme === "dark" ? "light" : "dark";
    const modernAppearance = makeFixture({ nativeAppearance: opposite });
    modernAppearance.attrs.set("data-theme", nativeTheme);
    const modernResult = vm.runInNewContext(modernAppearance.payloadFor(), modernAppearance.context);
    assert.equal(modernResult.shell, nativeTheme,
      "Native data-theme must beat legacy classes and OS preference for auto themes");
    assert.equal(modernAppearance.attrs.get("data-dream-shell"), nativeTheme);

    modernAppearance.rootClasses.remove("electron-dark", "electron-light");
    modernAppearance.attrs.set("data-theme", opposite);
    modernAppearance.observers.find((observer) => observer.options?.attributes).callback([]);
    modernAppearance.flushTimers();
    assert.equal(modernAppearance.attrs.get("data-dream-shell"), opposite,
      "An existing auto theme must follow native data-theme changes without reinjection");

    const fixedAppearance = makeFixture({ nativeAppearance: nativeTheme });
    fixedAppearance.attrs.set("data-theme", nativeTheme);
    vm.runInNewContext(fixedAppearance.payloadFor({ appearance: opposite }), fixedAppearance.context);
    assert.equal(fixedAppearance.attrs.get("data-dream-shell"), opposite,
      "Fixed theme appearance must retain precedence over native data-theme");
  }
  for (const nativeAppearance of ["dark", "light"]) {
    const unknownAppearance = makeFixture({ nativeAppearance });
    unknownAppearance.attrs.set("data-theme", "system");
    const legacyResult = vm.runInNewContext(unknownAppearance.payloadFor(), unknownAppearance.context);
    assert.equal(legacyResult.shell, nativeAppearance,
      "Unresolved native data-theme must retain the legacy class fallback");
    unknownAppearance.rootClasses.remove("electron-dark", "electron-light");
    unknownAppearance.observers.find((observer) => observer.options?.attributes).callback([]);
    unknownAppearance.flushTimers();
    assert.equal(unknownAppearance.attrs.get("data-dream-shell"), nativeAppearance,
      "Without explicit native appearance, auto themes must retain the OS fallback");
  }

  const explicit = makeFixture({ nativeAppearance: "light" });
  const result = vm.runInNewContext(explicit.payloadFor({ appearance: "dark", quote: "TEST QUOTE" }), explicit.context);
  assert.equal(result.shell, "dark", "Explicit appearance must beat native appearance");
  assert.equal(explicit.attrs.get("data-dream-shell"), "dark");
  const oldState = explicit.window.__CODEX_DREAM_SKIN_STATE__;
  vm.runInNewContext(explicit.payloadFor({ appearance: "dark" }), explicit.context);
  assert.equal(oldState.cleanup(), false, "A stale cleanup must not remove the replacement");
  const replacement = explicit.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(explicit.document.adoptedStyleSheets.length, 1);
  assert.equal(replacement.cleanup(), true);
  assert.equal(explicit.document.adoptedStyleSheets.length, 0);
  assert.equal(explicit.attrs.size, 0);
  assert.equal(explicit.rootStyle.values.size, 0);
  assert.equal(explicit.window.__CODEX_DREAM_SKIN_STATE__, undefined);
  assert.ok([...explicit.domNodes].every((node) => node.getAttribute?.("data-ds-part") === null));
  assert.deepEqual(explicit.revoked, ["blob:fixture-1", "blob:fixture-2"]);

  const fallback = makeFixture({ nativeAppearance: "dark", adopted: false });
  vm.runInNewContext(fallback.payloadFor(), fallback.context);
  const fallbackState = fallback.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(fallbackState.styleMode, "style");
  assert.ok(fallback.nodes.has("codex-dream-skin-style"));
  assert.equal(fallbackState.cleanup(), true);
  assert.equal(fallback.nodes.has("codex-dream-skin-style"), false);

  // Poster transport: one captured frame replaces the looping video. Each
  // scenario stages the same transferred media, then drives loadeddata and
  // seeked explicitly through the mock media element.
  const posterTheme = { media: {
    type: "video", transport: "poster", mime: "video/mp4", size: 12, posterTime: 2,
  } };
  const posterChunk = Buffer.from("poster-frame").toString("base64");
  const transferPosterMedia = (state) => {
    assert.equal(state.beginMedia({ mime: "video/mp4", size: 12 }), true);
    assert.equal(state.appendMedia(posterChunk), true);
    assert.equal(state.commitMedia(), true);
    return state.mediaUrl;
  };

  const posterSuccess = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(posterSuccess.payloadFor(posterTheme), posterSuccess.context);
  const posterSuccessState = posterSuccess.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(posterSuccessState.config.transport, "poster");
  const posterBlobUrl = transferPosterMedia(posterSuccessState);
  const posterVideo = posterSuccess.videoElements[0];
  assert.ok(posterVideo, "Poster transport must stage a media element.");
  assert.equal(posterVideo.parentElement, posterSuccess.document.body);
  posterVideo.readyState = 1;
  posterVideo.emit("loadeddata");
  assert.equal(posterVideo.currentTime, 2,
    "The poster capture must seek to the configured poster time.");
  posterVideo.readyState = 4;
  posterVideo.emit("seeked");
  assert.equal(posterSuccessState.posterArtUrl, "data:image/jpeg;base64,cG9zdGVyLWZyYW1l",
    "A completed seek must capture the frame as poster art.");
  const posterCanvas = posterSuccess.canvasElements[0];
  assert.ok(posterCanvas?.captured, "The poster frame must be drawn through a canvas.");
  assert.equal(posterCanvas.captured.source, posterVideo);
  assert.equal(posterCanvas.encoded.width, 320);
  assert.equal(posterCanvas.encoded.height, 180);
  assert.equal(posterSuccess.document.getElementById("codex-dream-skin-media"), null,
    "The video element must be reclaimed after the frame is painted.");
  assert.equal(posterVideo.parentElement, null);
  assert.equal(posterVideo.paused, true);
  assert.ok(posterSuccess.revoked.includes(posterBlobUrl),
    "The media blob must be revoked once the frame is captured.");
  assert.equal(posterSuccessState.mediaUrl, null);
  assert.equal(posterSuccess.rootStyle.values.get("--dream-skin-art"),
    'url("data:image/jpeg;base64,cG9zdGVyLWZyYW1l")',
    "The captured frame must become the static CSS art.");
  posterSuccess.flushTimers();
  assert.equal(posterSuccess.document.getElementById("codex-dream-skin-media"), null,
    "The settled fallback timeout must stay inert after a successful capture.");

  const posterFallback = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(posterFallback.payloadFor(posterTheme), posterFallback.context);
  const posterFallbackState = posterFallback.window.__CODEX_DREAM_SKIN_STATE__;
  const fallbackBlobUrl = transferPosterMedia(posterFallbackState);
  const fallbackVideo = posterFallback.videoElements[0];
  fallbackVideo.readyState = 1;
  fallbackVideo.emit("loadeddata");
  // seeked without decoded frames: capture fails and the session falls back.
  fallbackVideo.emit("seeked");
  assert.equal(posterFallbackState.config.transport, "video",
    "The runtime state must report the live video transport after a failed capture.");
  assert.equal(posterFallbackState.posterArtUrl, null);
  assert.equal(posterFallback.document.getElementById("codex-dream-skin-media"), fallbackVideo,
    "The media element must remain in place as looping video.");
  assert.equal(fallbackVideo.loop, true);
  assert.equal(fallbackVideo.paused, false, "The fallback video must be playing.");
  assert.equal(posterFallbackState.mediaUrl, fallbackBlobUrl,
    "The media blob must stay alive for the fallback video.");
  assert.ok(!posterFallback.revoked.includes(fallbackBlobUrl));
  posterFallback.flushTimers();
  assert.equal(posterFallback.document.getElementById("codex-dream-skin-media"), fallbackVideo,
    "The settled fallback timeout must not undo the video fallback.");

  const posterCleanup = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(posterCleanup.payloadFor(posterTheme), posterCleanup.context);
  const posterCleanupState = posterCleanup.window.__CODEX_DREAM_SKIN_STATE__;
  const cleanupBlobUrl = transferPosterMedia(posterCleanupState);
  assert.ok([...posterCleanup.timers.values()].some((timer) => timer.delay === 6000),
    "The poster capture must arm its 6s fallback timeout.");
  assert.equal(posterCleanupState.cleanup(), true);
  assert.equal(posterCleanup.timers.size, 0,
    "Cleanup must cancel the pending poster fallback timeout.");
  posterCleanup.flushTimers();
  assert.equal(posterCleanup.document.getElementById("codex-dream-skin-media"), null,
    "A flushed late fallback timeout must not revive the reclaimed media.");
  assert.equal(posterCleanup.videoElements.length, 1,
    "No replacement media element may be created after cleanup.");
  assert.equal(posterCleanup.window.__CODEX_DREAM_SKIN_STATE__, undefined);
  assert.ok(posterCleanup.revoked.includes(cleanupBlobUrl),
    "Cleanup must revoke the pending media blob.");

  // Wallpaper revival: a stalled wallpaper must recover on the next sync
  // arrival (theme apply, resume, visibility, safety timer) instead of
  // waiting for a reinjection. Three dead ends are exercised:
  // 1. a scene stream whose first fetch failed (dead controller must not pin
  //    the pipeline; the recovered host is picked up with bounded backoff),
  // 2. an ended blob-file element (must be rebuilt and replayed),
  // 3. a scene stream whose decode froze (currentTime stalled while playback
  //    is expected must force a full stream restart).
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const makeStreamStub = (fixture) => {
    const sources = [];
    let fetchCalls = 0;
    let mode = "down";
    let delivered = false;
    fixture.context.AbortController = function AbortController() {
      return {
        signal: { aborted: false },
        abort() { this.signal.aborted = true; },
      };
    };
    fixture.context.MediaSource = function MediaSource() {
      const source = {
        readyState: "open",
        sourceBuffers: [],
        listeners: {},
        addEventListener(type, callback) {
          (source.listeners[type] ||= []).push(callback);
        },
        removeEventListener() {},
        endOfStream() { source.ended = true; },
      };
      source.addSourceBuffer = () => {
        const listeners = {};
        const buffer = {
          updating: false,
          buffered: { length: 0, start: () => 0 },
          appendBuffer() {
            source.appends = (source.appends || 0) + 1;
            if (mode === "up-fail-append") {
              buffer.updating = true;
              setTimeout(() => {
                buffer.updating = false;
                for (const callback of [...(listeners.error || [])]) callback();
              }, 5);
            }
          },
          remove() {},
          addEventListener(type, callback) {
            (listeners[type] ||= []).push(callback);
          },
          removeEventListener(type, callback) {
            listeners[type] = (listeners[type] || []).filter((item) => item !== callback);
          },
        };
        source.sourceBuffers.push(buffer);
        return buffer;
      };
      sources.push(source);
      return source;
    };
    fixture.context.MediaSource.isTypeSupported = () => true;
    fixture.context.fetch = async () => {
      fetchCalls += 1;
      if (mode === "down") throw new Error("scene stream unavailable");
      const chunk = new fixture.context.Uint8Array([1, 2, 3, 4]);
      return {
        ok: true,
        body: { getReader: () => ({
          read: async () => {
            if (mode === "up-end") return { done: true };
            if (!delivered) {
              delivered = true;
              return { value: chunk, done: false };
            }
            return new Promise(() => {});
          },
          cancel: async () => {},
        }) },
      };
    };
    return {
      get fetchCalls() { return fetchCalls; },
      get mode() { return mode; },
      set mode(value) { mode = value; delivered = false; },
    };
  };
  const sceneStreamUrl =
    "http://127.0.0.1:17866/1234567890abcdef1234567890abcdef/stream.mp4";
  const streamTheme = {
    media: {
      type: "video",
      streamUrl: sceneStreamUrl,
      codec: "avc1.42c01f",
      opacity: 1,
    },
  };

  const streamRevival = makeFixture({ nativeAppearance: "dark" });
  const revivalStub = makeStreamStub(streamRevival);
  vm.runInNewContext(streamRevival.payloadFor(streamTheme), streamRevival.context);
  const revivalState = streamRevival.window.__CODEX_DREAM_SKIN_STATE__;
  const revivalVideo = streamRevival.videoElements[0];
  assert.ok(revivalVideo, "A stream theme must stage a media element.");
  const initialStreamSrc = revivalVideo.src;
  await sleep(30);
  assert.equal(revivalState.streamStats.status, "error",
    "A failed first fetch must surface as a dead stream, not a silent stall.");
  assert.equal(revivalStub.fetchCalls, 1);
  revivalStub.mode = "up-hang";
  await sleep(1600);
  revivalState.ensure({ root: true });
  await sleep(50);
  assert.equal(revivalStub.fetchCalls, 2,
    "A later sync must restart the dead scene stream once the host is back.");
  assert.equal(revivalState.streamStats.status, "streaming");
  assert.equal(revivalState.streamStats.chunks, 1);
  assert.equal(revivalVideo.paused, false, "The restarted stream must be playing.");
  assert.notEqual(revivalVideo.src, initialStreamSrc,
    "The restart must reload the element with the fresh MediaSource blob.");
  assert.ok(streamRevival.revoked.includes(initialStreamSrc),
    "The dead pipeline blob must be revoked by the restart.");
  // Frozen decode: the stream is alive by stats but the element stopped
  // advancing. Warping the context clock past the stall window must force a
  // full stream restart on the next arrival.
  revivalVideo.currentTime = 7;
  revivalState.ensure({ root: true });
  vm.runInNewContext(
    "Date.now = (() => { const real = Date.now.bind(Date); return () => real() + 30000; })()",
    streamRevival.context,
  );
  const frozenSrc = revivalVideo.src;
  revivalState.ensure({ root: true });
  await sleep(50);
  assert.equal(revivalStub.fetchCalls, 3,
    "A frozen element while playback is expected must restart the stream.");
  assert.notEqual(revivalVideo.src, frozenSrc,
    "The frozen-decode restart must install a fresh MediaSource blob.");

  const endedBlob = makeFixture({ nativeAppearance: "dark" });
  vm.runInNewContext(endedBlob.payloadFor(
    { media: { type: "video", mime: "video/mp4", size: 12 } },
  ), endedBlob.context);
  const endedState = endedBlob.window.__CODEX_DREAM_SKIN_STATE__;
  assert.equal(endedState.beginMedia({ mime: "video/mp4", size: 12 }), true);
  assert.equal(endedState.appendMedia(posterChunk), true);
  assert.equal(endedState.commitMedia(), true);
  const endedVideo = endedBlob.videoElements[0];
  assert.equal(endedVideo.parentElement, endedBlob.document.body);
  // A real ended element also reports paused; mirror that here.
  endedVideo.ended = true;
  endedVideo.paused = true;
  endedState.ensure({ root: true });
  assert.equal(endedVideo.parentElement, null,
    "An ended blob element must be rebuilt instead of freezing the wallpaper.");
  const replacementVideo = endedBlob.videoElements[1];
  assert.equal(endedBlob.document.getElementById("codex-dream-skin-media"), replacementVideo);
  assert.equal(replacementVideo.paused, false, "The rebuilt element must be playing.");
  assert.equal(replacementVideo.loop, true);
  assert.equal(replacementVideo.src, endedState.mediaUrl,
    "The rebuilt element must reload the same transferred media blob.");
  assert.ok(!endedBlob.revoked.includes(endedState.mediaUrl),
    "The media blob must survive the element rebuild.");

  // Direct fallback: newer Codex builds reject the fMP4 fragments in the
  // SourceBuffer even though the element decodes the same stream natively.
  // The first append failure must hand the stream URL to the media element
  // and keep streamStats growing from resource timing plus decode progress.
  const directFallback = makeFixture({ nativeAppearance: "dark" });
  const directStub = makeStreamStub(directFallback);
  const directEntries = [];
  directFallback.context.performance = {
    now: () => 1,
    getEntriesByType: (type) => (type === "resource" ? directEntries : []),
  };
  directStub.mode = "up-fail-append";
  vm.runInNewContext(directFallback.payloadFor(streamTheme), directFallback.context);
  const directState = directFallback.window.__CODEX_DREAM_SKIN_STATE__;
  const directVideo = directFallback.videoElements[0];
  assert.ok(directVideo, "The direct fallback must reuse the staged media element.");
  assert.notEqual(directVideo.src, sceneStreamUrl,
    "Playback must start through the MSE blob before any append failure.");
  await sleep(20);
  directFallback.flushTimers();
  await sleep(30);
  assert.equal(directState.streamStats.status, "direct",
    "A SourceBuffer append failure must switch the session to direct playback.");
  assert.equal(directVideo.src, sceneStreamUrl,
    "The direct fallback must point the element at the stream URL.");
  assert.equal(directVideo.paused, false, "The direct fallback must be playing.");
  assert.equal(directState.mediaUrl, sceneStreamUrl,
    "The stream URL must take over the mediaUrl slot in direct mode.");
  assert.equal(directStub.fetchCalls, 1,
    "Direct playback must not loop back into MSE fetches.");
  directEntries.push({ name: sceneStreamUrl, transferSize: 4096 });
  directState.ensure({ root: true });
  assert.equal(directState.streamStats.bytes, 4096,
    "Direct-mode bytes must grow from the stream URL's resource timing entry.");
  directEntries.push({ name: sceneStreamUrl, transferSize: 8192 });
  directVideo.currentTime = 1;
  directState.ensure({ root: true });
  assert.ok(directState.streamStats.bytes > 8192,
    "Direct-mode bytes must keep growing while the element advances.");
  assert.ok(directState.streamStats.chunks >= 2,
    "Direct-mode liveness samples must accumulate into the chunk counter.");
  assert.ok(Number.isFinite(directState.streamStats.lastAppendAt),
    "Direct-mode liveness must keep the verifier's freshness evidence.");

  // Codex 26.1106 never emits resource-timing entries for media element
  // requests, so direct liveness must be provable from the element alone.
  // Fixture 1: empty timing + a progressing element must survive far beyond
  // the old evidence window without a single recycle.
  const emptyTiming = makeFixture({ nativeAppearance: "dark" });
  const emptyStub = makeStreamStub(emptyTiming);
  emptyTiming.context.performance = { now: () => 1, getEntriesByType: () => [] };
  emptyStub.mode = "up-fail-append";
  vm.runInNewContext(emptyTiming.payloadFor(streamTheme), emptyTiming.context);
  const emptyState = emptyTiming.window.__CODEX_DREAM_SKIN_STATE__;
  const emptyVideo = emptyTiming.videoElements[0];
  assert.ok(emptyVideo, "The direct session must stage a media element.");
  await sleep(20);
  emptyTiming.flushTimers();
  await sleep(30);
  assert.equal(emptyState.streamStats.status, "direct");
  assert.equal(emptyVideo.src, sceneStreamUrl);
  emptyVideo.readyState = 4;
  emptyVideo.duration = 5.5;
  emptyVideo.currentTime = 1;
  emptyState.ensure({ root: true });
  const emptyStats = emptyState.streamStats;
  assert.ok(emptyStats.chunks >= 1,
    "Element progress must credit chunks with zero resource-timing entries.");
  const warpClock = (fixture, delta) => vm.runInNewContext(
    `Date.now = ((real) => () => real() + ${delta})(Date.now.bind(Date))`,
    fixture.context,
  );
  for (const tick of [1.5, 2.5, 3.5]) {
    warpClock(emptyTiming, 25000);
    emptyVideo.currentTime = tick;
    emptyState.ensure({ root: true });
  }
  assert.equal(emptyState.streamStats, emptyStats,
    "A progressing element with zero resource-timing entries must never be judged dead.");
  assert.equal(emptyTiming.document.getElementById("codex-dream-skin-media"), emptyVideo,
    "Element liveness evidence must keep the wallpaper element in place.");
  assert.equal(emptyVideo.src, sceneStreamUrl,
    "Element liveness evidence must keep the direct source assigned.");
  assert.equal(emptyStub.fetchCalls, 1,
    "Direct liveness must not loop restarts while the element progresses.");

  // Fixture 2: first-buffer fairness. A silent fresh load (currentTime 0,
  // readyState < 2, no error) survives its fair load window, any readyState
  // movement refreshes that window, and only a fully silent window recycles
  // the pipeline (element kept, src reassigned, still no MSE fetch).
  const loadGrace = makeFixture({ nativeAppearance: "dark" });
  const loadStub = makeStreamStub(loadGrace);
  loadGrace.context.performance = { now: () => 1, getEntriesByType: () => [] };
  loadStub.mode = "up-fail-append";
  vm.runInNewContext(loadGrace.payloadFor(streamTheme), loadGrace.context);
  const loadState = loadGrace.window.__CODEX_DREAM_SKIN_STATE__;
  const loadVideo = loadGrace.videoElements[0];
  await sleep(20);
  loadGrace.flushTimers();
  await sleep(30);
  assert.equal(loadState.streamStats.status, "direct");
  loadVideo.paused = true; // playback still pending while the buffer fills
  loadVideo.duration = NaN; // metadata not parsed yet during the first load
  const loadStats = loadState.streamStats;
  warpClock(loadGrace, 10000);
  loadState.ensure({ root: true });
  assert.equal(loadState.streamStats, loadStats,
    "A silent first-buffer load must survive its fair window.");
  loadVideo.readyState = 1; // any readyState movement refreshes the window
  loadState.ensure({ root: true });
  assert.equal(loadState.streamStats, loadStats,
    "readyState movement during loading must count as live evidence.");
  warpClock(loadGrace, 25000);
  loadState.ensure({ root: true });
  assert.notEqual(loadState.streamStats, loadStats,
    "A fully silent load window must eventually recycle the stalled pipeline.");
  assert.equal(loadVideo.src, sceneStreamUrl,
    "The recycle must reassign the direct source on the element.");
  assert.equal(loadStub.fetchCalls, 1,
    "Direct restarts must not loop back into MSE fetches.");

  // Fixture 3: a stopped or otherwise cleared direct session must be revived.
  // The next sync arrival reassigns mediaUrl + src and restarts playback
  // instead of leaving a source-less element pinned forever (the 26.1106
  // white-screen death spiral).
  const recovery = makeFixture({ nativeAppearance: "dark" });
  const recoveryStub = makeStreamStub(recovery);
  recovery.context.performance = { now: () => 1, getEntriesByType: () => [] };
  recoveryStub.mode = "up-fail-append";
  vm.runInNewContext(recovery.payloadFor(streamTheme), recovery.context);
  const recoveryState = recovery.window.__CODEX_DREAM_SKIN_STATE__;
  const recoveryVideo = recovery.videoElements[0];
  await sleep(20);
  recovery.flushTimers();
  await sleep(30);
  assert.equal(recoveryState.streamStats.status, "direct");
  assert.equal(recoveryVideo.src, sceneStreamUrl);
  recoveryVideo.readyState = 4;
  recoveryVideo.currentTime = 2;
  recoveryState.ensure({ root: true });
  recoveryState.stopStream();
  assert.equal(recoveryState.mediaUrl, null, "stopStream must clear the direct source.");
  assert.equal(recoveryVideo.src, "", "stopStream must clear the element source.");
  assert.equal(recoveryVideo.paused, true);
  const preRestartStats = recoveryState.streamStats;
  recoveryState.ensure({ root: true });
  assert.equal(recoveryState.mediaUrl, sceneStreamUrl,
    "The next sync arrival must reassign the cleared direct source.");
  assert.equal(recoveryVideo.src, sceneStreamUrl,
    "Restart must reload the stream URL into the element.");
  assert.equal(recoveryVideo.paused, false, "Restart must call play() on the revived element.");
  assert.notEqual(recoveryState.streamStats, preRestartStats,
    "The revive path must run through a fresh direct controller.");
  assert.equal(recoveryStub.fetchCalls, 1,
    "Direct revival must not loop back into MSE fetches.");

  // Regression for the 26.1106 mid-session death: every revival driver (the
  // 30s safety timer, the visibilitychange handler, the MutationObservers)
  // belonged to one install closure, and a Manager-side re-apply tore that
  // install down without its successor completing — with the page visible,
  // nothing ever called syncStreamState again, so the revive loop stayed
  // silent for minutes. Two page-level guards close the hole:
  // 1. a heartbeat interval no cleanup can clear, reviving a killed stream
  //    within one sync cycle, and
  // 2. resurrection of the last known state when a successor dies mid-install.
  const heartbeatIntervalsOf = (fixture) =>
    [...fixture.intervals.values()].filter((entry) => entry.delay === 10000);

  const upgrade = makeFixture({ nativeAppearance: "dark" });
  const oldTimer = upgrade.context.setInterval(() => {}, 10000);
  upgrade.window.__CODEX_DREAM_SKIN_HEARTBEAT__ = { tick() {}, timer: oldTimer, state: null };
  vm.runInNewContext(upgrade.payloadFor(), upgrade.context);
  assert.equal(upgrade.intervals.has(oldTimer), false, "Release the legacy timer on hot upgrade");
  assert.equal(heartbeatIntervalsOf(upgrade).length, 1);
  const driver = upgrade.window.__CODEX_DREAM_SKIN_HEARTBEAT__;
  assert.equal(driver.state, upgrade.window.__CODEX_DREAM_SKIN_STATE__);
  vm.runInNewContext(upgrade.payloadFor(), upgrade.context);
  assert.equal(upgrade.window.__CODEX_DREAM_SKIN_HEARTBEAT__, driver);
  assert.equal(driver.state, upgrade.window.__CODEX_DREAM_SKIN_STATE__);
  driver.state.cleanup();
  assert.equal(driver.state, null, "Pause does not wait for a background heartbeat to release the old state");
  driver.tick();
  assert.equal(upgrade.window.__CODEX_DREAM_SKIN_STATE__, undefined);

  // Guard 1: mid-air kill while visible — one heartbeat tick (one sync
  // cycle) must restore the direct source and playback without anyone
  // calling ensure by hand.
  const midair = makeFixture({ nativeAppearance: "dark" });
  const midairStub = makeStreamStub(midair);
  midair.context.performance = { now: () => 1, getEntriesByType: () => [] };
  midairStub.mode = "up-fail-append";
  vm.runInNewContext(midair.payloadFor(streamTheme), midair.context);
  const midairState = midair.window.__CODEX_DREAM_SKIN_STATE__;
  const midairVideo = midair.videoElements[0];
  await sleep(20);
  midair.flushTimers();
  await sleep(30);
  assert.equal(midairState.streamStats.status, "direct");
  midairVideo.readyState = 4;
  midairVideo.currentTime = 3;
  midairState.ensure({ root: true });
  const midairHeartbeats = heartbeatIntervalsOf(midair);
  assert.equal(midairHeartbeats.length, 1,
    "Exactly one page-level heartbeat must be armed per page.");
  assert.ok(midairHeartbeats[0].delay <= 30000,
    "Heartbeat cadence plus the bounded restart backoff must stay inside the 30s recovery SLA.");
  // External kill while the page stays visible: controller stopped, element
  // source wiped — exactly the observed incident state.
  midairState.stopStream();
  assert.equal(midairState.mediaUrl, null);
  assert.equal(midairVideo.src, "");
  assert.equal(midairVideo.paused, true);
  const preHeartbeatStats = midairState.streamStats;
  midairHeartbeats[0].callback();
  assert.equal(midairState.mediaUrl, sceneStreamUrl,
    "One heartbeat tick must reassign the cleared direct source.");
  assert.equal(midairVideo.src, sceneStreamUrl,
    "One heartbeat tick must reload the stream URL into the element.");
  assert.equal(midairVideo.paused, false,
    "One heartbeat tick must call play() on the revived element.");
  assert.notEqual(midairState.streamStats, preHeartbeatStats,
    "Heartbeat revival must run through a fresh direct controller.");
  assert.equal(midairStub.fetchCalls, 1,
    "Heartbeat revival must stay in direct mode.");

  // Guard 2: the incident's root cause — a successor install ran the live
  // install's cleanup at its top and then died before publishing state or
  // arming its own drivers (the 13:34:32 second SceneViewer / applyToSession
  // re-run). The heartbeat's last-known state must revive the previous
  // wallpaper, and a later successful install must take over cleanly.
  const race = makeFixture({ nativeAppearance: "dark" });
  const raceStub = makeStreamStub(race);
  race.context.performance = { now: () => 1, getEntriesByType: () => [] };
  raceStub.mode = "up-fail-append";
  vm.runInNewContext(race.payloadFor(streamTheme), race.context);
  const raceState = race.window.__CODEX_DREAM_SKIN_STATE__;
  const raceVideo = race.videoElements[0];
  await sleep(20);
  race.flushTimers();
  await sleep(30);
  assert.equal(raceState.streamStats.status, "direct");
  raceVideo.readyState = 4;
  raceVideo.currentTime = 2;
  const raceHeartbeats = heartbeatIntervalsOf(race);
  assert.equal(raceHeartbeats.length, 1,
    "Reinstalling must not stack heartbeat intervals.");
  raceHeartbeats[0].callback(); // healthy tick: the heartbeat captures the live state
  // The successor install runs the live install's cleanup at its very top,
  // then dies during its own early setup (art blob build) — before it can
  // publish state, arm its safety timer or register its handlers. Any late
  // crash (between state publication and driver registration) is covered by
  // the same heartbeat through guard 1.
  const originalCreateObjectURL = race.context.URL.createObjectURL;
  let sabotageBlob = false;
  race.context.URL.createObjectURL = () => {
    if (sabotageBlob) throw new Error("simulated mid-install crash");
    return originalCreateObjectURL();
  };
  sabotageBlob = true;
  assert.throws(() => vm.runInNewContext(race.payloadFor(streamTheme), race.context),
    /simulated mid-install crash/,
    "The successor install must die after cleanup, before publishing state.");
  sabotageBlob = false;
  race.context.URL.createObjectURL = originalCreateObjectURL;
  assert.equal(race.window.__CODEX_DREAM_SKIN_STATE__, undefined,
    "The crashed successor must not have published renderer state.");
  assert.equal(race.window.__CODEX_DREAM_SKIN_DISABLED__, false,
    "The successor reset the disabled flag before crashing.");
  assert.equal(race.attrs.get("data-dream-skin"), undefined,
    "The successor's cleanup stripped the skin markers.");
  assert.equal(race.document.getElementById("codex-dream-skin-media"), null,
    "The successor's cleanup removed the wallpaper element.");
  raceHeartbeats[0].callback();
  const resurrectedVideo = race.document.getElementById("codex-dream-skin-media");
  assert.ok(resurrectedVideo,
    "The heartbeat must resurrect the previous install's wallpaper element.");
  assert.equal(resurrectedVideo.parentElement, race.document.body,
    "The resurrected wallpaper element must be reattached to the body.");
  assert.equal(race.attrs.get("data-dream-skin"), "active",
    "The resurrected install must restore its root markers.");
  assert.equal(resurrectedVideo.src, sceneStreamUrl,
    "The resurrected install must reassign the direct source.");
  assert.equal(resurrectedVideo.paused, false,
    "The resurrected install must be playing again.");
  // A later successful install publishes state and the heartbeat switches to
  // driving it, stopping any pipeline the resurrected closure still owned.
  raceStub.mode = "up-fail-append"; // re-arm the stub for the fresh install
  vm.runInNewContext(race.payloadFor(streamTheme), race.context);
  const successorState = race.window.__CODEX_DREAM_SKIN_STATE__;
  assert.ok(successorState && successorState !== raceState,
    "A completed successor must own renderer state again.");
  await sleep(20);
  race.flushTimers();
  await sleep(30);
  const successorVideo = race.document.getElementById("codex-dream-skin-media");
  assert.equal(successorVideo.src, sceneStreamUrl,
    "The successor must settle into direct playback like any fresh install.");
  const rootPassesBefore = successorState.metrics.rootPasses;
  raceHeartbeats[0].callback();
  assert.ok(successorState.metrics.rootPasses > rootPassesBefore,
    "The heartbeat must drive the new owner once it is published.");
  assert.equal(successorVideo.src, sceneStreamUrl);
  // Pause stays respected: cleanup must silence the heartbeat for good.
  assert.equal(successorState.cleanup(), true);
  assert.equal(race.attrs.get("data-dream-skin"), undefined);
  raceHeartbeats[0].callback();
  assert.equal(race.attrs.get("data-dream-skin"), undefined,
    "A paused page must not be resurrected by the heartbeat.");
  assert.equal(race.window.__CODEX_DREAM_SKIN_STATE__, undefined);

  assertAnimationLifecycle(css);
  console.log(`PASS: unified renderer runtime (${path.basename(assetRoot)})`);
}

const fixture = { template: "" };
