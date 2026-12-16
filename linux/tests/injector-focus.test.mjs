import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bringToFrontIfRequested, bringToFrontRequested } from "../scripts/injector.mjs";

// Focus stealing is opt-in on Linux: the fork's macOS/Windows injectors never
// call Page.bringToFront, so the Linux injector may only raise the page target
// when CODEX_DREAM_SKIN_BRING_TO_FRONT=1 is set explicitly.
const here = path.dirname(fileURLToPath(import.meta.url));
const injectorPath = path.resolve(here, "../scripts/injector.mjs");
const source = await fs.readFile(injectorPath, "utf8");

assert.equal(bringToFrontRequested({}), false);
assert.equal(bringToFrontRequested({ CODEX_DREAM_SKIN_BRING_TO_FRONT: undefined }), false);
assert.equal(bringToFrontRequested({ CODEX_DREAM_SKIN_BRING_TO_FRONT: "" }), false);
assert.equal(bringToFrontRequested({ CODEX_DREAM_SKIN_BRING_TO_FRONT: "0" }), false);
assert.equal(bringToFrontRequested({ CODEX_DREAM_SKIN_BRING_TO_FRONT: "true" }), false);
assert.equal(bringToFrontRequested({ CODEX_DREAM_SKIN_BRING_TO_FRONT: "on" }), false);
assert.equal(bringToFrontRequested({ CODEX_DREAM_SKIN_BRING_TO_FRONT: "1" }), true);

function makeSession(failOn = null) {
  const sends = [];
  return {
    sends,
    async send(method) {
      sends.push(method);
      if (method === failOn) throw new Error("cdp unavailable");
      return {};
    },
  };
}

{
  const quiet = makeSession();
  assert.equal(await bringToFrontIfRequested(quiet, {}), false);
  assert.deepEqual(quiet.sends, [], "default runs must never send Page.bringToFront");

  const optIn = makeSession();
  assert.equal(await bringToFrontIfRequested(optIn, { CODEX_DREAM_SKIN_BRING_TO_FRONT: "1" }), true);
  assert.deepEqual(optIn.sends, ["Page.bringToFront"], "opt-in runs raise the page target exactly once");

  const broken = makeSession("Page.bringToFront");
  assert.equal(await bringToFrontIfRequested(broken, { CODEX_DREAM_SKIN_BRING_TO_FRONT: "1" }), true,
    "a failing bringToFront must never break the apply flow");
  assert.deepEqual(broken.sends, ["Page.bringToFront"]);
}

// bringToFrontIfRequested is internal, so exercise it through the exported
// predicate plus a source-level contract on the call sites.
assert.match(
  source,
  /async function bringToFrontIfRequested\(session, env = process\.env\) \{\s*\n\s*if \(!bringToFrontRequested\(env\)\) return false;\s*\n\s*try \{ await session\.send\("Page\.bringToFront"\); \} catch \{\}\s*\n\s*return true;\s*\n\}/,
);
const sendCount = (source.match(/session\.send\("Page\.bringToFront"\)/g) || []).length;
assert.equal(sendCount, 1, "Page.bringToFront must exist only inside the opt-in helper");
const helperCount = (source.match(/await bringToFrontIfRequested\(/g) || []).length;
assert.equal(helperCount, 2, "both verification paths must route through the opt-in helper");
assert.doesNotMatch(source, /try \{ await session\.send\("Page\.bringToFront"\); \} catch \{\}[\s\S]{0,200}waitForVerifiedSession/,
  "no unconditional bringToFront may remain directly before verification");
assert.match(source, /CODEX_DREAM_SKIN_BRING_TO_FRONT=1/);

console.log("PASS: injector only raises the Codex window when CODEX_DREAM_SKIN_BRING_TO_FRONT=1.");
