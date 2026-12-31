// Canonical cross-platform renderer. Run tools/sync-runtime-assets.mjs after editing.
(() => {
  // This page-lifetime driver must never capture the first install's
  // stylesheet, decoded image, DOM ownership sets or video buffers.
  // Page-level revival heartbeat. Every install-scoped driver — the 30s
  // safety timer, the visibilitychange handler, the MutationObservers — dies
  // with its own cleanup, and a re-install race (the daemon watcher and a
  // Manager one-shot apply hitting the same page) can tear the live install
  // down without the successor ever publishing state. A Codex 26.1106 session
  // died exactly that way: the wallpaper was cleared at re-apply time and,
  // with the page visible for minutes, no driver ever fired again —
  // syncStreamState (and with it the whole revive loop) simply never ran.
  // This interval therefore lives on `window`, is armed idempotently by every
  // install and is NEVER cleared by cleanup; pause stays enforced through
  // DISABLED_KEY plus the absence of STATE_KEY. Each tick drives the current
  // owner's ensure; if a successor died mid-install (STATE_KEY missing while
  // DISABLED_KEY is already false again), the last known state keeps the
  // wallpaper alive on the previous theme until the next apply lands. The
  // 10s cadence plus the <=24s restart backoff bounds visible-state recovery
  // under the 30s incident SLA.
  const HEARTBEAT_INTERVAL_MS = 10000;
  const armHeartbeat = (HEARTBEAT_KEY, STATE_KEY, DISABLED_KEY) => {
    let heartbeat = window[HEARTBEAT_KEY];
    if (heartbeat?.detached && typeof heartbeat.tick === "function") return;
    // Upgrade pages that still run the original install-scoped closure.
    if (typeof heartbeat?.tick === "function" && heartbeat.timer != null) {
      clearInterval(heartbeat.timer);
    }
    heartbeat = {
      detached: true,
      state: heartbeat?.state ?? null,
      tick: () => {
        const current = window[STATE_KEY];
        if (current && typeof current.ensure === "function") {
          heartbeat.state = current;
        } else if (window[DISABLED_KEY]) {
          heartbeat.state = null;
          return;
        }
        const target = current && typeof current.ensure === "function"
          ? current
          : heartbeat.state;
        if (!target || typeof target.ensure !== "function" || window[DISABLED_KEY]) return;
        if (!current) {
          // Resurrection: the last known install was torn down by a successor
          // that died before publishing its own state. Re-publish it so its
          // installToken guards (syncMediaElement, poster timers, stream
          // bookkeeping) pass again and a future successful install can run
          // its cleanup before replacing it.
          window[STATE_KEY] = target;
        }
        try {
          target.ensure({ root: true });
          target.playbackStatus?.();
        } catch {}
      },
    };
    heartbeat.timer = typeof setInterval === "function"
      ? setInterval(() => heartbeat.tick(), HEARTBEAT_INTERVAL_MS)
      : null;
    window[HEARTBEAT_KEY] = heartbeat;
  };

  return ((cssText, artDataUrl, themeConfig) => {
  const SELECTOR_CONTRACT = {"schema":"codex-dream-skin-selectors/1","selectors":[{"key":"shell-main","selector":"main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"])","tier":"L1","scope":"all","required":true},{"key":"left-panel","selector":"aside.app-shell-left-panel","tier":"L1","scope":"all","required":true},{"key":"header-tint","selector":"header:is(.app-header-tint, [data-app-shell-header-edge-scroll], [class*=\"_Header_\"], .h-toolbar, .draggable)","tier":"L1","scope":"all","required":false},{"key":"main-content-top-fade","selector":":is(.app-shell-main-content-top-fade, [data-app-shell-main-content-top-fade]:not(:has(*)), [class*=\"MainContentTopFade\"])","tier":"L2","scope":"all","required":false},{"key":"home-icon","selector":"[data-testid=\"home-icon\"]","tier":"L1","scope":"home","required":true},{"key":"home-route","selector":"[role=\"main\"]:has([data-testid=\"home-icon\"])","tier":"L1","scope":"home","required":true},{"key":"home-route-css","selector":"[role=\"main\"]","tier":"L1","scope":"home","required":true},{"key":"home-banners","selector":".home-banners","tier":"L2","scope":"home","required":false},{"key":"composer-chrome","selector":":is(.composer-surface-chrome, [class*=\"ComposerLayoutRoot\"], [data-composer-surface-variant][data-composer-radius-variant])","tier":"L2","scope":"home+thread","required":false},{"key":"composer-toolbar","selector":":is(.composer-surface-chrome [class*=\"_footer_\"], [class*=\"ComposerLayoutRoot\"] [class*=\"ComposerLayoutFooter\"], [data-composer-surface-variant][data-composer-radius-variant] :is([data-composer-footer-responsive], [class*=\"ComposerLayoutFooter\"], [class*=\"_footer_\"]))","tier":"L2","scope":"home+thread","required":false},{"key":"home-utility","selector":":is([class*=\"_homeUtilityBar_\"], [class*=\"_ComposerHomeUtilityBar_\"])","tier":"L2","scope":"home","required":false},{"key":"game-source","selector":"[data-feature=\"game-source\"]","tier":"L2","scope":"home","required":false},{"key":"home-suggestions","selector":".group\\/home-suggestions","tier":"L2","scope":"home","required":false},{"key":"project-selector","selector":".group\\/project-selector","tier":"L2","scope":"home config","required":false},{"key":"markdown","selector":":is([class*=\"_markdown\"], [class*=\"MarkdownRoot\"])","tier":"L2","scope":"thread","required":false},{"key":"thread-surface","selector":".thread-scroll-container","tier":"L2","scope":"thread","required":false},{"key":"floating-dock","selector":"[class*=\"app-shell-panel-background\"]","tier":"L2","scope":"thread","required":false},{"key":"titlebar-capsule","selector":"[data-app-shell-titlebar=\"true\"] [data-control-group]","tier":"L2","scope":"all","required":false},{"key":"message","selector":":is([data-message-author-role], [data-local-conversation-user-anchor], [data-local-conversation-final-assistant])","tier":"L2","scope":"thread","required":false},{"key":"settings-panel","selector":"[data-settings-panel-slug=\"general-settings\"]","tier":"L2","scope":"settings","required":false},{"key":"appearance-radio","selector":"input[name=\"appearance-theme\"]","tier":"L2","scope":"settings","required":false},{"key":"overlay-menu","selector":"[role=\"menu\"]","tier":"L2","scope":"overlay","required":false},{"key":"overlay-dialog","selector":"[role=\"dialog\"]","tier":"L2","scope":"overlay","required":false},{"key":"overlay-popper","selector":"[data-radix-popper-content-wrapper]","tier":"L2","scope":"overlay","required":false}],"stableTestids":["app-shell-header-context-menu-surface","home-icon","theme-preview"]};
  // Remote compat-profile selector overrides (dreamskin-compat-profile/1).
  // tools/sync-runtime-assets.mjs substitutes this token with {} (no
  // overrides); the injector substitutes the verified {key: selector} mapping
  // only after the whole fail-closed validation chain passed. Only the
  // selector string of keys that already exist in the built-in contract may be
  // replaced — tier/scope/required stay owned by the built-in contract and no
  // key is ever added — so every downstream consumer (selectorByKey, L1 scans,
  // shell probes) reads one merged contract.
  const COMPAT_PROFILE_OVERRIDES = {};
  if (COMPAT_PROFILE_OVERRIDES && typeof COMPAT_PROFILE_OVERRIDES === "object") {
    for (const entry of SELECTOR_CONTRACT.selectors) {
      const override = COMPAT_PROFILE_OVERRIDES[entry.key];
      if (typeof override === "string" && override) entry.selector = override;
    }
  }
  const STATE_KEY = "__CODEX_DREAM_SKIN_STATE__";
  const DISABLED_KEY = "__CODEX_DREAM_SKIN_DISABLED__";
  const STYLE_REGISTRY_KEY = "__CODEX_DREAM_SKIN_STYLE_SHEETS__";
  // Page-level (cross-install) registries: the revival heartbeat and the
  // scene-stream ownership slot survive cleanup/reinstall by design.
  const HEARTBEAT_KEY = "__CODEX_DREAM_SKIN_HEARTBEAT__";
  const STREAM_OWNER_KEY = "__CODEX_DREAM_SKIN_STREAM_OWNER__";
  const STYLE_ID = "codex-dream-skin-style";
  const MEDIA_ID = "codex-dream-skin-media";
  const SHELL_ATTR = "data-dream-shell";
  const PART_ATTR = "data-ds-part";
  const COMPOSER_BORDER_BRIDGES = [
    "border-color", "border-top-color", "border-right-color", "border-bottom-color",
    "border-left-color", "border-width", "border-top-width", "border-right-width",
    "border-bottom-width", "border-left-width", "border-style", "border-top-style",
    "border-right-style", "border-bottom-style", "border-left-style",
  ].map((property) => ({
    property,
    variable: `--ds-community-composer-${property}`,
  })).filter(({ variable }) => cssText.includes(`${variable}:`));
  const ROOT_ATTRS = [
    "data-dream-skin", SHELL_ATTR, "data-dream-ui", "data-dream-upload-alpha",
    "data-dream-art-wide", "data-dream-art-safe", "data-dream-task-mode",
    "data-dream-art-safe-area", "data-dream-art-task-mode", "data-dream-art-aspect",
    "data-dream-art-ready", "data-dream-animation", "data-dream-motion", "data-dream-performance",
  ];
  const initialRoute = new URLSearchParams(String(location.search || ""))
    .get("initialRoute") || "";
  const pathname = String(location.pathname || "");
  const excludedPetSurface = location.protocol === "app:" && (
    pathname.endsWith("/avatar-overlay-composition-surface.html") ||
    initialRoute === "/avatar-overlay" || initialRoute.startsWith("/avatar-overlay/")
  );
  if (excludedPetSurface) {
    const previous = window[STATE_KEY];
    if (typeof previous?.cleanup === "function") previous.cleanup();
    window[DISABLED_KEY] = true;
    return;
  }
  const VERSION = __DREAM_SKIN_VERSION_JSON__;
  const STYLE_REVISION = __DREAM_SKIN_STYLE_REVISION_JSON__;
  const PAYLOAD_REVISION = __DREAM_SKIN_PAYLOAD_REVISION_JSON__;
  const THEME = themeConfig && typeof themeConfig === "object" ? themeConfig : {};
  // "wallpaper-only" (default) keeps the official UI untouched: the renderer
  // only writes the wallpaper layers and the surface-transparency knobs, and
  // the CSS gates every color/font/layout override behind
  // html[data-dream-ui="full"]. "full" restores the complete reskin.
  const UI_MODE = THEME.ui === "full" ? "full" : "wallpaper-only";
  // Only adapt declarations in the already validated community layer. Keep
  // foregrounds, borders and element opacity intact. Relative colors preserve
  // authored RGB/alpha (including percentages); local preferences replace alpha
  // rather than multiplying it. Opaque legacy literals use the same 30% default
  // as public background tokens. Explicit `transparent` remains an empty layer.
  const communityStart = cssText.indexOf("@layer dreamskin-community {");
  if (communityStart >= 0) {
    const communityCss = cssText.slice(communityStart).replace(
      /(^[ \t]*background-color:\s*)([^;]+?)(\s*!important;)/gm,
      (declaration, prefix, color, suffix) => {
        const value = color.trim();
        if (value.toLowerCase() === "transparent") return declaration;
        const hasAlpha = /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i.test(value)
          || /^rgba\(/i.test(value) || /^var\(/i.test(value);
        return `${prefix}rgb(from ${value} r g b / var(--ds-user-surface-alpha, ${hasAlpha ? "alpha" : "0.70"}))${suffix}`;
      },
    );
    cssText = cssText.slice(0, communityStart) + communityCss;
  }
  // Cache structural :has() predicates as element markers. Chromium otherwise
  // re-evaluates these stylesheet conditions during every native hover update.
  const CSS_PREDICATES = [{"selector":":has([role=\"main\"])","attribute":"data-dream-has-0","branches":[{"selector":"[role=\"main\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-0]), :is(* [role=\"main\"]):not(*))"},{"selector":":has(main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"]))","attribute":"data-dream-has-1","branches":[{"selector":"main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"])","relation":"descendant"}],"replacement":":is(:where([data-dream-has-1]), :is(* main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"])):not(*))"},{"selector":":has(main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"]):not([data-app-shell-active-page=\"false\"], [data-app-shell-active-page=\"false\"] *) [role=\"main\"])","attribute":"data-dream-has-2","branches":[{"selector":"main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"]):not([data-app-shell-active-page=\"false\"], [data-app-shell-active-page=\"false\"] *) [role=\"main\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-2]), :is(* main:is(.main-surface, [data-app-shell-main-surface], [class*=\"MainContentSurface\"]):not([data-app-shell-active-page=\"false\"], [data-app-shell-active-page=\"false\"] *) [role=\"main\"]):not(*))"},{"selector":":has([data-testid=\"home-icon\"])","attribute":"data-dream-has-3","branches":[{"selector":"[data-testid=\"home-icon\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-3]), :is(* [data-testid=\"home-icon\"]):not(*))"},{"selector":":has(> .home-banners)","attribute":"data-dream-has-4","branches":[{"selector":".home-banners","relation":"child"}],"replacement":":is(:where([data-dream-has-4]), :is(* > .home-banners):not(*))"},{"selector":":has([data-ds-part=\"main\"])","attribute":"data-dream-has-5","branches":[{"selector":"[data-ds-part=\"main\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-5]), :is(* [data-ds-part=\"main\"]):not(*))"},{"selector":":has([data-ds-part=\"main\"], [data-ds-part=\"home\"])","attribute":"data-dream-has-6","branches":[{"selector":"[data-ds-part=\"main\"]","relation":"descendant"},{"selector":"[data-ds-part=\"home\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-6]), :is(* [data-ds-part=\"main\"], * [data-ds-part=\"home\"]):not(*))"},{"selector":":has([data-home-feed-composer])","attribute":"data-dream-has-7","branches":[{"selector":"[data-home-feed-composer]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-7]), :is(* [data-home-feed-composer]):not(*))"},{"selector":":has(:is([class*=\"_homeUtilityBar_\"], [class*=\"_ComposerHomeUtilityBar_\"]))","attribute":"data-dream-has-8","branches":[{"selector":":is([class*=\"_homeUtilityBar_\"], [class*=\"_ComposerHomeUtilityBar_\"])","relation":"descendant"}],"replacement":":is(:where([data-dream-has-8]), :is(* :is([class*=\"_homeUtilityBar_\"], [class*=\"_ComposerHomeUtilityBar_\"])):not(*))"},{"selector":":has(input[type=\"text\"])","attribute":"data-dream-has-9","branches":[{"selector":"input[type=\"text\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-9]), :is(* input[type=\"text\"]):not(*))"},{"selector":":has(> input[type=\"text\"])","attribute":"data-dream-has-10","branches":[{"selector":"input[type=\"text\"]","relation":"child"}],"replacement":":is(:where([data-dream-has-10]), :is(* > input[type=\"text\"]):not(*))"},{"selector":":has([data-codex-composer-root])","attribute":"data-dream-has-11","branches":[{"selector":"[data-codex-composer-root]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-11]), :is(* [data-codex-composer-root]):not(*))"},{"selector":":has(*)","attribute":"data-dream-has-12","branches":[{"selector":"*","relation":"descendant"}],"replacement":":is(:where([data-dream-has-12]), :is(* *):not(*))"},{"selector":":has(> .horizontal-scroll-fade-mask .group\\/project-selector)","attribute":"data-dream-has-13","branches":[{"selector":".horizontal-scroll-fade-mask .group\\/project-selector","relation":"child"}],"replacement":":is(:where([data-dream-has-13]), :is(* > .horizontal-scroll-fade-mask .group\\/project-selector):not(*))"},{"selector":":has([data-ds-part=\"home\"])","attribute":"data-dream-has-14","branches":[{"selector":"[data-ds-part=\"home\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-14]), :is(* [data-ds-part=\"home\"]):not(*))"},{"selector":":has(#codex-dream-skin-media)","attribute":"data-dream-has-15","branches":[{"selector":"#codex-dream-skin-media","relation":"descendant"}],"replacement":":is(:where([data-dream-has-15]), :is(* #codex-dream-skin-media):not(*))"},{"selector":":has(> [class*=\"ClippedBody-\"])","attribute":"data-dream-has-16","branches":[{"selector":"[class*=\"ClippedBody-\"]","relation":"child"}],"replacement":":is(:where([data-dream-has-16]), :is(* > [class*=\"ClippedBody-\"]):not(*))"},{"selector":":has(> [class*=\"footer-\"] [data-thread-scroll-footer])","attribute":"data-dream-has-17","branches":[{"selector":"[class*=\"footer-\"] [data-thread-scroll-footer]","relation":"child"}],"replacement":":is(:where([data-dream-has-17]), :is(* > [class*=\"footer-\"] [data-thread-scroll-footer]):not(*))"},{"selector":":has([data-app-shell-workspace-layout-toggle])","attribute":"data-dream-has-18","branches":[{"selector":"[data-app-shell-workspace-layout-toggle]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-18]), :is(* [data-app-shell-workspace-layout-toggle]):not(*))"},{"selector":":has(> [data-mention-list-scroll-area])","attribute":"data-dream-has-19","branches":[{"selector":"[data-mention-list-scroll-area]","relation":"child"}],"replacement":":is(:where([data-dream-has-19]), :is(* > [data-mention-list-scroll-area]):not(*))"},{"selector":":has(~ [role=\"dialog\"] [data-testid=\"image-preview-dismiss-area\"] table)","attribute":"data-dream-has-20","branches":[{"selector":"[role=\"dialog\"] [data-testid=\"image-preview-dismiss-area\"] table","relation":"sibling"}],"replacement":":is(:where([data-dream-has-20]), :is(* ~ [role=\"dialog\"] [data-testid=\"image-preview-dismiss-area\"] table):not(*))"},{"selector":":has([data-testid=\"image-preview-dismiss-area\"] table)","attribute":"data-dream-has-21","branches":[{"selector":"[data-testid=\"image-preview-dismiss-area\"] table","relation":"descendant"}],"replacement":":is(:where([data-dream-has-21]), :is(* [data-testid=\"image-preview-dismiss-area\"] table):not(*))"},{"selector":":has(table)","attribute":"data-dream-has-22","branches":[{"selector":"table","relation":"descendant"}],"replacement":":is(:where([data-dream-has-22]), :is(* table):not(*))"},{"selector":":has([data-testid=\"image-preview-dismiss-area\"])","attribute":"data-dream-has-23","branches":[{"selector":"[data-testid=\"image-preview-dismiss-area\"]","relation":"descendant"}],"replacement":":is(:where([data-dream-has-23]), :is(* [data-testid=\"image-preview-dismiss-area\"]):not(*))"},{"selector":":has(> #codex-dream-skin-media)","attribute":"data-dream-has-24","branches":[{"selector":"#codex-dream-skin-media","relation":"child"}],"replacement":":is(:where([data-dream-has-24]), :is(* > #codex-dream-skin-media):not(*))"}]
    .filter((item) => cssText.includes(item.selector));
  for (const { selector, replacement } of CSS_PREDICATES) {
    cssText = cssText.replaceAll(selector, replacement);
  }
  // Local built-in effects only. Unknown settings cannot activate motion or
  // inject arbitrary style/markup through the renderer.
  const performanceMode = ["balanced", "saver"].includes(THEME.performanceMode)
    ? THEME.performanceMode : "smooth";
  const idleReleaseMs = { smooth: 30000, balanced: 15000, saver: 8000 }[performanceMode];
  const ANIMATION = THEME.animation || {};
  const animationEnabled = ANIMATION.enabled === true &&
    ["aurora", "starfield"].includes(ANIMATION.preset) &&
    ["auto", "low"].includes(ANIMATION.power);
  const ART = THEME.art && typeof THEME.art === "object" ? THEME.art : {};
  const ART_METADATA = THEME.artMetadata && typeof THEME.artMetadata === "object"
    ? THEME.artMetadata : null;
  const ANALYSIS_CACHE_KEY = "__CODEX_DREAM_SKIN_ANALYSIS_CACHE__";
  const THEME_VARIABLES = [
    "--ds-upload-panel-alpha", "--ds-upload-bg-alpha", "--ds-upload-panel-alt-alpha",
    "--ds-user-surface-alpha", "--ds-home-art-alpha",
    "--ds-bg", "--ds-panel", "--ds-panel-2", "--ds-green", "--ds-lime", "--ds-on-accent",
    "--ds-cyan", "--ds-purple", "--ds-text", "--ds-muted", "--ds-line",
    "--ds-bg-rgb", "--ds-panel-rgb", "--ds-panel-2-rgb", "--ds-accent-rgb",
    "--ds-accent-alt-rgb", "--ds-secondary-rgb", "--ds-highlight-rgb",
    "--ds-text-rgb", "--ds-muted-rgb", "--ds-line-rgb",
    "--dream-art-focus-x", "--dream-art-focus-y", "--dream-art-position",
    "--dream-skin-focus-x", "--dream-skin-focus-y", "--dream-skin-art-position",
    "--dream-skin-name", "--dream-skin-tagline", "--dream-skin-project-prefix",
    "--dream-skin-project-label", "--dream-skin-brand-subtitle", "--dream-skin-status",
    "--dream-skin-quote", "--dream-skin-art",
    "--dream-wallpaper-fit", "--dream-wallpaper-position", "--ds-art-position",
    "--dream-wallpaper-image-size", "--dream-wallpaper-view-box",
    "--ds-theme-color-background", "--ds-theme-color-panel",
    "--ds-theme-color-panel-alt", "--ds-theme-color-accent",
    "--ds-theme-color-accent-alt", "--ds-theme-color-secondary",
    "--ds-theme-color-highlight", "--ds-theme-color-text",
    "--ds-theme-color-muted", "--ds-theme-color-line",
    "--ds-theme-font-family", "--ds-theme-font-scale",
    "--ds-theme-surface-radius", "--ds-theme-surface-opacity",
    "--ds-theme-surface-blur", "--ds-theme-surface-border-alpha",
    "--ds-theme-surface-shadow", "--ds-theme-image-focus-x",
    "--ds-theme-image-focus-y", "--ds-theme-image-zoom",
    "--ds-theme-image-dim", "--ds-theme-image-task-intensity",
    "--ds-theme-density-scale", "--ds-theme-motion-level",
  ];
  const selectorByKey = new Map(SELECTOR_CONTRACT.selectors.map((entry) => [entry.key, entry]));
  const stableTestidSelector = (testid) => SELECTOR_CONTRACT.stableTestids?.includes(testid)
    ? `[data-testid="${testid}"]` : null;
  const installToken = {};
  const existingAnalysisCache = window[ANALYSIS_CACHE_KEY];
  const analysisCache = existingAnalysisCache && typeof existingAnalysisCache.get === "function" &&
    typeof existingAnalysisCache.set === "function" ? existingAnalysisCache : new Map();
  window[ANALYSIS_CACHE_KEY] = analysisCache;
  let artAnalysis = typeof THEME.artKey === "string" ? analysisCache.get(THEME.artKey) ?? null : null;
  let analysisTimer = null;
  let rootObserver = null;
  let partObserver = null;
  let bodyReadyHandler = null;
  let styleMode = null;
  let styleNode = null;
  let styleSheet = null;
  const now = () => typeof performance === "object" && typeof performance.now === "function"
    ? performance.now() : Date.now();
  const metrics = {
    ensureCalls: 0,
    rootPasses: 0,
    routePasses: 0,
    layoutReads: 0,
    attributeWrites: 0,
    styleWrites: 0,
    styleRepairs: 0,
    partPasses: 0,
    partWrites: 0,
    predicatePasses: 0,
    predicateWrites: 0,
    predicateMs: 0,
    navigationEvents: 0,
    safetyPasses: 0,
    analysisRuns: 0,
    analysisCacheHits: artAnalysis ? 1 : 0,
    firstEnsureMs: null,
    analysisMs: null,
  };

  // The transition is a direct child of body, never a Codex route or part.
  const transitionLayers = new WeakSet();
  let previous = window[STATE_KEY];
  // Retain only the old artwork, never the conversation or its DOM.
  const snapshot = (previous) => {
    if (!document.body || !previous || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return null;
    try {
      const video = document.getElementById(MEDIA_ID);
      const source = video || previous.decodedArt;
      if (!source) return null;
      const width = source.videoWidth || source.naturalWidth || source.width;
      const height = source.videoHeight || source.naturalHeight || source.height;
      if (!width || !height || width * height > 16777216) return null;
      // Only a detached, known-still theme image can be retained safely.
      // Freeze videos before cleanup so no decoder overlaps the next one.
      const keepImage = !video && source.tagName === "IMG" && source.complete &&
        !source.isConnected && previous.stillArtUrls?.has(source.src);
      const layer = keepImage ? source : document.createElement("canvas");
      if (!layer.animate) return null;
      if (!keepImage) {
        layer.width = width;
        layer.height = height;
        layer.getContext("2d").drawImage(source,0,0);
      }
      const style = getComputedStyle(video || document.body);
      // Stills use background-size, so their computed object-view-box is
      // always "none". Carry the old crop over before cleanup clears it.
      const crop = !video && document.documentElement.style.getPropertyValue("--dream-wallpaper-view-box");
      layer.setAttribute("aria-hidden","true");
      Object.assign(layer.style,{position:"fixed",inset:"0",width:"100vw",height:"100vh",
        zIndex:"-1",pointerEvents:"none",objectFit:video ? style.objectFit : style.backgroundSize.split(",").pop().trim() === "contain" ? "contain" : "cover",
        objectPosition:video ? style.objectPosition : style.backgroundPosition.split(",").pop().trim(),
        objectViewBox:crop || style.objectViewBox, opacity:String(previous.config?.wallpaperReveal ?? 1)});
      if (keepImage) layer.draggable = false;
      if (layer.parentElement !== document.body) document.body.appendChild(layer);
      return layer;
    } catch { return null; }
  };
  let outgoing = null;
  let fadeTimer;
  const releaseOutgoing = (layer) => {
    if (!layer || layer.released) return;
    layer.released = true;
    layer.remove();
    if (layer.tagName === "IMG") {
      layer.removeAttribute("src");
    } else {
      layer.width = 0;
      layer.height = 0;
    }
    const animation = layer.fadeAnimation;
    layer.fadeAnimation = null;
    try { animation?.cancel?.(); } catch {}
  };
  const removeOutgoing = (layer = outgoing) => {
    if (!layer) return;
    if (layer === outgoing) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
      outgoing = null;
    }
    releaseOutgoing(layer);
  };
  const armOutgoing = (layer) => {
    clearTimeout(fadeTimer);
    outgoing = layer;
    if (layer) transitionLayers.add(layer);
    fadeTimer = layer ? setTimeout(() => removeOutgoing(layer), 8000) : null;
  };
  armOutgoing(snapshot(previous));
  const fade = () => {
    if (!outgoing || outgoing.fading) return;
    const layer = outgoing;
    layer.fading = true;
    // Keep the outgoing frame above the new media at the same negative z-index.
    document.body.appendChild(layer);
    const animation = layer.animate([{opacity:layer.style.opacity},{opacity:0}],{duration:320,easing:"ease-out",fill:"forwards"});
    layer.fadeAnimation = animation;
    animation.finished.then(() => removeOutgoing(layer), () => removeOutgoing(layer));
  };

  // Sample small regions once for stills and three times during video startup.
  // Freeze the result to avoid pumping brightness when a scene changes.
  let glass = null, sampleTimer, resizeTimer, sampleGeneration = 0;
  // Map the viewport back to the source. With cover, both the zoom inset
  // and the remaining object-fit overflow use the same alignment point.
  // Contain keeps the whole image. Leave unframed theme palettes intact.
  const tintCrop = (source) => {
    const frame = THEME.wallpaperFraming;
    if (frame?.mode !== "cover" || !window.innerWidth || !window.innerHeight) return [];
    const w = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    if (!w || !h) return [];
    const scale = Math.max(window.innerWidth / w, window.innerHeight / h) * frame.zoom;
    const width = clamp(Math.round(window.innerWidth / scale), 1, w);
    const height = clamp(Math.round(window.innerHeight / scale), 1, h);
    return [Math.round((w - width) * frame.x), Math.round((h - height) * frame.y), width, height];
  };
  let pendingTint = false;
  const interruptTint = () => {
    sampleGeneration++;
    clearTimeout(sampleTimer);
    pendingTint = true;
  };
  const readyFrame = (source) => {
    if (window[STATE_KEY]?.installToken !== installToken) return;
    fade();
    if (glass || !source) return;
    if (fileIdle()) return interruptTint();
    pendingTint = false;
    clearTimeout(sampleTimer);
    const generation = ++sampleGeneration;
    const stale = () => {
      if (generation !== sampleGeneration || window[STATE_KEY]?.installToken !== installToken || glass) return true;
      if (fileIdle()) { interruptTint(); return true; }
      return false;
    };
    const samples = [];
    let ctx;
    const read = async () => {
      if (stale()) return;
      try {
        if (!ctx) {
          const tile = document.createElement("canvas");
          tile.width = 24;
          tile.height = 16;
          ctx = tile.getContext("2d",{willReadFrequently:true});
        }
        // Resize only the palette sample before CPU readback. Drawing a
        // hardware video directly can cache a full-size RGBA conversion.
        const crop = tintCrop(source);
        let bitmap;
        if (source.tagName === "VIDEO" && typeof window.createImageBitmap === "function") {
          try {
            bitmap = await window.createImageBitmap(source, ...crop, {resizeWidth:24, resizeHeight:16});
          } catch { /* Older clients can still sample the video directly. */ }
        }
        try {
          if (stale()) return;
          if (bitmap) ctx.drawImage(bitmap,0,0,24,16);
          else ctx.drawImage(source,...crop,0,0,24,16);
        } finally {
          bitmap?.close();
        }
        const pixels = ctx.getImageData(0,0,24,16).data;
        const region = (x,y,w,h) => {
          const sum = [0,0,0];
          let n = 0;
          for (let j=y;j<y+h;j++) for (let i=x;i<x+w;i++) {
            const offset = 4*(j*24+i);
            if (pixels[offset+3]<128) continue;
            n++;
            for (let c=0;c<3;c++) sum[c]+=pixels[offset+c];
          }
          return n ? sum.map(v=>v/n) : null;
        };
        const pair = [region(0,0,5,16),region(7,11,15,5)];
        if (!pair.every(Boolean)) return;
        samples.push(pair);
        if (videoConfig.mediaType === "video" && samples.length < 3) {
          sampleTimer = setTimeout(read, 780);
          return;
        }
        glass = pair.map((rgb,i)=>rgb.map((_,c)=>samples.reduce((s,v)=>s+v[i][c],0)/samples.length));
        applyTheme(document.documentElement,resolvedShell());
      } catch { /* Cross-origin streams retain the theme palette. */ }
    };
    read();
  };
  const glassColor = (rgb, light) => {
    const tint = rgb.map(channel=>Math.round((light ? 252 : 25)*0.89+channel*0.11));
    return "#" + tint.map(c=>c.toString(16).padStart(2,"0")).join("");
  };
  const resizeTint = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const state = window[STATE_KEY];
      if (state?.installToken !== installToken) return;
      const source = state.decodedArt || document.getElementById(MEDIA_ID);
      if (!source) return;
      glass = null;
      readyFrame(source);
    }, 200);
  };
  // Keep only the sheet across the synchronous handoff. A custom theme
  // can change CSS without changing the base renderer or its revision.
  let inheritedSheet = previous?.styleRevision === STYLE_REVISION &&
    previous?.styleSheet && previous.matchesStyle?.(cssText) ? previous.styleSheet : null;
  if (typeof previous?.cleanup === "function") previous.cleanup();
  window[DISABLED_KEY] = false;

  armHeartbeat(HEARTBEAT_KEY, STATE_KEY, DISABLED_KEY);
  // Preserve recovery only across a synchronous replacement. A user pause
  // has no successor and can drop the reference even in a throttled tab.
  if (typeof previous?.ensure === "function") window[HEARTBEAT_KEY].state = previous;
  previous = null;

  const existingStyleRegistry = window[STYLE_REGISTRY_KEY];
  const styleRegistry = existingStyleRegistry instanceof Set ? existingStyleRegistry : new Set();
  window[STYLE_REGISTRY_KEY] = styleRegistry;
  const stillArtUrls = new Set();
  const makeArtUrl = artDataUrl => {
    if (!artDataUrl) return null;
    const comma = artDataUrl.indexOf(",");
    if (comma < 0) return null;
    const mime = /^data:([^;,]+)/.exec(artDataUrl)?.[1] || "image/png";
    const binary = atob(artDataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    // A marker in unrelated bytes may conservatively select a snapshot.
    if (mime === "image/jpeg" || (mime === "image/png" && !binary.includes("acTL")) ||
        (mime === "image/webp" && !binary.includes("ANIM"))) stillArtUrls.add(url);
    return url;
  };
  const artUrl = makeArtUrl(artDataUrl);
  const darkUrl = THEME.darkCompanion ? makeArtUrl(THEME.darkCompanion) : null;
  let loadedArt = artUrl;
  let requestedArt = null;
  const switchArt = shell => {
    const desired = darkUrl && shell === "dark" ? darkUrl : artUrl;
    if (!darkUrl || desired === requestedArt) return;
    requestedArt = desired;
    if (desired === loadedArt) return;
    const img = new window.Image();
    img.onload = () => {
      const state = window[STATE_KEY];
      if (state?.installToken !== installToken || requestedArt !== desired) return;
      removeOutgoing();
      armOutgoing(snapshot(state));
      loadedArt = desired;
      state.decodedArt = img;
      glass = null;
      setStyleProperty(document.documentElement,"--dream-skin-art",'url("' + desired + '")');
      readyFrame(img);
    };
    img.src = desired;
  };

  const rawMedia = THEME.media && typeof THEME.media === "object" ? THEME.media : {};
  const numberIn = (value, min, max, fallback) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= min && numeric <= max ? numeric : fallback;
  };
  const videoConfig = {
    mediaType: rawMedia.type === "video" ? "video" : "image",
    transport: rawMedia.transport === "poster" ? "poster" : "video",
    posterTime: numberIn(rawMedia.posterTime, 0, 7200, 2),
    mediaMime: typeof rawMedia.mime === "string" ? rawMedia.mime : null,
    mediaSize: Number.isSafeInteger(rawMedia.size) ? rawMedia.size : -1,
    playbackRate: numberIn(rawMedia.playbackRate, 0.25, 2, 1),
    streamUrl: typeof rawMedia.streamUrl === "string" ? rawMedia.streamUrl : null,
    streamCodec: typeof rawMedia.codec === "string" ? rawMedia.codec : "avc1.42c01f",
    wallpaperReveal: numberIn(rawMedia.opacity, 0, 1, 1),
  };
  let mediaUrl = null;
  let posterArtUrl = null;
  let posterAspect = null;
  let posterCaptureStarted = false;
  let posterTimer = null;
  let mediaTransfer = null;
  let streamController = null;
  // Wallpaper revival bookkeeping. A scene-stream controller survives its own
  // failure (the finally in startStream only clears aborted runs), so its
  // liveness is judged from stats instead of from mere existence. mediaWatch
  // records the last observed currentTime while playback is expected: a
  // wallpaper must always advance, so a frozen element is a stalled decode
  // pipeline, not a paused one.
  const MEDIA_STALL_MS = 10000;
  const STREAM_CONNECT_TIMEOUT_MS = 15000;
  const STREAM_APPEND_TIMEOUT_MS = 20000;
  // A freshly assigned source with no decoded frame yet is loading, not dead:
  // only a silent window this long (no playback, no readyState movement) may
  // be judged stalled so the first buffer gets a fair chance.
  const STREAM_LOAD_TIMEOUT_MS = 15000;
  const STREAM_RETRY_MAX_MS = 30000;
  const streamRetry = { failures: 0, lastAttempt: 0 };
  const mediaWatch = { time: null, at: 0 };
  let streamReviveRequested = false;
  // "mse" pipes the scene stream through MediaSource; "direct" hands the
  // stream URL straight to the media element. Newer Codex builds tighten CSP
  // and reject the fMP4 fragments in SourceBuffer even though the element
  // decodes the same bytes natively, so an append-level failure switches the
  // session to direct playback. MSE stays the default so older builds keep
  // their chunk accounting and buffer eviction unchanged.
  let streamMode = "mse";

  const cssString = (value) => JSON.stringify(String(value ?? ""));

  const setStyleProperty = (root, name, value) => {
    if (root.style.getPropertyValue(name) !== value) {
      root.style.setProperty(name, value);
      metrics.styleWrites += 1;
    }
  };

  const setAttribute = (root, name, value) => {
    const normalized = String(value);
    if (root.getAttribute(name) !== normalized) {
      root.setAttribute(name, normalized);
      metrics.attributeWrites += 1;
    }
  };

  const parseRgb = (value) => {
    if (!value || value === "transparent") return null;
    const hex = String(value).trim().match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hex) {
      const digits = hex[1];
      const rgbHex = digits.length <= 4
        ? digits.slice(0, 3).split("").map((digit) => `${digit}${digit}`).join("")
        : digits.slice(0, 6);
      const alphaHex = digits.length === 4
        ? `${digits[3]}${digits[3]}`
        : digits.length === 8 ? digits.slice(6, 8) : "ff";
      const number = Number.parseInt(rgbHex, 16);
      return {
        r: number >> 16,
        g: (number >> 8) & 255,
        b: number & 255,
        alpha: Number.parseInt(alphaHex, 16) / 255,
      };
    }
    const m = String(value).trim().match(
      /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
    );
    if (!m) return null;
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      alpha: m[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(m[4]))),
    };
  };

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  const rgbString = (value) => {
    const rgb = parseRgb(value);
    return rgb ? [rgb.r, rgb.g, rgb.b]
      .map((channel) => Math.round(clamp(channel, 0, 255)))
      .join(" ") : null;
  };

  const rgbToHex = ({ r, g, b }) => `#${[r, g, b]
    .map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0"))
    .join("")}`;

  const relativeLuminance = ({ r, g, b }) => {
    const channels = [r, g, b].map((value) => {
      const normalized = clamp(value, 0, 255) / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };

  const compositeColor = (value, background, alphaOverride = null) => {
    const foreground = parseRgb(value);
    if (!foreground) return background;
    const alpha = clamp(alphaOverride ?? foreground.alpha ?? 1, 0, 1);
    return {
      r: clamp(foreground.r, 0, 255) * alpha + background.r * (1 - alpha),
      g: clamp(foreground.g, 0, 255) * alpha + background.g * (1 - alpha),
      b: clamp(foreground.b, 0, 255) * alpha + background.b * (1 - alpha),
    };
  };

  const readableAccentInk = (accent, panel, panelAlpha = 0.94) => {
    // Match the composer background alpha and compare both possible backdrop
    // extremes so artwork cannot flip the decision.
    const luminances = [0, 255].map((backdrop) => {
      const surface = compositeColor(
        panel,
        { r: backdrop, g: backdrop, b: backdrop },
        panelAlpha,
      );
      return relativeLuminance(compositeColor(accent, surface));
    });
    const whiteContrast = Math.min(...luminances.map((value) => 1.05 / (value + 0.05)));
    const blackContrast = Math.min(...luminances.map((value) => (value + 0.05) / 0.05));
    return whiteContrast >= blackContrast ? "rgb(255 255 255)" : "rgb(0 0 0)";
  };

  const rgbToHsl = ({ r, g, b }) => {
    const values = [r, g, b].map((value) => value / 255);
    const max = Math.max(...values);
    const min = Math.min(...values);
    const lightness = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: lightness };
    const delta = max - min;
    const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let hue;
    if (max === values[0]) hue = (values[1] - values[2]) / delta + (values[1] < values[2] ? 6 : 0);
    else if (max === values[1]) hue = (values[2] - values[0]) / delta + 2;
    else hue = (values[0] - values[1]) / delta + 4;
    return { h: hue * 60, s: saturation, l: lightness };
  };

  const hslToRgb = ({ h, s, l }) => {
    const hue = ((h % 360) + 360) % 360 / 360;
    if (s === 0) {
      const neutral = Math.round(l * 255);
      return { r: neutral, g: neutral, b: neutral };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (offset) => {
      let t = hue + offset;
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return { r: channel(1 / 3) * 255, g: channel(0) * 255, b: channel(-1 / 3) * 255 };
  };

  const detectShellAppearance = () => {
    const root = document.documentElement;
    const nativeTheme = root?.getAttribute("data-theme");
    if (nativeTheme === "dark" || nativeTheme === "light") return nativeTheme;
    if (root?.classList?.contains("electron-dark")) return "dark";
    if (root?.classList?.contains("electron-light")) return "light";
    try { return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch {}
    return "light";
  };

  const makeAdaptivePalette = (sample, shell) => {
    const source = sample || { r: 108, g: 126, b: 136 };
    const hsl = rgbToHsl(source);
    const hue = hsl.s < 0.12 ? 214 : hsl.h;
    const saturation = clamp(hsl.s, 0.38, 0.72);
    const accent = hslToRgb({ h: hue, s: saturation, l: shell === "light" ? 0.42 : 0.66 });
    const accentAlt = hslToRgb({ h: hue + 12, s: saturation * 0.82, l: shell === "light" ? 0.52 : 0.73 });
    const secondary = hslToRgb({ h: hue - 24, s: saturation * 0.64, l: shell === "light" ? 0.56 : 0.62 });
    const highlight = hslToRgb({ h: hue + 24, s: saturation * 0.76, l: shell === "light" ? 0.36 : 0.58 });
    const neutral = (lightness, chroma = 0.08) => rgbToHex(hslToRgb({ h: hue, s: chroma, l: lightness }));
    return shell === "light" ? {
      background: neutral(0.965, 0.07),
      panel: neutral(0.987, 0.035),
      panelAlt: neutral(0.945, 0.09),
      accent: rgbToHex(accent),
      accentAlt: rgbToHex(accentAlt),
      secondary: rgbToHex(secondary),
      highlight: rgbToHex(highlight),
      text: neutral(0.13, 0.10),
      muted: neutral(0.42, 0.08),
      line: `rgba(${Math.round(accent.r)}, ${Math.round(accent.g)}, ${Math.round(accent.b)}, .24)`,
    } : {
      background: neutral(0.055, 0.045),
      panel: neutral(0.085, 0.04),
      panelAlt: neutral(0.125, 0.05),
      accent: rgbToHex(accent),
      accentAlt: rgbToHex(accentAlt),
      secondary: rgbToHex(secondary),
      highlight: rgbToHex(highlight),
      text: neutral(0.93, 0.025),
      muted: neutral(0.69, 0.03),
      line: `rgba(${Math.round(accent.r)}, ${Math.round(accent.g)}, ${Math.round(accent.b)}, .28)`,
    };
  };

  const resolvedShell = () => {
    if (THEME.appearance === "light" || THEME.appearance === "dark") return THEME.appearance;
    // Image luminance may tune accents and scrims, but auto appearance follows
    // Codex/ChatGPT (or the OS fallback) so a bright wallpaper cannot flip a
    // native dark session back to a light shell after analysis.
    return detectShellAppearance();
  };

  const applyTheme = (root, shell) => {
    const declaredColors = THEME.colors && typeof THEME.colors === "object" ? THEME.colors : {};
    const legacyPalette = THEME.palette && typeof THEME.palette === "object" ? THEME.palette : {};
    // macOS themes use the full `colors` contract; older Windows themes used
    // `palette.accent`. Accept both while keeping one renderer source.
    const colors = Object.keys(declaredColors).length ? declaredColors : legacyPalette;
    const hasExplicitKeyList = Array.isArray(THEME.explicitColorKeys);
    const explicit = new Set(hasExplicitKeyList ? THEME.explicitColorKeys : []);
    if (!hasExplicitKeyList && (THEME.colorMode === "explicit" || !Object.hasOwn(THEME, "colorMode"))) {
      for (const key of Object.keys(declaredColors)) explicit.add(key);
    }
    if (typeof legacyPalette.accent === "string") explicit.add("accent");
    const explicitAlpha = (name) => {
      const value = declaredColors[name];
      if (!explicit.has(name) || typeof value !== "string") return null;
      const source = value.trim();
      const supplied = /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i.test(source)
        || /^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*\)$/i.test(source);
      return supplied ? parseRgb(source)?.alpha ?? null : null;
    };
    // Preferences are supplied by the local injector, never by the theme ZIP.
    // Transparency is the visible wallpaper percentage (30 => alpha .70).
    const userAlpha = typeof THEME.userTransparency === "number"
      && Number.isFinite(THEME.userTransparency)
      && THEME.userTransparency >= 0 && THEME.userTransparency <= 100
      ? (100 - THEME.userTransparency) / 100 : null;
    const panelAlpha = userAlpha ?? explicitAlpha("panel") ?? 0.70;
    const artAlpha = userAlpha ?? explicitAlpha("background") ?? explicitAlpha("panel");
    const backgroundAlpha = artAlpha ?? panelAlpha;
    const panelAltAlpha = userAlpha ?? explicitAlpha("panelAlt") ?? panelAlpha;
    if (userAlpha !== null) setStyleProperty(root, "--ds-user-surface-alpha", String(userAlpha));
    else root.style.removeProperty("--ds-user-surface-alpha");
    const uploadAlphas = {
      "--ds-upload-panel-alpha": panelAlpha,
      "--ds-upload-bg-alpha": backgroundAlpha,
      "--ds-home-art-alpha": artAlpha,
      "--ds-upload-panel-alt-alpha": panelAltAlpha,
    };
    for (const [name, alpha] of Object.entries(uploadAlphas)) {
      if (alpha !== null) setStyleProperty(root, name, String(alpha));
      else root.style.removeProperty(name);
    }
    if (Object.values(uploadAlphas).some((alpha) => alpha !== null)) {
      setAttribute(root, "data-dream-upload-alpha", "true");
    } else root.removeAttribute("data-dream-upload-alpha");
    // Wallpaper-only stops here: transparency knobs stay live, but the shell
    // keeps its official palette, fonts, shapes and layout untouched.
    if (glass) {
      const light = shell === "light";
      for (const [index,name] of ["side","composer"].entries()) {
        setStyleProperty(root,"--dream-tint-"+name,glassColor(glass[index], light));
      }
      setAttribute(root,"data-dream-glass","ready");
    }
    if (UI_MODE === "wallpaper-only") return;

    const videoTint = glass && videoConfig.mediaType === "video"
      ? {r:glass[1][0],g:glass[1][1],b:glass[1][2]} : null;
    const adaptive = makeAdaptivePalette(videoTint || artAnalysis?.accentRgb, shell);
    if (glass) {
      adaptive.panel = glassColor(glass[0],shell === "light");
      adaptive.panelAlt = glassColor(glass[1],shell === "light");
    }
    const legacyLight = (THEME.appearance === undefined || THEME.appearance === "auto"
      || THEME.appearance === "none")
      && THEME.colorMode !== "explicit" && shell === "light";
    const structural = new Set(["background", "panel", "panelAlt", "text", "muted"]);
    const pick = (name) => {
      const allowExplicit = explicit.has(name) && !(legacyLight && structural.has(name));
      return allowExplicit && typeof colors[name] === "string" ? colors[name] : adaptive[name];
    };
    const accent = pick("accent");
    const accentAlt = explicit.has("accentAlt") ? pick("accentAlt") : (explicit.has("accent") ? accent : adaptive.accentAlt);
    const variables = {
      "--ds-bg": pick("background"),
      "--ds-panel": pick("panel"),
      "--ds-panel-2": pick("panelAlt"),
      "--ds-green": accent,
      "--ds-lime": accentAlt,
      "--ds-cyan": pick("secondary"),
      "--ds-purple": pick("highlight"),
      "--ds-text": pick("text"),
      "--ds-muted": pick("muted"),
      "--ds-line": explicit.has("line") && typeof colors.line === "string" ? colors.line : adaptive.line,
    };

    for (const [name, value] of Object.entries(variables)) {
      if (typeof value === "string" && value) setStyleProperty(root, name, value);
    }
    if (explicit.has("accent")) {
      const accentInk = readableAccentInk(
        accent,
        variables["--ds-panel"],
        panelAlpha ?? 0.94,
      );
      if (accentInk) setStyleProperty(root, "--ds-on-accent", accentInk);
    }
    const publicColors = {
      "--ds-theme-color-background": `rgb(${rgbString(variables["--ds-bg"])} / ${backgroundAlpha})`,
      "--ds-theme-color-panel": `rgb(${rgbString(variables["--ds-panel"])} / ${panelAlpha})`,
      "--ds-theme-color-panel-alt": `rgb(${rgbString(variables["--ds-panel-2"])} / ${panelAltAlpha})`,
      "--ds-theme-color-accent": variables["--ds-green"],
      "--ds-theme-color-accent-alt": variables["--ds-lime"],
      "--ds-theme-color-secondary": variables["--ds-cyan"],
      "--ds-theme-color-highlight": variables["--ds-purple"],
      "--ds-theme-color-text": variables["--ds-text"],
      "--ds-theme-color-muted": variables["--ds-muted"],
      "--ds-theme-color-line": variables["--ds-line"],
    };
    for (const [name, value] of Object.entries(publicColors)) {
      if (typeof value === "string" && value) setStyleProperty(root, name, value);
    }
    setStyleProperty(root, "--ds-theme-surface-radius", "12px");
    setStyleProperty(root, "--ds-theme-surface-opacity", "1");
    setStyleProperty(root, "--ds-theme-surface-blur", "0px");
    setStyleProperty(root, "--ds-theme-font-family", "system");
    setStyleProperty(root, "--ds-theme-font-scale", "1");
    setStyleProperty(root, "--ds-theme-surface-border-alpha", "0.14");
    setStyleProperty(root, "--ds-theme-surface-shadow", "soft");
    setStyleProperty(root, "--ds-theme-image-zoom", "1");
    setStyleProperty(root, "--ds-theme-image-dim", "0");
    setStyleProperty(root, "--ds-theme-image-task-intensity", "0.35");
    setStyleProperty(root, "--ds-theme-density-scale", "standard");
    setStyleProperty(root, "--ds-theme-motion-level", "standard");
    const rgbVariables = {
      "--ds-bg-rgb": variables["--ds-bg"],
      "--ds-panel-rgb": variables["--ds-panel"],
      "--ds-panel-2-rgb": variables["--ds-panel-2"],
      "--ds-accent-rgb": variables["--ds-green"],
      "--ds-accent-alt-rgb": variables["--ds-lime"],
      "--ds-secondary-rgb": variables["--ds-cyan"],
      "--ds-highlight-rgb": variables["--ds-purple"],
      "--ds-text-rgb": variables["--ds-text"],
      "--ds-muted-rgb": variables["--ds-muted"],
      "--ds-line-rgb": variables["--ds-line"],
    };
    for (const [name, value] of Object.entries(rgbVariables)) {
      const rgb = rgbString(value);
      if (rgb) setStyleProperty(root, name, rgb);
    }
    setStyleProperty(root, "--dream-skin-name", cssString(THEME.name || "Codex 动态壁纸"));
    setStyleProperty(root, "--dream-skin-tagline", cssString(THEME.tagline || "Make something wonderful."));
    setStyleProperty(root, "--dream-skin-quote", cssString(THEME.quote || "MAKE SOMETHING WONDERFUL"));
    setStyleProperty(root, "--dream-skin-brand-subtitle", cssString(
      THEME.brandSubtitle || "CODEX DREAM SKIN",
    ));
    setStyleProperty(root, "--dream-skin-status", cssString(THEME.statusText || "DREAM SKIN ONLINE"));
    setStyleProperty(root, "--dream-skin-project-prefix", cssString(THEME.projectPrefix || "选择项目 · "));
    setStyleProperty(root, "--dream-skin-project-label", cssString(THEME.projectLabel || "◉  选择项目"));
  };

  const applyArtMetadata = (root) => {
    const profile = artAnalysis || ART_METADATA;
    const inferredSafe = profile?.safeArea || "center";
    const safeArea = ART.safeArea && ART.safeArea !== "auto" ? ART.safeArea : inferredSafe;
    const canonicalSafe = ["left", "right", "center", "none"].includes(safeArea)
      ? safeArea : "center";
    const focusX = typeof ART.focusX === "number" ? ART.focusX
      : profile?.focusX ?? (safeArea === "left" ? 0.72 : safeArea === "right" ? 0.28 : 0.5);
    const focusY = typeof ART.focusY === "number" ? ART.focusY : profile?.focusY ?? 0.5;
    const taskMode = ART.taskMode && ART.taskMode !== "auto"
      ? ART.taskMode : profile?.taskMode || "ambient";
    // Video wallpapers cover the full window like a wide artwork. Without
    // this, the shell keeps its opaque --ds-bg and the fixed video layer is
    // only visible around the content surfaces, never through them.
    const videoActive = videoConfig.mediaType === "video";
    const wide = videoActive || profile?.wide || profile?.aspect === "wide" || profile?.aspect === "ultrawide";
    const aspect = profile?.aspect || "unknown";
    const focusXValue = `${(clamp(focusX, 0, 1) * 100).toFixed(2)}%`;
    const focusYValue = `${(clamp(focusY, 0, 1) * 100).toFixed(2)}%`;

    setAttribute(root, "data-dream-art-wide", wide ? "true" : "false");
    setAttribute(root, "data-dream-art-safe", canonicalSafe);
    setAttribute(root, "data-dream-task-mode", taskMode);
    setAttribute(root, "data-dream-art-safe-area", safeArea);
    setAttribute(root, "data-dream-art-task-mode", taskMode);
    setAttribute(root, "data-dream-art-aspect", aspect);
    setAttribute(root, "data-dream-art-ready", artAnalysis ? "true" : "false");
    setStyleProperty(root, "--dream-art-focus-x", focusXValue);
    setStyleProperty(root, "--dream-art-focus-y", focusYValue);
    setStyleProperty(root, "--dream-art-position", `${focusXValue} ${focusYValue}`);
    setStyleProperty(root, "--dream-skin-focus-x", focusXValue);
    setStyleProperty(root, "--dream-skin-focus-y", focusYValue);
    setStyleProperty(root, "--dream-skin-art-position", `${focusXValue} ${focusYValue}`);
    setStyleProperty(root, "--ds-theme-image-focus-x", String(Number(focusX.toFixed(4))));
    setStyleProperty(root, "--ds-theme-image-focus-y", String(Number(focusY.toFixed(4))));
    const framing = THEME.wallpaperFraming;
    if (framing) {
      const { mode, zoom, x, y } = framing;
      const position = `${x * 100}% ${y * 100}%`;
      const ratio = posterAspect ?? profile?.ratio;
      const imageSize = zoom > 1 && ratio > 0
        ? `max(${100 * zoom}vw, ${100 * zoom * ratio}vh) auto` : mode;
      // Crop equal fractions of each dimension before object-fit. The
      // remaining rectangle keeps the source aspect ratio at every zoom.
      const inset = 100 * (1 - 1 / zoom);
      const viewBox = zoom === 1 ? "none"
        : `inset(${inset * y}% ${inset * (1 - x)}% ${inset * (1 - y)}% ${inset * x}%)`;
      setStyleProperty(root, "--dream-wallpaper-fit", mode);
      setStyleProperty(root, "--dream-wallpaper-position", position);
      if (UI_MODE === "full") setStyleProperty(root, "--ds-art-position", position);
      setStyleProperty(root, "--dream-wallpaper-image-size", imageSize);
      setStyleProperty(root, "--dream-wallpaper-view-box", viewBox);
    } else if (typeof ART.focusX === "number" || typeof ART.focusY === "number") {
      setStyleProperty(root, "--dream-wallpaper-position", `${focusXValue} ${focusYValue}`);
    }
  };

  const analyzeArt = () => new Promise((resolve) => {
    const startedAt = now();
    metrics.analysisRuns += 1;
    if (typeof window.Image !== "function" || !document?.createElement) {
      metrics.analysisMs = Number((now() - startedAt).toFixed(3));
      resolve(null);
      return;
    }
    const image = new window.Image();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (analysisTimer) clearTimeout(analysisTimer);
      analysisTimer = null;
      metrics.analysisMs = Number((now() - startedAt).toFixed(3));
      resolve(value);
    };
    analysisTimer = setTimeout(() => finish(null), 6000);
    image.onerror = () => finish(null);
    image.onload = () => {
      try {
        if (window[STATE_KEY]?.installToken === installToken && videoConfig.mediaType === "image" && loadedArt === artUrl) {
          window[STATE_KEY].decodedArt = image;
          readyFrame(image);
        }
        const ratio = image.naturalWidth / image.naturalHeight;
        if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("Invalid image dimensions");
        const maxDimension = 96;
        const width = Math.max(16, Math.round(ratio >= 1 ? maxDimension : maxDimension * ratio));
        const height = Math.max(16, Math.round(ratio >= 1 ? maxDimension / ratio : maxDimension));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext?.("2d", { willReadFrequently: true });
        if (!context) throw new Error("Canvas is unavailable");
        context.drawImage(image, 0, 0, width, height);
        const data = context.getImageData(0, 0, width, height).data;
        const samples = new Array(width * height);
        const bins = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
        let lightTotal = 0;
        let count = 0;

        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const offset = (y * width + x) * 4;
            if (data[offset + 3] < 32) continue;
            const rgb = { r: data[offset], g: data[offset + 1], b: data[offset + 2] };
            const light = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
            const hsl = rgbToHsl(rgb);
            samples[y * width + x] = { light, saturation: hsl.s };
            lightTotal += light;
            count += 1;
            if (hsl.s >= 0.16 && hsl.l >= 0.16 && hsl.l <= 0.86) {
              const bin = bins[Math.min(23, Math.floor(hsl.h / 15))];
              const weight = hsl.s * (1 - Math.abs(hsl.l - 0.52) * 0.85);
              bin.weight += weight;
              bin.r += rgb.r * weight;
              bin.g += rgb.g * weight;
              bin.b += rgb.b * weight;
            }
          }
        }
        if (!count) throw new Error("Image has no visible pixels");
        const brightness = lightTotal / count;
        const information = (start, end) => {
          let total = 0;
          let totalSquared = 0;
          let edges = 0;
          let edgeCount = 0;
          let pixels = 0;
          for (let y = 0; y < height; y += 1) {
            for (let x = start; x < end; x += 1) {
              const sample = samples[y * width + x];
              if (!sample) continue;
              total += sample.light;
              totalSquared += sample.light * sample.light;
              pixels += 1;
              const previous = x > start ? samples[y * width + x - 1] : null;
              const above = y > 0 ? samples[(y - 1) * width + x] : null;
              if (previous) { edges += Math.abs(sample.light - previous.light); edgeCount += 1; }
              if (above) { edges += Math.abs(sample.light - above.light); edgeCount += 1; }
            }
          }
          const mean = pixels ? total / pixels : 0;
          const variance = pixels ? Math.max(0, totalSquared / pixels - mean * mean) : 1;
          return Math.sqrt(variance) * 0.58 + (edgeCount ? edges / edgeCount : 1) * 0.42;
        };
        const zoneWidth = Math.max(1, Math.floor(width * 0.38));
        const leftInformation = information(0, zoneWidth);
        const rightInformation = information(width - zoneWidth, width);
        let safeArea = "center";
        if (leftInformation < rightInformation * 0.86) safeArea = "left";
        else if (rightInformation < leftInformation * 0.86) safeArea = "right";

        let saliencyTotal = 0;
        let saliencyX = 0;
        let saliencyY = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const sample = samples[y * width + x];
            if (!sample) continue;
            const previous = x > 0 ? samples[y * width + x - 1] : null;
            const above = y > 0 ? samples[(y - 1) * width + x] : null;
            const edge = (previous ? Math.abs(sample.light - previous.light) : 0) +
              (above ? Math.abs(sample.light - above.light) : 0);
            const weight = 0.01 + Math.abs(sample.light - brightness) * 0.48 +
              sample.saturation * 0.34 + edge * 0.28;
            saliencyTotal += weight;
            saliencyX += (x + 0.5) / width * weight;
            saliencyY += (y + 0.5) / height * weight;
          }
        }
        let focusX = saliencyTotal ? saliencyX / saliencyTotal : 0.5;
        let focusY = saliencyTotal ? saliencyY / saliencyTotal : 0.5;
        if (safeArea === "left") focusX = Math.max(0.64, focusX);
        if (safeArea === "right") focusX = Math.min(0.36, focusX);
        focusX = clamp(focusX, 0.12, 0.88);
        focusY = clamp(focusY, 0.18, 0.82);

        const accentBin = bins.reduce((best, candidate) => candidate.weight > best.weight ? candidate : best, bins[0]);
        const accentRgb = accentBin.weight > 0 ? {
          r: accentBin.r / accentBin.weight,
          g: accentBin.g / accentBin.weight,
          b: accentBin.b / accentBin.weight,
        } : null;
        const aspect = ratio >= 2.25 ? "ultrawide" : ratio >= 1.45 ? "wide"
          : ratio >= 1.08 ? "landscape" : ratio >= 0.9 ? "square" : "portrait";
        finish({
          width: image.naturalWidth,
          height: image.naturalHeight,
          ratio,
          wide: ratio >= 1.75,
          aspect,
          brightness,
          shell: brightness >= 0.58 ? "light" : "dark",
          safeArea,
          focusX,
          focusY,
          taskMode: ratio >= 2.25 ? "banner" : "ambient",
          accentRgb,
        });
      } catch {
        finish(null);
      }
    };
    image.src = artUrl;
  });

  const installStyle = () => {
    try {
      if (!("adoptedStyleSheets" in document) || typeof CSSStyleSheet !== "function") {
        throw new Error("Constructable stylesheets are unavailable");
      }
      const sheet = inheritedSheet || new CSSStyleSheet();
      if (typeof sheet.replaceSync !== "function") throw new Error("replaceSync is unavailable");
      if (!inheritedSheet) sheet.replaceSync(cssText);
      const retained = [...document.adoptedStyleSheets]
        .filter((candidate) => !styleRegistry.has(candidate));
      document.adoptedStyleSheets = [...retained, sheet];
      styleRegistry.clear();
      styleRegistry.add(sheet);
      document.getElementById(STYLE_ID)?.remove();
      styleSheet = sheet;
      styleMode = "adopted";
      return;
    } catch {
      styleSheet = null;
    }

    styleNode = document.getElementById(STYLE_ID) || document.createElement("style");
    styleNode.id = STYLE_ID;
    styleNode.textContent = cssText;
    if (!styleNode.parentElement) (document.head || document.documentElement).appendChild(styleNode);
    styleMode = "style";
  };

  const ensureStyle = () => {
    if (styleMode === "adopted" && styleSheet) {
      const current = [...document.adoptedStyleSheets];
      if (!current.includes(styleSheet)) {
        document.adoptedStyleSheets = [...current, styleSheet];
        metrics.styleRepairs += 1;
      }
      return;
    }
    if (styleNode && document.getElementById(STYLE_ID) !== styleNode) {
      document.getElementById(STYLE_ID)?.remove();
      (document.head || document.documentElement).appendChild(styleNode);
      metrics.styleRepairs += 1;
    }
  };

  installStyle();
  inheritedSheet = null;

  const applyRootState = (root) => {
    metrics.rootPasses += 1;
    ensureStyle();
    const shell = resolvedShell();
    setAttribute(root, "data-dream-skin", "active");
    setAttribute(root, SHELL_ATTR, shell);
    // The CSS gate: "full" opts into every reskin rule, "wallpaper-only"
    // (default) keeps only the wallpaper layers and surface transparency.
    setAttribute(root, "data-dream-ui", UI_MODE);
    setAttribute(root, "data-dream-performance", battery ? "saver" : performanceMode);
    // Video themes paint through #codex-dream-skin-media instead of the CSS art
    // layer; "none" keeps the upstream veil gradients translucent over it.
    // Poster transport swaps in one captured frame as static art once the
    // video element has been reclaimed.
    switchArt(shell);
    const effectiveArtUrl = posterArtUrl || loadedArt;
    setStyleProperty(root, "--dream-skin-art", effectiveArtUrl ? `url("${effectiveArtUrl}")` : "none");
    syncArtCover(root);
    // Apply the persisted wallpaper reveal on initial mount too, not only when
    // setWallpaperReveal() is called live, so saved media.opacity < 1 survives
    // restarts for both video and static image wallpapers.
    setStyleProperty(root, "--dream-wallpaper-reveal", videoConfig.wallpaperReveal.toFixed(2));
    setStyleProperty(root, "--dream-wallpaper-cover",
      `${Math.round((1 - videoConfig.wallpaperReveal) * 100)}%`);
    applyTheme(root, shell);
    applyArtMetadata(root);
    syncMediaElement();
    syncStreamState();
    return shell;
  };

  const shellElementPresent = () => {
    const selector = SELECTOR_CONTRACT.selectors.find((entry) => entry.key === "shell-main")?.selector;
    if (!selector) return false;
    try { return Boolean(document.querySelector(selector)); } catch { return false; }
  };

  const setStylePropertyIfChanged = (style, property, value) => {
    if (!style) return false;
    const current = style.getPropertyValue?.(property)?.trim?.() || "";
    if (current === value) return false;
    style.setProperty(property, value);
    return true;
  };

  const syncArtCover = root => {
    if (UI_MODE !== "full") return;
    if ((posterArtUrl || loadedArt) && videoConfig.wallpaperReveal < 1)
      setAttribute(root, "data-dream-art-dim", "true");
    else if (root.hasAttribute("data-dream-art-dim")) root.removeAttribute("data-dream-art-dim");
  };

  const setWallpaperReveal = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 1) return null;
    const state = window[STATE_KEY];
    if (state?.installToken !== installToken) return null;
    videoConfig.wallpaperReveal = numeric;
    state.config.wallpaperReveal = numeric;
    const root = document.documentElement;
    setStylePropertyIfChanged(root?.style, "--dream-wallpaper-reveal", numeric.toFixed(2));
    setStylePropertyIfChanged(root?.style, "--dream-wallpaper-cover",
      `${Math.round((1 - numeric) * 100)}%`);
    syncArtCover(root);
    syncMediaElement();
    syncStreamState();
    return numeric;
  };

  // Poster transport (remote desktop sessions): decode exactly one frame out
  // of the transferred video, paint it as static CSS art, then drop the video
  // element and revoke the blob so nothing keeps decoding or compositing.
  const applyPosterFromMedia = (media) => {
    if (posterArtUrl || posterCaptureStarted ||
        videoConfig.transport !== "poster" || !media) return false;
    posterCaptureStarted = true;
    const duration = Number(media.duration);
    const targetTime = Number.isFinite(duration) && duration > 0
      ? Math.min(videoConfig.posterTime, Math.max(0, duration - 0.05))
      : videoConfig.posterTime;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (posterTimer) clearTimeout(posterTimer);
      posterTimer = null;
      // A late seeked/timeout after cleanup (or a replacement install) must
      // neither repaint a cleaned root nor revive the reclaimed media.
      if (window[DISABLED_KEY]) return;
      const state = window[STATE_KEY];
      if (state?.installToken !== installToken) return;
      try {
        if (!media.isConnected || media.readyState < 2) throw new Error("poster frame unavailable");
        const canvas = document.createElement("canvas");
        canvas.width = media.videoWidth || 1920;
        canvas.height = media.videoHeight || 1080;
        canvas.getContext("2d").drawImage(media, 0, 0, canvas.width, canvas.height);
        posterArtUrl = canvas.toDataURL("image/jpeg", 0.86);
        posterAspect = canvas.width / canvas.height;
      } catch {
        // Capture failed (codec or canvas limits): keep the video playing
        // instead of leaving the session without a wallpaper. Mirror the
        // flip into the runtime state so verification reads the live
        // transport instead of the install-time poster snapshot.
        videoConfig.transport = "video";
        state.config.transport = "video";
        syncMediaElement();
        return;
      }
      state.posterArtUrl = posterArtUrl;
      media.pause?.();
      media.removeAttribute?.("src");
      media.load?.();
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
      mediaUrl = null;
      state.mediaUrl = null;
      document.getElementById(MEDIA_ID)?.remove();
      applyRootState(document.documentElement);
      // There will be no video "playing" event for a captured poster.
      // Fade only after the very image used by the CSS background is ready.
      if (outgoing && typeof window.Image === "function") {
        const poster = new window.Image();
        poster.onload = () => {
          if (window[STATE_KEY]?.installToken === installToken && posterArtUrl === poster.src) fade();
        };
        poster.src = posterArtUrl;
      }
    };
    const seek = () => {
      if (settled) return;
      try {
        media.currentTime = targetTime;
      } catch {
        finish();
        return;
      }
      if (media.readyState >= 2 && Math.abs(media.currentTime - targetTime) < 0.01) finish();
    };
    media.addEventListener?.("seeked", finish, { once: true });
    if (media.readyState >= 1) seek();
    else media.addEventListener?.("loadeddata", seek, { once: true });
    // A hidden or throttled surface may never fire seeked; fall through to
    // the video fallback rather than waiting forever. Like analysisTimer, the
    // fallback handle is tracked so cleanup cancels it instead of letting it
    // fire on a torn-down session.
    if (posterTimer) clearTimeout(posterTimer);
    posterTimer = setTimeout(() => finish(), 6000);
    const currentState = window[STATE_KEY];
    if (currentState?.installToken === installToken) currentState.posterTimer = posterTimer;
    return true;
  };

  // Keep the blob for a fast local resume, but return decoder surfaces after a
  // sustained pause. A periodic ensure must not reload a parked player.
  let releaseTimer = null;
  let parkedTime = null;
  const cancelRelease = () => {
    if (releaseTimer !== null) clearTimeout(releaseTimer);
    releaseTimer = null;
  };
  // Last resort for a failed native MP4 decoder. Accept only bounded, flat
  // AVC tracks. Keep native decoding for all healthy videos and MSE scenes.
  // The synchronous form remains a pure parser; metadata lets the bounded
  // reader parse a moov slice while retaining original file sample offsets.
  const readAvcTrack = (buffer, metadata = null) => {
    const view = new DataView(buffer);
    const check = ok => { if (!ok) throw new Error("Unsupported AVC layout"); };
    const base = metadata ? metadata.base : 0;
    check(Number.isSafeInteger(base) && base >= 0);
    const u32 = offset => {
      const local = offset - base;
      check(local >= 0 && local + 4 <= buffer.byteLength);
      return view.getUint32(local);
    };
    const typeAt = offset => String.fromCharCode(
      ...new Uint8Array(buffer, offset - base, 4));
    let budget = 50000;
    function boxes({start, end}, type, skip = 0) {
      const result = [];
      for (let i = start + skip; i + 8 <= end;) {
        const size = u32(i);
        check(--budget > 0 && size >= 8 && i + size <= end);
        if (typeAt(i + 4) === type)
          result.push({start: i + 8, end: i + size});
        i += size;
      }
      return result;
    }
    const one = (...args) => {
      const matches = boxes(...args);
      check(matches.length === 1);
      return matches[0];
    };
    let moov, data;
    if (metadata) {
      check(metadata.moov && metadata.mdat &&
        Number.isSafeInteger(metadata.moov.start) &&
        Number.isSafeInteger(metadata.moov.end) &&
        metadata.moov.start === base &&
        metadata.moov.end - metadata.moov.start === buffer.byteLength);
      check(Number.isSafeInteger(metadata.mdat.start) &&
        Number.isSafeInteger(metadata.mdat.end) &&
        metadata.mdat.start >= 0 && metadata.mdat.end >= metadata.mdat.start);
      ({moov, mdat: data} = metadata);
    } else {
      const file = {start: 0, end: buffer.byteLength};
      data = one(file, "mdat");
      moov = one(file, "moov");
    }
    const tracks = boxes(moov, "trak");
    const mdia = tracks.map(t => one(t, "mdia")).find(m => u32(one(m, "hdlr").start + 8) === 0x76696465);
    check(mdia);
    const header = one(mdia, "mdhd");
    const version = view.getUint8(header.start - base);
    const scaleOffset = header.start + (version === 1 ? 20 : 12);
    check(version <= 1 && scaleOffset + 4 <= header.end);
    const scale = u32(scaleOffset);
    const table = one(one(mdia, "minf"), "stbl");
    const avc = one(one(one(table, "stsd"), "avc1", 8), "avcC", 78);
    check(scale && avc.end - avc.start >= 7 && avc.end - avc.start < 65536);
    const description = new Uint8Array(buffer, avc.start - base, avc.end - avc.start);
    const codec = "avc1." + [...description.slice(1, 4)].map(x => x.toString(16).padStart(2, "0")).join("");
    const sizes = one(table, "stsz");
    check(sizes.start + 12 <= sizes.end);
    const count = u32(sizes.start + 8);
    check(count && count <= 216000 && !u32(sizes.start + 4) && sizes.start + 12 + count * 4 === sizes.end);
    const rows = (name, stride) => {
      const box = one(table, name);
      check(box.start + 8 <= box.end);
      const n = u32(box.start + 4);
      check(n && n <= count && box.start + 8 + n * stride === box.end);
      return Array.from({length:n}, (_,i) => box.start + 8 + i * stride);
    };
    const chunks = rows("stco", 4);
    const groups = rows("stsc", 12);
    check(u32(groups[0]) === 1 && groups.every((pos, i) =>
      u32(pos) <= chunks.length && (!i || u32(pos) > u32(groups[i - 1]))));
    const sync = boxes(table, "stss").length ? rows("stss", 4).map(u32) : null;
    if (sync) check(sync.every((n,i) => n > 0 && n <= count && (!i || n > sync[i - 1])));
    const keys = sync && new Set(sync);
    const timing = (name) => {
      const values = [];
      for (const pos of rows(name, 8)) {
        const repeat = u32(pos);
        check(repeat && repeat + values.length <= count);
        for (let j = 0; j < repeat; ++j) values.push(u32(pos + 4));
      }
      check(values.length === count);
      return values;
    };
    const durations = timing("stts");
    const composition = boxes(table, "ctts")[0];
    const offsets = composition ? timing("ctts") : null;
    const compositionVersion = composition ? view.getUint8(composition.start - base) : 0;
    check(compositionVersion <= 1);
    const signed = compositionVersion === 1;
    const samples = [];
    let group = 0, ticks = 0;
    chunks.forEach((pos, index) => {
      if (group + 1 < groups.length && u32(groups[group + 1]) === index + 1) group++;
      const n = u32(groups[group] + 4);
      check(n && samples.length + n <= count && u32(groups[group] + 8) === 1);
      let offset = u32(pos);
      for (let j = 0; j < n; ++j) {
        const i = samples.length;
        const size = u32(sizes.start + 12 + i * 4);
        check(size && offset >= data.start && offset + size <= data.end && durations[i]);
        const pts = ticks + (signed ? offsets[i] | 0 : offsets?.[i] || 0);
        samples.push({offset, size, timestamp: Math.round(pts * 1e6 / scale),
          type: !keys || keys.has(i + 1) ? "key" : "delta"});
        offset += size;
        ticks += durations[i];
      }
    });
    check(samples.length === count && samples[0].type === "key" && ticks / scale <= 7200);
    return {samples, duration:Math.max(1, Math.round(ticks * 1e6 / scale)),
      config:{codec, description, hardwareAcceleration:"prefer-software"}};
  };

  const AVC_MAX_MOOV_BYTES = 16 * 1024 * 1024;
  const AVC_SAMPLE_WINDOW_BYTES = 1024 * 1024;
  const AVC_MAX_SAMPLE_BYTES = 8 * 1024 * 1024;

  // Read a Blob-like range source without materialising the full video.
  // Only top-level headers and one bounded moov slice are loaded up front;
  // compressed samples are fetched in bounded windows as decoding advances.
  const openAvcStream = async (source, {
    isCurrent = () => true,
    signal = null,
    maxMoovBytes = AVC_MAX_MOOV_BYTES,
    sampleWindowBytes = AVC_SAMPLE_WINDOW_BYTES,
    maxSampleBytes = AVC_MAX_SAMPLE_BYTES,
  } = {}) => {
    const check = ok => { if (!ok) throw new Error("Unsupported AVC layout"); };
    const cancelled = () => {
      const error = new Error("AVC read cancelled");
      error.name = "AbortError";
      return error;
    };
    let closed = false;
    const ensureActive = () => {
      if (closed || signal?.aborted || !isCurrent()) throw cancelled();
    };
    const size = source?.size;
    check(Number.isSafeInteger(size) && size >= 8);
    check(Number.isSafeInteger(maxMoovBytes) && maxMoovBytes >= 8);
    check(Number.isSafeInteger(maxSampleBytes) && maxSampleBytes > 0);
    check(Number.isSafeInteger(sampleWindowBytes) && sampleWindowBytes > 0 &&
      sampleWindowBytes <= maxSampleBytes);
    check(typeof source?.slice === "function");
    const readRange = async (start, length, limit) => {
      ensureActive();
      check(Number.isSafeInteger(start) && Number.isSafeInteger(length) &&
        start >= 0 && length > 0 && length <= limit && start + length <= size);
      const part = source.slice(start, start + length);
      check(part && typeof part.arrayBuffer === "function");
      const buffer = await part.arrayBuffer();
      ensureActive();
      check(buffer && buffer.byteLength === length);
      return new Uint8Array(buffer);
    };
    let offset = 0, budget = 50000;
    let moov = null, mdat = null;
    while (offset + 8 <= size) {
      const header = await readRange(offset, 8, 8);
      const boxSize = new DataView(header.buffer, header.byteOffset, 8).getUint32(0);
      check(--budget > 0 && boxSize >= 8 && offset + boxSize <= size);
      const type = String.fromCharCode(header[4], header[5], header[6], header[7]);
      if (type === "moov") {
        check(!moov);
        moov = {start: offset + 8, end: offset + boxSize};
        check(moov.end - moov.start <= maxMoovBytes);
      } else if (type === "mdat") {
        check(!mdat);
        mdat = {start: offset + 8, end: offset + boxSize};
      }
      offset += boxSize;
    }
    check(moov && mdat);
    const moovBytes = await readRange(moov.start, moov.end - moov.start, maxMoovBytes);
    const track = readAvcTrack(moovBytes.buffer, {base: moov.start, moov, mdat});
    // Copy only the avcC description so the moov range can be released.
    track.config.description = track.config.description.slice();
    check(track.samples.every(sample => sample.size <= maxSampleBytes));
    let windowStart = -1, windowBytes = null;
    const close = () => {
      closed = true;
      windowStart = -1;
      windowBytes = null;
    };
    const viewSample = sample => {
      const local = sample.offset - windowStart;
      check(windowBytes && local >= 0 && local + sample.size <= windowBytes.byteLength);
      return new Uint8Array(windowBytes.buffer, windowBytes.byteOffset + local, sample.size);
    };
    // Cached samples return synchronously so the pump can drain a window in
    // one rAF turn; misses and rejected validation remain Promise-compatible.
    const readSample = index => {
      try {
        ensureActive();
        check(Number.isInteger(index) && index >= 0 && index < track.samples.length);
        const sample = track.samples[index];
        check(Number.isSafeInteger(sample.offset) && Number.isSafeInteger(sample.size) &&
          sample.offset >= mdat.start && sample.offset + sample.size <= mdat.end &&
          sample.size > 0 && sample.size <= maxSampleBytes);
        if (windowBytes && sample.offset >= windowStart &&
            sample.offset + sample.size <= windowStart + windowBytes.byteLength) {
          return viewSample(sample);
        }
        const targetBytes = sample.size > sampleWindowBytes
          ? sample.size + sampleWindowBytes : sampleWindowBytes;
        const length = Math.min(mdat.end - sample.offset, maxSampleBytes, targetBytes);
        return readRange(sample.offset, length, maxSampleBytes).then(bytes => {
          ensureActive();
          windowStart = sample.offset;
          windowBytes = bytes;
          return viewSample(sample);
        });
      } catch (error) {
        return Promise.reject(error);
      }
    };
    return {samples: track.samples, duration: track.duration,
      config: track.config, readSample, close};
  };

  let backup = null, sourceBlob = null, failed = false, generation = 0;
  let pendingRecovery = null;
  let covered = false, battery = false;
  const recoveryKey = "dream-avc-" + THEME.artKey;
  const disposeBackup = () => {
    generation++;
    pendingRecovery?.abort?.();
    pendingRecovery = null;
    backup?.close();
    backup = null;
    failed = false;
  };
  // Keep YUV frames on the video compositor when available. A 2D canvas
  // remains the fallback if a client lacks the API or rejects the stream.
  const createRecoverySurface = (onReady) => {
    let track, writer, video, context;
    let lastCheck = 0, stopped = false;
    let presented = 0, dropped = 0, firstFrame = null, blockedFrame = null;
    let pendingWriteAt = null, blockedSince = null;
    const releaseFirst = () => {
      firstFrame?.close();
      firstFrame = null;
    };
    const releaseBlocked = () => {
      blockedFrame?.close();
      blockedFrame = null;
    };
    // A successful writer.write() only means that the stream accepted a
    // frame. Installation and health must observe the compositor instead.
    const sample = () => {
      if (video) {
        const q = video.getVideoPlaybackQuality?.();
        if (q) {
          const count = q.totalVideoFrames - q.droppedVideoFrames;
          if (count > presented) {
            presented = count;
            pendingWriteAt = null;
            releaseFirst();
          }
          dropped = Math.max(dropped, q.droppedVideoFrames);
        }
      }
      return {frames:presented, drops:dropped};
    };
    const stopStream = () => {
      stopped = true;
      if (video) {
        sample();
        video.onloadeddata = video.onerror = null;
        video.srcObject = null;
      }
      writer?.abort?.()?.catch?.(() => {});
      track?.stop?.();
      video = writer = track = null;
      pendingWriteAt = null;
      blockedSince = null;
      releaseBlocked();
    };
    const startStream = () => {
      if (typeof MediaStreamTrackGenerator !== "function") return false;
      try {
        track = new MediaStreamTrackGenerator({kind:"video"});
        writer = track.writable.getWriter();
        video = document.createElement("video");
        video.muted = video.playsInline = true;
        video.setAttribute("aria-hidden","true");
        video.onloadeddata = () => { if (!stopped) onReady(video); };
        video.onerror = stopStream;
        video.srcObject = new MediaStream([track]);
        video.play().catch(stopStream);
        pendingWriteAt = null;
        blockedSince = null;
        return true;
      } catch {
        stopStream();
        return false;
      }
    };
    const enqueue = (frame, now) => {
      // WritableStream can defer the first write until after the caller
      // releases its frame. A clone shares pixel storage, not lifetime.
      if (!firstFrame && !presented) firstFrame = frame.clone();
      const pending = frame.clone();
      if (pendingWriteAt === null) pendingWriteAt = now;
      try {
        writer.write(pending).catch(stopStream).finally(() => pending.close());
      } catch (error) {
        pending.close();
        throw error;
      }
    };
    const draw = (frame, previous) => {
      if (!stopped && (video || startStream())) {
        try {
          const now = performance.now();
          if (now - lastCheck > 1000) {
            sample();
            // A held frame has no pending write: elapsed time before the next
            // source frame is normal. Only an unpresented write is a stall.
            const deadline = presented ? MEDIA_STALL_MS : 2000;
            if (pendingWriteAt !== null && now - pendingWriteAt > deadline) stopStream();
            lastCheck = now;
          }
          if (!stopped && writer && track.readyState === "live") {
            if (writer.desiredSize > 0) {
              blockedSince = null;
              releaseBlocked();
              enqueue(frame, now);
              return video;
            }
            // Backpressure can be transient. Hold one latest clone and retry
            // when the queue drains; only a sustained block leaves the stream.
            blockedSince ??= now;
            if (now - blockedSince <= MEDIA_STALL_MS) {
              releaseBlocked();
              blockedFrame = frame.clone();
              return video;
            }
          }
          if (!stopped) stopStream();
        } catch { stopStream(); }
      }
      releaseBlocked();
      if (!context) {
        const canvas = document.createElement("canvas");
        canvas.setAttribute("aria-hidden","true");
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;
        context = canvas.getContext("2d", {alpha:false,desynchronized:true});
        if (!context) throw new Error("No video output surface");
      }
      const canvas = context.canvas;
      context.drawImage(frame,0,0,canvas.width,canvas.height);
      presented++;
      releaseFirst();
      if (previous !== canvas) onReady(canvas);
      return canvas;
    };
    // A sparse video can spend longer on its first frame than the entire
    // installation timeout. Poll during active ticks, even without new frames.
    const checkStartup = (previous) => {
      if (blockedFrame && video) {
        const now = performance.now();
        const live = writer && track?.readyState === "live";
        if (live && writer.desiredSize <= 0 &&
            now - blockedSince <= (presented ? MEDIA_STALL_MS : 2000)) return;
        const frame = blockedFrame;
        blockedFrame = null;
        if (!live || writer.desiredSize <= 0) stopStream();
        try { return draw(frame, previous); } finally { frame.close(); }
      }
      if (!firstFrame || sample().frames) return;
      if (video && pendingWriteAt !== null && performance.now() - pendingWriteAt <= 2000) return;
      stopStream();
      if (firstFrame) return draw(firstFrame, previous);
    };
    return {
      draw, sample, checkStartup,
      resetClock() {
        if (!video) return;
        const now = performance.now();
        lastCheck = now;
        if (pendingWriteAt !== null) pendingWriteAt = now;
        if (blockedSince !== null) blockedSince = now;
      },
      close() { stopStream(); releaseFirst(); releaseBlocked(); },
    };
  };

  const canRecoverVideo = (media) => Boolean(
    !backup && !failed && !pendingRecovery && !videoConfig.streamUrl &&
    videoConfig.mediaMime === "video/mp4" && typeof VideoDecoder === "function" &&
    sourceBlob && media && media === document.getElementById(MEDIA_ID) &&
    window[STATE_KEY]?.installToken === installToken
  );

  const recoverVideo = async (media) => {
    if (!canRecoverVideo(media)) return false;
    const token = ++generation;
    const nativePosition = media.currentTime;
    const frames = [];
    let decoder, raf, index = 0, decodeCycle = 0;
    let durationUs = 0, playbackRate = videoConfig.playbackRate || 1;
    let pumping = false, samples = null, stream = null, readController = null;
    let surface = null;
    let anchorMs = null, timelineStartUs = 0, resumePositionUs = 0, lastNow = 0;
    let savedPreference = false;
    const current = () => generation === token && window[STATE_KEY]?.installToken === installToken;
    if (typeof AbortController === "function") readController = new AbortController();
    const pending = {abort: () => readController?.abort?.()};
    pendingRecovery = pending;
    const clearPending = () => { if (pendingRecovery === pending) pendingRecovery = null; };
    const close = () => {
      clearPending();
      surface?.close();
      if (raf) cancelAnimationFrame(raf);
      raf = null;
      if (decoder && decoder.state !== "closed") decoder.close();
      decoder = null;
      for (const item of frames.splice(0)) item.frame.close();
      readController?.abort();
      readController = null;
      stream?.close();
      stream = null;
      samples = null;
    };
    const fail = () => {
      if (!current() || failed) return;
      close();
      failed = true;
      try { sessionStorage.removeItem(recoveryKey); } catch {}
      // A remembered fallback may no longer be supported in this client.
      // Give the native pipeline a chance if it has not been started yet.
      if (!backup && !media.src && typeof syncMediaElement === "function") syncMediaElement();
    };
    const pause = () => {
      if (anchorMs !== null) {
        const elapsed = Math.max(0, lastNow - anchorMs);
        resumePositionUs = timelineStartUs + elapsed * 1000 * playbackRate;
        anchorMs = null;
      }
      if (raf) cancelAnimationFrame(raf);
      raf = null;
    };
    try {
      const source = sourceBlob;
      if (!source || source.size !== videoConfig.mediaSize) throw new Error("AVC source mismatch");
      const nextStream = await openAvcStream(source, {
        signal: readController?.signal ?? null,
        isCurrent: () => current() && !failed,
      });
      if (!current()) { nextStream.close(); clearPending(); return false; }
      stream = nextStream;
      samples = stream.samples;
      durationUs = Number(stream.duration);
      if (!Number.isFinite(durationUs) || durationUs <= 0 || !samples?.length) {
        throw new Error("Unsupported AVC timing");
      }
      const {config} = stream;
      const supported = await VideoDecoder.isConfigSupported(config);
      if (!current()) { close(); return false; }
      if (!supported?.supported) throw new Error("Unsupported AVC decoder config");
      if (fileIdle() || backup || failed || media !== document.getElementById(MEDIA_ID)) {
        close();
        return false;
      }
      // A native decoder can resume while the MP4 tables are being read.
      if (!media.error && media.src && media.currentTime !== nativePosition) {
        close();
        return false;
      }
      const seconds = parkedTime ?? nativePosition;
      const startUs = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1e6)) % durationUs : 0;
      timelineStartUs = resumePositionUs = startUs;
      const origin = samples[0].timestamp;
      // Decode from the preceding sync sample, but never present preroll
      // frames or charge them as drops. Composition order can differ from DTS.
      let target = 0, key = 0;
      if (startUs > 0) {
        for (let i = 1; i < samples.length; i++) {
          const sample = samples[i];
          if (sample.type === "key") key = i;
          if (sample.timestamp - origin <= startUs && sample.timestamp > samples[target].timestamp) {
            target = i;
            index = key;
          }
        }
      }
      const prerollUntil = samples[target].timestamp;
      decoder = new VideoDecoder({error:fail, output(frame) {
        if (!current() || failed || (decodeCycle === 0 && frame.timestamp < prerollUntil)) {
          frame.close();
          return;
        }
        if (frames.length >= 24) { frame.close(); fail(); return; }
        frames.push({frame, cycle:decodeCycle});
      }});
      decoder.configure(config);
      surface = createRecoverySurface(readyFrame);
      backup = {
        close, pause, sample:surface.sample, drops:0,
        position() {
          if (!durationUs) return 0;
          const positionUs = anchorMs === null ? resumePositionUs :
            timelineStartUs + Math.max(0, lastNow - anchorMs) * 1000 * playbackRate;
          return (((positionUs % durationUs) + durationUs) % durationUs) / 1e6;
        },
        resume:()=>{}, element:media,
      };
      clearPending();
      cancelRelease();
      parkedTime = null;
      media.pause?.();
      // Do not schedule a microtask on every display refresh. Only a new
      // compressed window and the end-of-loop flush have to wait.
      const feed = (sample, data) => {
        decoder.decode(new EncodedVideoChunk({
          type: sample.type, timestamp: sample.timestamp, data,
        }));
        index++;
      };
      const pump = () => {
        if (pumping) return;
        while (index < samples.length && frames.length + decoder.decodeQueueSize < 6) {
          const sample = samples[index];
          const bytes = stream.readSample(index);
          if (ArrayBuffer.isView(bytes)) {
            feed(sample, bytes);
            continue;
          }
          pumping = true;
          bytes.then(data => {
            pumping = false;
            if (!current() || failed || fileIdle()) return;
            feed(sample, data);
            pump();
          }).catch(fail);
          return;
        }
        if (index === samples.length) {
          pumping = true;
          decoder.flush().then(() => {
            if (!current() || failed) return;
            index = 0;
            decodeCycle += 1;
            pumping = false;
          }, fail);
        }
      };
      const attach = (output) => {
        const previous = backup.element;
        if (!output || previous === output) return;
        output.id = MEDIA_ID;
        previous.replaceWith(output);
        if (previous === media) {
          media.removeAttribute("src");
          media.load();
        }
        backup.element = output;
      };
      const absoluteTime = item => item.cycle * durationUs + item.frame.timestamp - origin;
      const tick = now => {
        raf = null;
        if (!current() || failed) return;
        if (fileIdle()) { pause(); return; }
        lastNow = now;
        try {
          if (frames.length && anchorMs === null) {
            anchorMs = now;
            timelineStartUs = resumePositionUs;
          }
          if (anchorMs !== null && frames.length) {
            const positionUs = timelineStartUs +
              Math.max(0, now - anchorMs) * 1000 * playbackRate;
            const toleranceUs = 500 * playbackRate;
            while (frames.length) {
              const head = frames[0];
              const headTime = absoluteTime(head);
              if (headTime > positionUs + toleranceUs) break;
              // When a display refresh takes longer than a frame, catch up to
              // media time instead of permanently slowing the wallpaper.
              if (frames.length > 1) {
                const next = frames[1];
                const nextTime = absoluteTime(next);
                if (nextTime > headTime && nextTime <= positionUs + toleranceUs) {
                  frames.shift().frame.close();
                  backup.drops++;
                  continue;
                }
              }
              const item = frames.shift();
              try {
                if (item.frame.displayWidth * item.frame.displayHeight > 16777216) {
                  fail();
                  return;
                }
                attach(surface.draw(item.frame, backup.element));
              } finally { item.frame.close(); }
              break;
            }
          }
          attach(surface.checkStartup(backup.element));
          if (!savedPreference) {
            if (surface.sample().frames > 0) {
              savedPreference = true;
              try { sessionStorage.setItem(recoveryKey, String(Date.now())); } catch {}
            }
          }
          // Submit the due frame before filling the decoder queue.
          pump();
          if (current() && !failed) raf = requestAnimationFrame(tick);
        } catch { fail(); }
      };
      backup.resume = () => {
        if (!raf && current() && !failed && !fileIdle()) {
          surface.resetClock();
          raf = requestAnimationFrame(tick);
        }
      };
      backup.resume();
      return true;
    } catch {
      if (current() && !failed) fail();
      else close();
      return false;
    }
  };

  const fileIdle = () => covered || document.hidden || videoConfig.wallpaperReveal <= 0;
  const scheduleRelease = (media) => {
    if (releaseTimer !== null || parkedTime !== null) return;
    releaseTimer = setTimeout(() => {
      releaseTimer = null;
      if (window[STATE_KEY]?.installToken !== installToken || !fileIdle() ||
          !mediaUrl || document.getElementById(MEDIA_ID) !== media) return;
      parkedTime = Number.isFinite(media.currentTime) ? media.currentTime : 0;
      media.pause?.();
      media.removeAttribute?.("src");
      media.load?.();
      mediaWatch.time = null;
    }, idleReleaseMs);
  };

  // Windows may retain inactive timelines before the visible one in DOM order.
  const useTimelineHost = window.navigator?.platform === "Win32";
  const mountVideo = (media) => {
    const timeline = useTimelineHost &&
      queryAll(".thread-scroll-container[data-app-action-timeline-scroll]").find(node =>
        node.clientWidth > 0 && node.clientHeight > 0 &&
        node.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false);
    const host = timeline || document.body;
    if (media.parentElement === host) return;
    if (media.isConnected && host.moveBefore) host.moveBefore(media, null);
    else host.appendChild(media);
  };

  const syncMediaElementNow = () => {
    let media = document.getElementById(MEDIA_ID);
    if (videoConfig.mediaType !== "video" || !shellElementPresent()) {
      media?.remove();
      return null;
    }
    if (videoConfig.transport === "poster") {
      // Nothing to keep around once the frame is painted.
      if (posterArtUrl || !mediaUrl) {
        media?.remove();
        return null;
      }
      if (!media || media.parentElement !== document.body) {
        media?.remove();
        media = document.createElement("video");
        media.id = MEDIA_ID;
        media.setAttribute("aria-hidden", "true");
        media.autoplay = false;
        media.controls = false;
        media.disablePictureInPicture = true;
        media.muted = true;
        media.playsInline = true;
        media.preload = "auto";
        document.body.appendChild(media);
      }
      if (!media.defaultMuted) media.defaultMuted = true;
      if (!media.muted) media.muted = true;
      if (media.src !== mediaUrl) {
        media.src = mediaUrl;
        media.load?.();
      }
      if (!media.paused) media.pause?.();
      applyPosterFromMedia(media);
      return media;
    }
    // Revival probe: every theme apply, resume, visibility change and the
    // safety timer arrive here. A missing element is rebuilt below, so the
    // remaining dead ends are an element that ended (an MSE pipeline that hit
    // endOfStream freezes on its last frame) or one whose decode stalled
    // (currentTime frozen while playback is expected, with a pending play()
    // that can never be satisfied by dead data). A source that has not yet
    // decoded its first frame (currentTime still at zero, readyState < 2, no
    // error) is loading rather than stalled, so the first buffer keeps a fair
    // window instead of being torn down mid-load. Blob-file wallpapers recover
    // by rebuilding the element; scene streams must be restarted as a whole
    // pipeline, which syncStreamState performs on the revive request.
    if (backup) {
      if (!backup.element.isConnected && document.body) document.body.appendChild(backup.element);
      if (fileIdle() && releaseTimer === null) {
        releaseTimer = setTimeout(() => {
          releaseTimer = null;
          if (!backup || !fileIdle() || window[STATE_KEY]?.installToken !== installToken) return;
          const released = Number(backup.position?.());
          backup.element.remove();
          disposeBackup();
          parkedTime = Number.isFinite(released) ? released : 0;
        }, idleReleaseMs);
      } else if (!fileIdle()) cancelRelease();
      if (fileIdle()) backup.pause();
      else backup.resume();
      return backup.element;
    }
    const shouldPlay = Boolean(mediaUrl) && !fileIdle();
    let rebuildMedia = false;
    if (media && shouldPlay) {
      const progressAt = Number(media.currentTime);
      const progressed = !Number.isFinite(progressAt) || progressAt !== mediaWatch.time;
      const firstLoad = Number.isFinite(progressAt) && progressAt === 0 &&
        Number(media.readyState) < 2 && !media.error;
      const frozen = !progressed && !firstLoad && Date.now() - mediaWatch.at > MEDIA_STALL_MS;
      if (frozen || media.ended === true) {
        if (videoConfig.streamUrl) streamReviveRequested = true;
        else if (frozen && (pendingRecovery || canRecoverVideo(media))) {
          if (!pendingRecovery) recoverVideo(media);
          return media;
        } else rebuildMedia = true;
        mediaWatch.time = null;
      } else if (progressed) {
        mediaWatch.time = progressAt;
        mediaWatch.at = Date.now();
      }
    } else if (!shouldPlay) {
      mediaWatch.time = null;
    }
    if (rebuildMedia) {
      // A decode-stopped blob element is not trusted again: replace it and
      // reload the same media from scratch.
      media?.remove();
      media = null;
    }
    if (!media || (!useTimelineHost && media.parentElement !== document.body)) {
      media?.remove();
      media = document.createElement("video");
      media.id = MEDIA_ID;
      media.setAttribute("aria-hidden", "true");
      // Only the visibility/reveal gate below may start playback. An
      // autoplay request can outlive a pause made before metadata loads.
      media.autoplay = false;
      media.controls = false;
      media.disablePictureInPicture = true;
      media.loop = true;
      media.addEventListener?.("playing", () => {
        if (document.getElementById(MEDIA_ID) === media) readyFrame(media);
      }, {once:true});
      if (!videoConfig.streamUrl) media.addEventListener?.("error", () => {
        if (media.error && mediaUrl && media.src === mediaUrl && canRecoverVideo(media)) {
          recoverVideo(media);
        }
      });
      media.muted = true;
      media.playsInline = true;
      media.preload = "auto";
      mountVideo(media);
    }
    if (!media.defaultMuted) media.defaultMuted = true;
    if (!media.muted) media.muted = true;
    const shouldLoop = !videoConfig.streamUrl;
    if (media.loop !== shouldLoop) media.loop = shouldLoop;
    if (media.playbackRate !== videoConfig.playbackRate) media.playbackRate = videoConfig.playbackRate;
    if (mediaUrl && !videoConfig.streamUrl && fileIdle()) {
      if (!media.paused) media.pause?.();
      mediaWatch.time = null;
      // Keep the blob, but don't even attach an idle file to the decoder.
      if (parkedTime !== null || !media.src) return media;
      scheduleRelease(media);
    } else {
      cancelRelease();
    }
    if (mediaUrl && !videoConfig.streamUrl && sourceBlob && !media.src) {
      try {
        const saved = Number(sessionStorage.getItem(recoveryKey));
        if (saved && Date.now() - saved < 3600000) {
          if (canRecoverVideo(media)) {
            recoverVideo(media);
            return media;
          }
          if (pendingRecovery) return media;
          try { sessionStorage.removeItem(recoveryKey); } catch {}
        }
      } catch {}
    }
    if (mediaUrl && media.src !== mediaUrl) {
      media.src = mediaUrl;
      media.load?.();
      if (parkedTime !== null) {
        // Setting currentTime before metadata sets the default playback start.
        if (parkedTime > 0) media.currentTime = parkedTime;
        parkedTime = null;
      }
      // A freshly loaded pipeline restarts the stall clock and retires any
      // pending revive request from before the reload.
      mediaWatch.time = null;
      streamReviveRequested = false;
    }
    if (!mediaUrl || fileIdle()) {
      if (!media.paused) media.pause?.();
    } else if (media.paused) {
      media.play?.()?.catch?.(() => {});
    }
    return media;
  };

  const syncMediaElement = () => {
    // Ignore late poster callbacks from a previous install.
    if (window[DISABLED_KEY] || window[STATE_KEY]?.installToken !== installToken) return null;
    if (videoConfig.wallpaperReveal <= 0) fade();
    const media = syncMediaElementNow();
    if (report && (report.state === "paused") !== fileIdle()) report = null;
    if (!glass) {
      // An interruption can race the asynchronous bitmap or the next sample.
      // Resolve the source again on resume, never retain the old element.
      if (fileIdle() && !pendingTint) interruptTint();
      else if (pendingTint && !fileIdle()) {
        const source = videoConfig.mediaType === "image" ? window[STATE_KEY].decodedArt : media;
        if (source && (source.readyState >= 2 || source.naturalWidth || source.tagName === "CANVAS")) {
          readyFrame(source);
        }
      }
    }
    // The wallpaper-only cover is active only when the media node is absent.
    if (animationEnabled && UI_MODE === "wallpaper-only") refreshMotion();
    return media;
  };

  const waitForSourceBuffer = (sourceBuffer) => {
    if (!sourceBuffer?.updating) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        sourceBuffer.removeEventListener?.("error", failed);
        resolve();
      };
      const failed = () => {
        sourceBuffer.removeEventListener?.("updateend", done);
        reject(new Error("Media stream append failed"));
      };
      sourceBuffer.addEventListener?.("updateend", done, { once: true });
      sourceBuffer.addEventListener?.("error", failed, { once: true });
    });
  };

  const stopStream = () => {
    const controller = streamController;
    streamController = null;
    if (controller) {
      controller.abort?.abort?.();
      controller.reader?.cancel?.().catch?.(() => {});
    }
    if (window[STREAM_OWNER_KEY]?.token === installToken) {
      window[STREAM_OWNER_KEY] = null;
    }
    const media = document.getElementById(MEDIA_ID);
    media?.pause?.();
    media?.removeAttribute?.("src");
    media?.load?.();
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = null;
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) state.mediaUrl = null;
    return Boolean(controller);
  };

  // Page-level ownership of the live scene-stream pipeline. It lets a newer
  // install stop a pipeline that belonged to a superseded closure (a
  // heartbeat-resurrected predecessor, see armHeartbeat) so at most one
  // fetch/append loop ever runs per page.
  const releaseOrphanStream = () => {
    const orphan = window[STREAM_OWNER_KEY];
    if (!orphan || orphan.token === installToken) return;
    orphan.abort?.abort?.();
    orphan.reader?.cancel?.().catch?.(() => {});
    window[STREAM_OWNER_KEY] = null;
  };
  const claimStreamOwner = (controller) => {
    releaseOrphanStream();
    window[STREAM_OWNER_KEY] = {
      token: installToken,
      abort: controller.abort ?? null,
      reader: null,
    };
  };
  const trackOwnedReader = (reader) => {
    const owner = window[STREAM_OWNER_KEY];
    if (owner?.token === installToken) owner.reader = reader;
  };

  const startStream = async () => {
    streamReviveRequested = false;
    if (videoConfig.mediaType !== "video" || !videoConfig.streamUrl ||
        typeof fetch !== "function" || typeof AbortController !== "function") return false;
    if (streamMode === "direct") return startDirectStream();
    if (typeof MediaSource !== "function") return false;
    const mime = `video/mp4; codecs="${videoConfig.streamCodec}"`;
    if (typeof MediaSource.isTypeSupported === "function" && !MediaSource.isTypeSupported(mime)) {
      return false;
    }
    stopStream();
    const controller = {
      abort: new AbortController(),
      reader: null,
      mediaSource: new MediaSource(),
      stats: {
        status: "connecting",
        chunks: 0,
        bytes: 0,
        startedAt: Date.now(),
        lastAppendAt: null,
        error: null,
      },
    };
    streamController = controller;
    claimStreamOwner(controller);
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = URL.createObjectURL(controller.mediaSource);
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) {
      state.mediaUrl = mediaUrl;
      state.streamStats = controller.stats;
    }
    syncMediaElement();
    try {
      if (controller.mediaSource.readyState !== "open") {
        await new Promise((resolve, reject) => {
          controller.mediaSource.addEventListener("sourceopen", resolve, { once: true });
          controller.mediaSource.addEventListener("error", reject, { once: true });
        });
      }
      if (streamController !== controller) return false;
      const sourceBuffer = controller.mediaSource.addSourceBuffer(mime);
      controller.stats.status = "streaming";
      const response = await fetch(videoConfig.streamUrl, {
        cache: "no-store",
        credentials: "omit",
        signal: controller.abort.signal,
      });
      if (!response.ok || !response.body) throw new Error(`Stream request failed: ${response.status}`);
      controller.reader = response.body.getReader();
      trackOwnedReader(controller.reader);
      for (;;) {
        const { value, done } = await controller.reader.read();
        if (done || streamController !== controller) break;
        if (!(value instanceof Uint8Array) || value.byteLength === 0) continue;
        try {
          await waitForSourceBuffer(sourceBuffer);
          sourceBuffer.appendBuffer(value);
          await waitForSourceBuffer(sourceBuffer);
        } catch (error) {
          // SourceBuffer-level rejection (init segment or media fragment):
          // remember it so the session can fall back to the direct element
          // source, which decodes the same stream natively.
          controller.stats.appendFailed = true;
          throw error;
        }
        controller.stats.chunks += 1;
        controller.stats.bytes += value.byteLength;
        controller.stats.lastAppendAt = Date.now();
        if (controller.stats.chunks === 1) streamRetry.failures = 0;
        const media = document.getElementById(MEDIA_ID);
        const buffered = sourceBuffer.buffered;
        if (media && buffered?.length && media.currentTime > 20) {
          const removeBefore = media.currentTime - 10;
          if (buffered.start(0) < removeBefore - 5) {
            sourceBuffer.remove(0, removeBefore);
            await waitForSourceBuffer(sourceBuffer);
          }
        }
      }
      if (controller.abort.signal.aborted || streamController !== controller) {
        controller.stats.status = "aborted";
        return false;
      }
      if (streamController === controller && controller.mediaSource.readyState === "open") {
        controller.mediaSource.endOfStream();
      }
      controller.stats.status = "ended";
      return true;
    } catch (error) {
      controller.stats.status = controller.abort.signal.aborted ? "aborted" : "error";
      controller.stats.error = controller.abort.signal.aborted
        ? null
        : String(error?.message || error || "Unknown local stream error").slice(0, 500);
      if (!controller.abort.signal.aborted) {
        console.error(`[dream-skin] local stream failed: ${controller.stats.error}`);
        if (controller.stats.appendFailed && streamMode !== "direct") {
          // The element decodes this stream natively even when MediaSource
          // cannot: hand the URL straight to the media element. Retries stay
          // MSE-free for the rest of the session.
          streamMode = "direct";
          streamRetry.failures = 0;
          void startStream();
        }
      }
      return false;
    } finally {
      if (streamController === controller && controller.abort.signal.aborted) {
        streamController = null;
      }
    }
  };

  // Direct fallback: hand the stream URL straight to the media element by
  // reusing the mediaUrl slot, so pause/hidden/reveal gating and the src
  // assignment mechanism keep working unchanged. Liveness is judged from the
  // element itself (see directStreamAlive); resource timing is only a
  // byte-accounting bonus because some Codex builds never emit media
  // resource-timing entries at all.
  const startDirectStream = () => {
    stopStream();
    const controller = {
      abort: null,
      reader: null,
      mediaSource: null,
      direct: true,
      directSample: { time: null, bytes: 0, credited: 0, readyState: 0 },
      stats: {
        status: "direct",
        chunks: 0,
        bytes: 0,
        startedAt: Date.now(),
        lastAppendAt: null,
        error: null,
      },
    };
    streamController = controller;
    claimStreamOwner(controller);
    mediaUrl = videoConfig.streamUrl;
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) {
      state.mediaUrl = mediaUrl;
      state.streamStats = controller.stats;
    }
    // A repeat start must actually reload the element even though the URL
    // stayed the same.
    const media = document.getElementById(MEDIA_ID);
    if (media && media.src === mediaUrl) {
      media.removeAttribute?.("src");
      media.load?.();
    }
    syncMediaElement();
    return true;
  };

  // A stream controller only counts as alive while its pipeline still makes
  // progress: "error"/"ended"/aborted leftovers, a connect that never opens
  // and a fetch or append that stopped advancing are all dead. Without this,
  // one failed fetch during a resume or hot theme apply would pin a dead
  // controller forever and no later path could restart the stream.
  const streamAlive = (controller) => {
    if (!controller || controller.abort.signal.aborted) return false;
    const stats = controller.stats;
    if (stats.status === "connecting") {
      return Date.now() - stats.startedAt <= STREAM_CONNECT_TIMEOUT_MS;
    }
    if (stats.status === "streaming") {
      return Date.now() - (stats.lastAppendAt ?? stats.startedAt) <= STREAM_APPEND_TIMEOUT_MS;
    }
    return false;
  };

  // Direct-mode liveness is judged from the media element ONLY: advancing
  // playback, decode-ready frames (readyState >= 2), a known duration or any
  // readyState movement each prove the pipeline is alive. Codex 26.1106 media
  // requests never enter resource timing, so entries may never be consulted
  // as death evidence — they only top up the byte/chunk counters for
  // verification. The paused/playing flag is deliberately NOT evidence: the
  // sync path re-issues play() on every pass, so a stream that never actually
  // starts would otherwise read as permanently alive. Without fresh evidence,
  // a source still loading its first buffer (assigned src, readyState < 2,
  // no decode error) gets the full load window before a stall is declared so
  // the revive path can rebuild it; a cleared source (mediaUrl lost to a
  // prior stop) is never alive — restart must reassign src and play.
  const directStreamAlive = (controller) => {
    if (!controller || controller.stats.appendFailed || !mediaUrl) return false;
    const stats = controller.stats;
    const sample = controller.directSample || (controller.directSample = {
      time: null, bytes: 0, credited: 0, readyState: 0,
    });
    const media = document.getElementById(MEDIA_ID);
    const time = Number(media?.currentTime);
    const readyState = Number(media?.readyState) || 0;
    const duration = Number(media?.duration);
    const advanced = Number.isFinite(time) && time !== sample.time;
    const decoding = readyState >= 2;
    const hasDuration = Number.isFinite(duration) && duration > 0;
    const readyStateChanged = readyState !== sample.readyState;
    const progressed = advanced || decoding || hasDuration || readyStateChanged;
    let observed = 0;
    try {
      const entries = typeof performance === "object" &&
        typeof performance.getEntriesByType === "function"
        ? performance.getEntriesByType("resource") || []
        : [];
      for (const entry of entries) {
        if (entry?.name !== videoConfig.streamUrl) continue;
        observed += Number(entry.transferSize) || Number(entry.encodedBodySize) ||
          Number(entry.decodedBodySize) || 0;
      }
    } catch {
      observed = 0;
    }
    const grewBytes = observed > sample.bytes;
    if (grewBytes) {
      stats.bytes = Math.max(stats.bytes, observed);
      sample.bytes = observed;
      stats.chunks += 1;
    }
    if (advanced) {
      if (time > sample.credited) {
        stats.bytes += Math.max(1, Math.round((time - sample.credited) * 1024));
        sample.credited = time;
      }
      sample.time = time;
      stats.chunks = Math.max(stats.chunks, 1);
    }
    sample.readyState = readyState;
    if (progressed || grewBytes) {
      stats.lastAppendAt = Date.now();
      if (progressed) streamRetry.failures = 0;
      return true;
    }
    // No evidence right now. While the first buffer is still loading, only a
    // fully silent load window counts as stalled; everything else uses the
    // regular evidence window before the revive path rebuilds the pipeline.
    const lastEvidence = stats.lastAppendAt ?? stats.startedAt;
    const loading = Boolean(media) && !media.error && readyState < 2;
    const quietWindow = loading ? STREAM_LOAD_TIMEOUT_MS : STREAM_APPEND_TIMEOUT_MS;
    return Date.now() - lastEvidence <= quietWindow;
  };

  const syncStreamState = () => {
    if (!videoConfig.streamUrl) return false;
    if (fileIdle()) return stopStream();
    if (streamController?.stats?.appendFailed) streamMode = "direct";
    const alive = streamMode === "direct"
      ? directStreamAlive(streamController)
      : streamAlive(streamController);
    if (!alive || streamReviveRequested) {
      const elapsed = Date.now() - streamRetry.lastAttempt;
      const delay = streamRetry.failures > 0
        ? Math.min(STREAM_RETRY_MAX_MS, 1500 * (2 ** Math.min(streamRetry.failures - 1, 4)))
        : 0;
      if (elapsed >= delay) {
        streamRetry.lastAttempt = Date.now();
        streamRetry.failures += 1;
        void startStream();
      }
    }
    return true;
  };

  const beginMedia = ({ mime, size } = {}) => {
    if (videoConfig.mediaType !== "video" || mime !== videoConfig.mediaMime ||
        !Number.isSafeInteger(size) || size !== videoConfig.mediaSize) return false;
    stopStream();
    cancelRelease();
    parkedTime = null;
    if (backup) backup.element.remove();
    disposeBackup();
    sourceBlob = null;
    mediaTransfer = { chunks: [], received: 0, expected: size, mime };
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = null;
    posterArtUrl = null;
    posterCaptureStarted = false;
    const media = syncMediaElement();
    if (media) {
      media.pause?.();
      media.removeAttribute?.("src");
      media.load?.();
    }
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) state.mediaUrl = null;
    return true;
  };

  const appendMedia = (encoded) => {
    if (!mediaTransfer || typeof encoded !== "string" || encoded.length > 1024 * 1024) return false;
    let bytes;
    try {
      if (typeof Uint8Array.fromBase64 === "function") {
        bytes = Uint8Array.fromBase64(encoded);
      } else {
        const binary = atob(encoded);
        bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      }
    } catch {
      return false;
    }
    if (mediaTransfer.received + bytes.length > mediaTransfer.expected) return false;
    mediaTransfer.chunks.push(bytes);
    mediaTransfer.received += bytes.length;
    return true;
  };

  const publishMedia = (blob) => {
    const nextUrl = URL.createObjectURL(blob);
    sourceBlob = blob;
    mediaTransfer = null;
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = nextUrl;
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) state.mediaUrl = mediaUrl;
    syncMediaElement();
    return true;
  };

  const installVideoBlob = (blob) => {
    if (!(blob instanceof Blob) || videoConfig.streamUrl ||
        window[STATE_KEY]?.installToken !== installToken ||
        !beginMedia({mime:blob.type, size:blob.size})) return false;
    return publishMedia(blob);
  };

  const commitMedia = () => {
    if (!mediaTransfer || mediaTransfer.received !== mediaTransfer.expected) return false;
    const blob = new Blob(mediaTransfer.chunks, { type: mediaTransfer.mime });
    // The Blob owns a snapshot. Release the decode buffers immediately.
    try {
      for (const chunk of mediaTransfer.chunks) chunk.buffer.transfer?.(0);
    } catch { /* Older clients can rely on normal garbage collection. */ }
    return publishMedia(blob);
  };

  // Codex 26.930 retains previous routes in the DOM. Their anchors must not
  // select the active scope or receive public theme-part markers.
  const queryAll = (selector) => {
    if (!selector) return [];
    try {
      return [...document.querySelectorAll(selector)]
        .filter((node) => !node.closest?.('[data-app-shell-active-page="false"]'));
    } catch { return []; }
  };
  const selectorHit = (key) => queryAll(selectorByKey.get(key)?.selector).length > 0;
  const stableTestidHit = (testid) => queryAll(stableTestidSelector(testid)).length > 0;

  const partNodes = new Set();
  const composerBorderRestores = new Map();
  const selectorNodes = (key) => queryAll(selectorByKey.get(key)?.selector);
  const genericNodes = (selector) => queryAll(selector)
    .filter((node) => node && typeof node.setAttribute === "function");
  const genericInputNodes = () => genericNodes(
    'textarea, [contenteditable="true"], [role="textbox"]',
  ).filter((node) => !node.closest?.('[role="dialog"], [aria-modal="true"]'));
  const resolvedMainNode = () => {
    const exact = selectorNodes("shell-main")[0];
    if (exact) return exact;
    for (const input of genericInputNodes()) {
      const main = input.closest?.('main, [role="main"]');
      if (main && typeof main.setAttribute === "function") return main;
    }
    return genericNodes('main, [role="main"]')
      .find((node) => !node.closest?.('[role="dialog"], [aria-modal="true"]')) ?? null;
  };
  const fallbackMainNodes = () => selectorNodes("shell-main").length
    ? [] : [resolvedMainNode()].filter(Boolean);
  const fallbackSidebarNodes = () => {
    if (selectorNodes("left-panel").length) return [];
    const main = resolvedMainNode();
    const mainParent = main?.parentElement;
    if (!main || !mainParent) return [];
    const candidate = genericNodes('aside, nav[aria-label]')
      .filter((node) => !main.contains?.(node))
      .filter((node) => !node.closest?.('[role="dialog"], [aria-modal="true"]'))
      .find((node) => node.parentElement === mainParent
        || node.parentElement?.parentElement === mainParent
        || node.parentElement === mainParent.parentElement);
    return candidate ? [candidate] : [];
  };
  const fallbackComposerNodes = () => selectorNodes("composer-chrome").length
    ? [] : (() => {
      const main = resolvedMainNode();
      for (const input of genericInputNodes()) {
        if (main && !main.contains?.(input)) continue;
        const layoutRoot = input.closest?.('[class*="ComposerLayoutRoot"]');
        if (layoutRoot && (!main || main.contains?.(layoutRoot))) return [layoutRoot];
        const semanticOwner = input.closest?.(
          '.composer-surface-chrome, [data-composer-surface-variant][data-composer-radius-variant], ' +
          '[class*="ComposerLayoutRoot"]',
        );
        if (semanticOwner && (!main || main.contains?.(semanticOwner))) return [semanticOwner];
        const ownerSelector =
          '[data-testid*="composer" i], [data-testid*="prompt" i], ' +
          '[class*="composer" i], [class*="prompt" i]';
        const nearest = input.closest?.(ownerSelector);
        if (!nearest || (main && !main.contains?.(nearest))) continue;
        let owner = nearest;
        for (let parent = nearest.parentElement; parent && parent !== main;
          parent = parent.parentElement) {
          if (parent.matches?.(ownerSelector)) owner = parent;
        }
        return [owner];
      }
      return [];
    })();
  const fallbackComposerToolbarNodes = (composerNodes) => {
    if (selectorNodes("composer-toolbar").length || !composerNodes.length) return [];
    return genericNodes(
      '[data-composer-footer-responsive], [class*="_ComposerLayoutFooter_"], [class*="_footer_"]',
    ).filter((node) => composerNodes.some((composer) =>
      composer !== node && composer.contains?.(node)));
  };
  const addPart = (desired, part, nodes) => {
    for (const node of nodes) {
      if (node && typeof node.setAttribute === "function" && !desired.has(node)) {
        desired.set(node, part);
      }
    }
  };
  const restoreComposerBorders = (node) => {
    const saved = composerBorderRestores.get(node);
    if (!saved) return;
    for (const [property, { value, priority }] of saved) {
      if (value) node.style.setProperty(property, value, priority);
      else node.style.removeProperty(property);
      metrics.styleWrites += 1;
    }
    composerBorderRestores.delete(node);
  };
  const refreshComposerBorders = (composerNodes) => {
    const desired = new Set(COMPOSER_BORDER_BRIDGES.length ? composerNodes : []);
    for (const node of composerBorderRestores.keys()) {
      if (!desired.has(node)) restoreComposerBorders(node);
    }
    for (const node of desired) {
      if (!node?.style || composerBorderRestores.has(node)) continue;
      const saved = new Map();
      for (const { property, variable } of COMPOSER_BORDER_BRIDGES) {
        saved.set(property, {
          value: node.style.getPropertyValue(property),
          priority: node.style.getPropertyPriority(property),
        });
        node.style.setProperty(property, `var(${variable})`, "important");
        metrics.styleWrites += 1;
      }
      composerBorderRestores.set(node, saved);
    }
  };
  const resolvedMessageNodes = () => selectorNodes("message").map((node) => {
    if (!node?.hasAttribute?.("data-local-conversation-user-anchor")) return node;
    // Current Codex user anchors span the conversation column. Prefer the
    // adaptive native bubble, while retaining the older anchor as a fallback.
    return node.querySelector?.(
      '[class*="max-w-"][class*="rounded-2xl"][class*="text-start"]',
    ) ?? node;
  });
  const refreshParts = () => {
    metrics.partPasses += 1;
    const desired = new Map();
    addPart(desired, "root", [document.documentElement]);
    addPart(desired, "sidebar", [...selectorNodes("left-panel"), ...fallbackSidebarNodes()]);
    addPart(desired, "header", selectorNodes("header-tint"));
    // Route-specific parts win when a generic shell collapses home and main
    // onto the same element.
    addPart(desired, "home", selectorNodes("home-route"));
    addPart(desired, "main", [...selectorNodes("shell-main"), ...fallbackMainNodes()]);
    addPart(desired, "project-list", selectorNodes("project-selector"));
    addPart(desired, "thread", selectorNodes("thread-surface"));
    addPart(desired, "message", resolvedMessageNodes());
    const composerNodes = [...selectorNodes("composer-chrome"), ...fallbackComposerNodes()];
    addPart(desired, "composer", composerNodes);
    addPart(desired, "composer-toolbar", [
      ...selectorNodes("composer-toolbar"), ...fallbackComposerToolbarNodes(composerNodes),
    ]);
    addPart(desired, "dialog", selectorNodes("overlay-dialog"));
    const homeHero = selectorNodes("game-source")[0] ??
      selectorNodes("home-icon")[0]?.parentElement;
    addPart(desired, "home-hero", homeHero ? [homeHero] : []);

    for (const node of partNodes) {
      if (!desired.has(node)) {
        node.removeAttribute?.(PART_ATTR);
        metrics.partWrites += 1;
      }
    }
    partNodes.clear();
    for (const [node, part] of desired) {
      if (node.getAttribute?.(PART_ATTR) !== part) {
        node.setAttribute(PART_ATTR, part);
        metrics.partWrites += 1;
      }
      partNodes.add(node);
    }
    refreshComposerBorders(composerNodes);
  };

  const predicateNodes = CSS_PREDICATES.map(() => new Set());
  const refreshPredicates = () => {
    if (!CSS_PREDICATES.length) return;
    const startedAt = now();
    metrics.predicatePasses += 1;
    CSS_PREDICATES.forEach(({ selector, attribute, branches }, index) => {
      // Find the rare landmarks first. Running an unanchored :has() query over
      // every element repeats subtree searches, even when the landmark is absent.
      const candidates = new Set();
      for (const branch of branches) {
        for (const leaf of document.querySelectorAll(branch.selector)) {
          if (branch.relation === "sibling" || branch.relation === "adjacent") {
            for (let ancestor = leaf; ancestor; ancestor = ancestor.parentElement) {
              for (let sibling = ancestor.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
                candidates.add(sibling);
              }
            }
          } else {
            for (let ancestor = leaf.parentElement; ancestor; ancestor = ancestor.parentElement) candidates.add(ancestor);
          }
        }
      }
      // Native editor contents never own these structural skin surfaces.
      // Their mutation observer normalizes unexpected attribute writes.
      const desired = new Set([...candidates].filter((node) =>
        !node.closest?.('[contenteditable="true"], .ProseMirror') && node.matches(selector)));
      const previous = predicateNodes[index];
      for (const node of previous) {
        if (!desired.has(node)) {
          node.removeAttribute(attribute);
          metrics.predicateWrites += 1;
        }
      }
      for (const node of desired) {
        if (node.getAttribute(attribute) !== "true") {
          node.setAttribute(attribute, "true");
          metrics.predicateWrites += 1;
        }
      }
      predicateNodes[index] = desired;
    });
    metrics.predicateMs += now() - startedAt;
  };
  const removePredicates = () => {
    CSS_PREDICATES.forEach(({ attribute }, index) => {
      // Sets retain detached owners so cleanup also restores removed routes.
      const nodes = new Set([...predicateNodes[index], ...document.querySelectorAll(`[${attribute}]`)]);
      for (const node of nodes) node.removeAttribute(attribute);
      predicateNodes[index].clear();
    });
  };

  const removeParts = () => {
    for (const node of [...composerBorderRestores.keys()]) restoreComposerBorders(node);
    for (const node of partNodes) node.removeAttribute?.(PART_ATTR);
    partNodes.clear();
    for (const node of document.querySelectorAll(`[${PART_ATTR}]`)) node.removeAttribute?.(PART_ATTR);
  };

  const scopeMatches = (scope, baseState, overlay) => {
    const active = new Set([baseState]);
    if (baseState !== "settings") active.add("all");
    if (overlay) active.add("overlay");
    const tokens = String(scope || "all").toLowerCase().match(/[a-z]+/g) || ["all"];
    return tokens.some((token) => token !== "config" && active.has(token));
  };

  const detectScope = () => {
    const overlay = selectorHit("overlay-menu") || selectorHit("overlay-dialog") ||
      selectorHit("overlay-popper");
    let baseState = "thread";
    if (selectorHit("settings-panel") || selectorHit("appearance-radio") ||
      stableTestidHit("theme-preview")) baseState = "settings";
    else if (selectorHit("home-icon") || selectorHit("home-route")) baseState = "home";
    else if (!selectorHit("shell-main") && !queryAll('main, [role="main"]').length) baseState = "settings";
    const missingL1 = SELECTOR_CONTRACT.selectors
      .filter((entry) => entry.tier === "L1" && entry.required &&
        scopeMatches(entry.scope, baseState, overlay) && !selectorHit(entry.key))
      .map((entry) => entry.key);
    return {
      state: overlay ? "overlay" : baseState,
      baseState,
      overlay,
      // Settings replaces (or partially replaces) the app shell on macOS and
      // can retain a shell on Windows.  It is therefore always an L0 scope;
      // never treat the absence of the home/thread L1 anchors as a failure.
      level: baseState === "settings" || missingL1.length ? "L0" : "L1",
      missingL1,
    };
  };

  const refreshScope = () => {
    metrics.routePasses += 1;
    const scope = detectScope();
    const state = window[STATE_KEY];
    if (state?.installToken === installToken) state.scope = scope;
    return scope;
  };

  let reducedMotionQuery = null;
  let pageSuspended = false;
  const connection = animationEnabled ? window.navigator?.connection : null;
  if (animationEnabled) {
    try { reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)"); } catch {}
  }
  const refreshMotion = () => {
    if (window[DISABLED_KEY]) return;
    const root = document.documentElement;
    if (!root) return;
    setAttribute(root, "data-dream-animation", animationEnabled ? ANIMATION.preset : "off");
    let motion = "off";
    if (animationEnabled) {
      const limitedDevice = (window.navigator?.hardwareConcurrency > 0 &&
        window.navigator.hardwareConcurrency <= 4) ||
        (window.navigator?.deviceMemory > 0 && window.navigator.deviceMemory <= 4);
      const coveredByWallpaper = UI_MODE === "wallpaper-only" &&
        videoConfig.wallpaperReveal <= 0 &&
        !document.getElementById(MEDIA_ID);
      motion = pageSuspended || covered ? "suspended"
        : document.hidden || document.visibilityState === "hidden" ? "hidden"
        : reducedMotionQuery?.matches ? "reduced"
        : ANIMATION.power === "low" || limitedDevice || connection?.saveData ? "low-power"
        : coveredByWallpaper ? "covered"
        : "running";
    }
    setAttribute(root, "data-dream-motion", motion);
  };
  const suspendMotion = () => { pageSuspended = true; refreshMotion(); };
  const resumeMotion = () => { pageSuspended = false; refreshMotion(); };

  const ensure = ({ root: rootPass = true, scope: scopePass = false, parts: partPass = false } = {}) => {
    if (window[DISABLED_KEY]) return;
    const root = document.documentElement;
    if (!root) return;
    metrics.ensureCalls += 1;
    if (rootPass) applyRootState(root);
    refreshMotion();
    if (partPass) {
      refreshParts();
      if (useTimelineHost && videoConfig.mediaType === "video" &&
          videoConfig.transport === "video" && !backup) {
        const media = document.getElementById(MEDIA_ID);
        if (media) mountVideo(media);
        else syncMediaElement();
      }
      refreshPredicates();
    }
    if (scopePass) refreshScope();
  };

  let lastFrames = 0, lastTime = 0, lastAdvance = 0, lastDrops = 0, dropRuns = 0;
  let lastMediaTime = null, lastMediaError = null, sampledGeneration = -1;
  let report = null;
  const playbackStatus = () => {
    if (!report || Date.now() - report.updatedAt >= 950) updateHealth();
    return report;
  };
  const updateHealth = () => {
    if (window[STATE_KEY]?.installToken !== installToken) return;
    const player = document.getElementById(MEDIA_ID);
    if (posterArtUrl) {
      report = {fps:0,state:"poster",width:0,height:0,updatedAt:Date.now()};
      return;
    }
    if (!player || !mediaUrl) { report = null; lastMediaTime = null; lastMediaError = null; return; }
    // A fresh decoder has independent frame counters.
    if (sampledGeneration !== generation) {
      sampledGeneration = generation;
      lastFrames = lastTime = lastDrops = dropRuns = 0;
      lastMediaTime = lastMediaError = null;
    }
    const q = backup ? null : player.getVideoPlaybackQuality?.();
    const recovered = backup?.sample();
    const drops = recovered ? backup.drops + recovered.drops : (q?.droppedVideoFrames ?? 0);
    const frames = recovered ? recovered.frames : Math.max(0, (q?.totalVideoFrames ?? 0) - drops);
    const elapsed = performance.now();
    const fps = lastTime && elapsed > lastTime ? Math.max(0, Math.round((frames-lastFrames)*1000/(elapsed-lastTime))) : 0;
    const mediaTime = backup ? null : Number(player.currentTime);
    const finiteTime = Number.isFinite(mediaTime);
    const mediaError = backup ? null : (player.error ? (player.error.code ?? player.error) : null);
    const timelineChanged = finiteTime && mediaTime !== lastMediaTime;
    const errorChanged = Boolean(mediaError) && mediaError !== lastMediaError;
    // A long-held frame can keep the timeline advancing without producing a
    // new decoded frame. Treat that as healthy playback; only a stopped
    // timeline or an explicit media error can justify taking over.
    if (!lastTime || frames !== lastFrames || fileIdle() || timelineChanged || errorChanged) {
      lastAdvance = elapsed;
    }
    lastMediaTime = finiteTime ? mediaTime : null;
    lastMediaError = mediaError;
    const firstLoad = !backup && finiteTime && mediaTime === 0 &&
      Number(player.readyState) < 2 && !mediaError;
    if (firstLoad) lastAdvance = elapsed;
    const stalled = lastTime && elapsed - lastAdvance > MEDIA_STALL_MS;
    if (!backup && !videoConfig.streamUrl && !fileIdle() &&
        (mediaError || (q && stalled)) && canRecoverVideo(player)) {
      recoverVideo(player);
    }
    dropRuns = !fileIdle() && drops-lastDrops > 3 && drops-lastDrops > (frames-lastFrames)*0.25 ? dropRuns+1 : 0;
    report = {fps:fileIdle()?0:fps, frames, drops, bytes:videoConfig.mediaSize, degraded:dropRuns>=3,
      state:failed || (!backup && mediaError) ? "failed" : fileIdle() ? "paused" : backup && !frames ? "recovering" :
        fps > 0 || (timelineChanged && !player.paused && mediaTime > 0) || (backup && frames) ? "playing" : "loading",
      width:player.videoWidth || player.width || 0, height:player.videoHeight || player.height || 0,
      decoder:backup ? "webcodecs" : "native",updatedAt:Date.now()};
    lastFrames = frames;
    lastDrops = drops;
    lastTime = elapsed;
  };
  const powerChanged = event => {
    if (typeof event.detail?.covered !== "boolean" || typeof event.detail?.battery !== "boolean") return;
    if (covered === event.detail.covered && battery === event.detail.battery) return;
    covered = event.detail.covered;
    battery = event.detail.battery;
    lastAdvance = performance.now();
    ensure({root:true});
  };
  window.addEventListener?.("dream-skin-power",powerChanged);
  if (THEME.wallpaperFraming?.mode === "cover") window.addEventListener?.("resize",resizeTint);

  const cleanup = () => {
    const state = window[STATE_KEY];
    if (state?.installToken !== installToken) return false;
    window[DISABLED_KEY] = true;
    disposeBackup();
    sourceBlob = null;
    mediaTransfer = null;
    removeOutgoing();
    sampleGeneration++;
    clearTimeout(sampleTimer);
    clearTimeout(resizeTimer);
    window.removeEventListener?.("resize",resizeTint);

    window.removeEventListener?.("dream-skin-power",powerChanged);
    const root = document.documentElement;
    for (const name of ROOT_ATTRS) root?.removeAttribute(name);
    for (const attribute of [...(root?.attributes || [])]) {
      if (attribute.name.startsWith("data-dream-")) root.removeAttribute(attribute.name);
    }
    for (const name of THEME_VARIABLES) root?.style.removeProperty(name);
    for (const property of [...(root?.style || [])]) {
      if (property.startsWith("--dream-") || property.startsWith("--ds-")) {
        root.style.removeProperty(property);
      }
    }
    removeParts();
    removePredicates();
    state?.rootObserver?.disconnect();
    state?.partObserver?.disconnect();
    if (bodyReadyHandler && typeof document.removeEventListener === "function") {
      document.removeEventListener("DOMContentLoaded", bodyReadyHandler);
    }
    if (state?.timer) clearInterval(state.timer);
    if (state?.scheduler?.timeout) clearTimeout(state.scheduler.timeout);
    if (analysisTimer) clearTimeout(analysisTimer);
    cancelRelease();
    if (posterTimer) clearTimeout(posterTimer);
    posterTimer = null;
    if (state?.mediaHandler && state?.mediaQuery) {
      try { state.mediaQuery.removeEventListener("change", state.mediaHandler); } catch {}
    }
    if (animationEnabled) {
      document.removeEventListener?.("visibilitychange", refreshMotion);
      window.removeEventListener?.("pagehide", suspendMotion);
      window.removeEventListener?.("pageshow", resumeMotion);
      reducedMotionQuery?.removeEventListener?.("change", refreshMotion);
      connection?.removeEventListener?.("change", refreshMotion);
    }
    if (state?.navigationHandler && state?.navigation) {
      try { state.navigation.removeEventListener("navigate", state.navigationHandler); } catch {}
    }
    if (styleSheet) {
      try {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets]
          .filter((candidate) => candidate !== styleSheet);
      } catch {}
      styleRegistry.delete(styleSheet);
    }
    styleNode?.remove();
    if (document.getElementById(STYLE_ID) === styleNode) document.getElementById(STYLE_ID)?.remove();
    if (styleRegistry.size === 0) delete window[STYLE_REGISTRY_KEY];
    if (state?.artUrl) URL.revokeObjectURL(state.artUrl);
    if (darkUrl) URL.revokeObjectURL(darkUrl);
    if (state?.visibilityHandler) {
      document.removeEventListener?.("visibilitychange", state.visibilityHandler);
    }
    stopStream();
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    mediaUrl = null;
    document.getElementById(MEDIA_ID)?.remove();
    delete window[STATE_KEY];
    if (window[HEARTBEAT_KEY]?.state === state) window[HEARTBEAT_KEY].state = null;
    return true;
  };

  const scheduler = { timeout: null, root: false, scope: false, parts: false };
  const flushScheduledEnsure = () => {
    if (scheduler.timeout) clearTimeout(scheduler.timeout);
    scheduler.timeout = null;
    const pending = { root: scheduler.root, scope: scheduler.scope, parts: scheduler.parts };
    scheduler.root = false;
    scheduler.scope = false;
    scheduler.parts = false;
    ensure(pending);
  };
  const scheduleEnsure = ({ root = false, scope = false, parts = false } = {}, delay = 64) => {
    scheduler.root ||= root;
    scheduler.scope ||= scope;
    scheduler.parts ||= parts;
    if (scheduler.timeout) return;
    scheduler.timeout = setTimeout(flushScheduledEnsure, delay);
  };
  if (typeof MutationObserver === "function") {
    rootObserver = new MutationObserver(() => scheduleEnsure({ root: true }));
    // SPA route changes are observable as DOM mutations even when Chromium's
    // Navigation API emits no event. Keep verification scope and public parts
    // derived from the same post-mutation tree.
    const predicateClass = /ClippedBody-|^footer-|main-surface|MainContentSurface|home-banners|_homeUtilityBar_|_ComposerHomeUtilityBar_|horizontal-scroll-fade-mask|group\/project-selector/;
    partObserver = new MutationObserver((records) => {
      const changed = records.some((record) => {
        if (record.type === "childList" && record.target === document.body) {
          const changed = [...record.addedNodes, ...record.removedNodes];
          if (changed.length && changed.every(node => transitionLayers.has(node))) return false;
        }
        if (record.type !== "attributes") return true;
        const current = record.target.getAttribute(record.attributeName);
        if (record.oldValue === current) return false;
        if (record.attributeName !== "class") return true;
        const structuralClasses = (value) => String(value || "").split(/\s+/)
          .filter((token) => predicateClass.test(token)).sort().join(" ");
        return structuralClasses(record.oldValue) !== structuralClasses(current);
      });
      if (changed) scheduleEnsure({ scope: true, parts: true }, 80);
    });
  }

  let mediaQuery = null;
  let mediaHandler = null;
  try {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaHandler = () => scheduleEnsure({ root: true });
  } catch {}

  const navigationApi = window.navigation && typeof window.navigation.addEventListener === "function"
    ? window.navigation : null;
  const navigationHandler = navigationApi ? () => {
    metrics.navigationEvents += 1;
    scheduleEnsure({ scope: true, parts: true }, 180);
  } : null;

  window[STATE_KEY] = {
    ensure,
    cleanup,
    recoveredFrame: () => backup ? (failed ? 0 : backup.sample().frames) : null,
    playbackStatus,
    rootObserver,
    partObserver,
    timer: null,
    scheduler,
    mediaQuery,
    mediaHandler,
    navigation: navigationApi,
    navigationHandler,
    artUrl,
    stillArtUrls,
    posterArtUrl,
    installToken,
    styleMode,
    styleNode,
    styleSheet,
    styleRevision: STYLE_REVISION,
    matchesStyle: (candidate) => candidate === cssText,
    analysis: artAnalysis,
    artMetadata: ART_METADATA,
    scope: null,
    selectorsSchema: SELECTOR_CONTRACT.schema,
    metrics,
    version: VERSION,
    themeId: THEME.id || "custom",
    ui: UI_MODE,
    revision: PAYLOAD_REVISION,
    config: {
      performanceMode,
      mediaType: videoConfig.mediaType,
      transport: videoConfig.transport,
      posterTime: videoConfig.posterTime,
      mediaMime: videoConfig.mediaMime,
      mediaSize: videoConfig.mediaSize,
      playbackRate: videoConfig.playbackRate,
      streamUrl: videoConfig.streamUrl,
      wallpaperReveal: videoConfig.wallpaperReveal,
    },
    mediaUrl: null,
    streamStats: null,
    beginMedia,
    appendMedia,
    commitMedia,
    installVideoBlob,
    setWallpaperReveal,
    stopStream,
    detectShellAppearance,
  };
  // Hand off immediately. Otherwise a quick second install leaves the
  // previous state (including its decoded art) reachable for up to 10s.
  window[HEARTBEAT_KEY].state = window[STATE_KEY];
  const firstEnsureStartedAt = now();
  ensure({ root: true, parts: true });
  if (animationEnabled) {
    document.addEventListener?.("visibilitychange", refreshMotion);
    window.addEventListener?.("pagehide", suspendMotion);
    window.addEventListener?.("pageshow", resumeMotion);
    reducedMotionQuery?.addEventListener?.("change", refreshMotion);
    connection?.addEventListener?.("change", refreshMotion);
  }
  const initialScope = refreshScope();
  metrics.firstEnsureMs = Number((now() - firstEnsureStartedAt).toFixed(3));

  const observeAttributes = (node) => {
    if (!rootObserver || !node) return;
    rootObserver.observe(node, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-appearance", "data-color-mode"],
    });
  };
  const observePartTree = (node) => {
    if (!partObserver || !node) return;
    partObserver.observe(node, {
      childList: true, subtree: true,
      attributes: true, attributeOldValue: true,
      attributeFilter: [
        "class", "role", "data-testid", "data-app-shell-main-surface",
        "data-app-shell-active-page", "data-codex-composer-root", "type",
        "data-mention-list-scroll-area", "data-thread-scroll-footer",
      ],
    });
  };
  observeAttributes(document.documentElement);
  const observeBody = () => {
    observeAttributes(document.body);
    observePartTree(document.body);
  };
  if (document.body) observeBody();
  else if (typeof document.addEventListener === "function") {
    bodyReadyHandler = () => {
      if (!window[DISABLED_KEY]) {
        observeBody();
        scheduleEnsure({ scope: true, parts: true }, 0);
      }
    };
    document.addEventListener("DOMContentLoaded", bodyReadyHandler, { once: true });
  }
  const timer = setInterval(() => {
    metrics.safetyPasses += 1;
    ensure({ root: true });
  }, 30000);
  window[STATE_KEY].timer = timer;
  const visibilityHandler = () => {
    syncMediaElement();
    syncStreamState();
  };
  if (typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", visibilityHandler);
    window[STATE_KEY].visibilityHandler = visibilityHandler;
  }
  if (mediaHandler && mediaQuery && typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", mediaHandler);
  }
  if (navigationHandler && navigationApi) {
    navigationApi.addEventListener("navigate", navigationHandler);
  }
  if (artAnalysis && artUrl && videoConfig.mediaType === "image" && typeof window.Image === "function") {
    const decoded = new window.Image();
    decoded.onload = () => { if (loadedArt === artUrl) readyFrame(decoded); };
    window[STATE_KEY].decodedArt = decoded;
    decoded.src = artUrl;
  }
  const analysisPromise = !artUrl || artAnalysis ? Promise.resolve(null) : analyzeArt();
  window[STATE_KEY].analysisTimer = analysisTimer;
  analysisPromise.then((analysis) => {
    const state = window[STATE_KEY];
    if (!analysis || state?.installToken !== installToken || window[DISABLED_KEY]) return;
    artAnalysis = analysis;
    state.analysis = analysis;
    if (typeof THEME.artKey === "string") {
      analysisCache.set(THEME.artKey, analysis);
      while (analysisCache.size > 8) analysisCache.delete(analysisCache.keys().next().value);
    }
    ensure({ root: true });
  }).catch(() => {});
  return {
    installed: true,
    version: VERSION,
    themeId: THEME.id || "custom",
    ui: UI_MODE,
    revision: PAYLOAD_REVISION,
    shell: resolvedShell(),
    scope: initialScope,
    styleMode,
    analysis: artAnalysis,
  };
  });
})()(__DREAM_SKIN_CSS_JSON__, __DREAM_SKIN_ART_JSON__, __DREAM_SKIN_THEME_JSON__)
