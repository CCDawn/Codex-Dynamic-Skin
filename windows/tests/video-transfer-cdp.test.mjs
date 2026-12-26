import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { transferVideoToSession } from "../scripts/injector.mjs";

const temporary = await fs.mkdtemp(
  path.join(await fs.realpath(os.tmpdir()), "dream-skin-transfer-cdp-"),
);
const mediaPath = path.join(temporary, "wallpaper.mp4");
const mediaBytes = Buffer.alloc(1_150_000);
for (let index = 0; index < mediaBytes.length; index += 1) {
  mediaBytes[index] = (index * 29 + 11) & 0xff;
}
await fs.writeFile(mediaPath, mediaBytes);
after(async () => {
  await fs.rm(temporary, { recursive: true, force: true });
});

const loadedPayload = {
  mediaPath,
  mediaMime: "video/mp4",
  mediaSize: mediaBytes.length,
};
const booleanResult = (value) => ({ result: { type: "boolean", value } });

test("passes large base64 chunks by value through one trusted callFunctionOn context", async () => {
  const commands = [];
  const evaluations = [];
  const appendValues = [];
  const appendDeclarations = [];
  const session = {
    async send(method, params = {}) {
      commands.push({ method, params });
      if (method === "Runtime.evaluate") {
        assert.equal(params.expression, "window.__CODEX_DREAM_SKIN_STATE__");
        assert.equal(params.awaitPromise, true);
        assert.equal(params.returnByValue, false);
        assert.equal(params.userGesture, false);
        return { result: { type: "object", objectId: "main-world-window" } };
      }
      if (method === "Runtime.callFunctionOn") {
        assert.equal(params.objectId, "main-world-window");
        assert.equal(params.awaitPromise, true);
        assert.equal(params.returnByValue, true);
        assert.equal(params.userGesture, false);
        assert.equal(params.executionContextId, undefined);
        if (params.functionDeclaration.includes(".beginMedia(")) {
          assert.deepEqual(params.arguments, [
            { value: loadedPayload.mediaMime },
            { value: loadedPayload.mediaSize },
          ]);
          return booleanResult(true);
        }
        if (params.functionDeclaration.includes(".appendMedia(")) {
          assert.equal(params.arguments.length, 1);
          assert.deepEqual(Object.keys(params.arguments[0]), ["value"]);
          assert.equal(typeof params.arguments[0].value, "string");
          appendValues.push(params.arguments[0].value);
          appendDeclarations.push(params.functionDeclaration);
          return booleanResult(true);
        }
        if (params.functionDeclaration.includes(".commitMedia(")) {
          assert.deepEqual(params.arguments, []);
          return booleanResult(true);
        }
        throw new Error(`Unexpected function declaration: ${params.functionDeclaration}`);
      }
      if (method === "Runtime.releaseObject") {
        assert.deepEqual(params, { objectId: "main-world-window" });
        return {};
      }
      throw new Error(`Unexpected CDP method: ${method}`);
    },
    async evaluate(expression) {
      evaluations.push(expression);
      throw new Error("The callFunctionOn path must not embed chunks in evaluate");
    },
  };

  const transferred = await transferVideoToSession(session, loadedPayload);
  assert.equal(transferred.bytes, mediaBytes.length);
  assert.ok(transferred.chunks >= 3, "The fixture must exercise multiple large chunks.");
  assert.equal(evaluations.length, 0);
  assert.equal(appendValues.length, transferred.chunks);
  assert.deepEqual(
    Buffer.concat(appendValues.map((value) => Buffer.from(value, "base64"))),
    mediaBytes,
    "By-value string arguments must carry the original file bytes without loss.",
  );
  assert.equal(new Set(appendDeclarations).size, 1,
    "Every chunk must reuse the same small function declaration.");
  assert.ok(Buffer.byteLength(appendDeclarations[0]) < 256,
    "Chunk payloads must stay out of compiled JavaScript source.");
  for (const value of appendValues) {
    assert.match(value, /^[A-Za-z0-9+/]+=*$/);
    assert.equal(appendDeclarations[0].includes(value), false);
  }
  assert.ok(Math.max(...appendValues.map((value) => value.length)) > 650_000);
  assert.equal(commands.filter(({ method }) => method === "Runtime.evaluate").length, 1);
  assert.deepEqual(commands.filter(({ method }) => method === "Runtime.releaseObject").map(c => c.params), [{ objectId: "main-world-window" }]);
});

test("rejects non-boolean begin and chunk results without continuing", async () => {
  for (const stage of ["begin", "append"]) {
    const appends = [];
    let commits = 0;
    let evaluations = 0;
    const session = {
      async send(method, params = {}) {
        if (method === "Runtime.evaluate") {
          return { result: { type: "object", objectId: "window-1" } };
        }
        if (method === "Runtime.callFunctionOn") {
          if (params.functionDeclaration.includes(".beginMedia(")) {
            return { result: { type: "number", value: stage === "begin" ? 1 : 1 } };
          }
          if (params.functionDeclaration.includes(".appendMedia(")) {
            appends.push(params.arguments[0].value);
            return { result: { type: "number", value: 1 } };
          }
          if (params.functionDeclaration.includes(".commitMedia(")) {
            commits += 1;
            return booleanResult(true);
          }
        }
        if (method === "Runtime.releaseObject") return {};
        throw new Error(`Unexpected CDP method: ${method}`);
      },
      async evaluate() {
        evaluations += 1;
        return true;
      },
    };
    if (stage === "begin") {
      await assert.rejects(transferVideoToSession(session, loadedPayload),
        /Renderer rejected the video transfer$/);
      assert.equal(appends.length, 0);
    } else {
      const sessionWithBooleanBegin = {
        send: (method, params) => {
          if (method === "Runtime.callFunctionOn" && params.functionDeclaration.includes(".beginMedia(")) {
            return Promise.resolve(booleanResult(true));
          }
          return session.send(method, params);
        },
        evaluate: session.evaluate,
      };
      await assert.rejects(transferVideoToSession(sessionWithBooleanBegin, loadedPayload),
        /Renderer rejected a video transfer chunk$/);
      assert.equal(appends.length, 1);
    }
    assert.equal(commits, 0);
    assert.equal(evaluations, 0);
  }
});

test("preserves renderer exception errors and never retries or falls back", async () => {
  for (const stage of ["begin", "append"]) {
    let appends = 0;
    let commits = 0;
    let evaluations = 0;
    let releases = 0;
    const session = {
      async send(method, params = {}) {
        if (method === "Runtime.evaluate") {
          return { result: { type: "object", objectId: "window-1" } };
        }
        if (method === "Runtime.callFunctionOn") {
          if (params.functionDeclaration.includes(".beginMedia(")) {
            return stage === "begin"
              ? { exceptionDetails: { exception: { description: "Error: begin exploded" }, text: "Uncaught" } }
              : booleanResult(true);
          }
          if (params.functionDeclaration.includes(".appendMedia(")) {
            appends += 1;
            return { exceptionDetails: { text: "Uncaught append failure" } };
          }
          if (params.functionDeclaration.includes(".commitMedia(")) {
            commits += 1;
            return booleanResult(true);
          }
        }
        if (method === "Runtime.releaseObject") {
          releases += 1;
          return {};
        }
        throw new Error(`Unexpected CDP method: ${method}`);
      },
      async evaluate() {
        evaluations += 1;
        return true;
      },
    };
    const expected = stage === "begin"
      ? /Renderer evaluation failed: Error: begin exploded$/
      : /Renderer evaluation failed: Uncaught append failure$/;
    await assert.rejects(transferVideoToSession(session, loadedPayload), expected);
    assert.equal(appends, stage === "begin" ? 0 : 1);
    assert.equal(commits, 0);
    assert.equal(evaluations, 0, "Renderer failures cannot select another transport.");
    assert.equal(releases, 1);
  }
});

test("propagates timeouts without retrying an ambiguous write", async () => {
  for (const stage of ["begin", "append"]) {
    const timeout = new Error("CDP command timed out: Runtime.callFunctionOn");
    let appends = 0;
    let evaluations = 0;
    let releases = 0;
    const session = {
      async send(method, params = {}) {
        if (method === "Runtime.evaluate") {
          return { result: { type: "object", objectId: "window-1" } };
        }
        if (method === "Runtime.callFunctionOn") {
          if (params.functionDeclaration.includes(".beginMedia(")) {
            if (stage === "begin") throw timeout;
            return booleanResult(true);
          }
          if (params.functionDeclaration.includes(".appendMedia(")) {
            appends += 1;
            throw timeout;
          }
        }
        if (method === "Runtime.releaseObject") {
          releases += 1;
          return {};
        }
        throw new Error(`Unexpected CDP method: ${method}`);
      },
      async evaluate() {
        evaluations += 1;
        return true;
      },
    };
    await assert.rejects(transferVideoToSession(session, loadedPayload),
      (error) => error === timeout);
    assert.equal(appends, stage === "begin" ? 0 : 1);
    assert.equal(evaluations, 0);
    assert.equal(releases, 1);
  }
});

test("keeps the existing evaluate path for sessions without send", async () => {
  const evaluations = [];
  const session = {
    async evaluate(expression) {
      evaluations.push(expression);
      return true;
    },
  };
  const transferred = await transferVideoToSession(session, loadedPayload);
  assert.equal(transferred.bytes, mediaBytes.length);
  assert.equal(evaluations.length, transferred.chunks + 2);
  assert.match(evaluations[0], /\.beginMedia\(/);
  assert.match(evaluations.at(-1), /\.commitMedia\(\) === true$/);
  const chunks = evaluations.slice(1, -1).map((expression) => {
    const match = expression.match(/\.appendMedia\(("(?:[^"\\]|\\.)*")\) === true$/);
    assert.ok(match, "Legacy append expressions must retain the original contract.");
    return Buffer.from(JSON.parse(match[1]), "base64");
  });
  assert.deepEqual(Buffer.concat(chunks), mediaBytes);
  assert.ok(evaluations.every((expression) => Buffer.byteLength(expression) < 1024 * 1024));
});

test("selects evaluate fallback before beginMedia when callFunctionOn is unsupported", async () => {
  const commands = [];
  const evaluations = [];
  const session = {
    async send(method, params = {}) {
      commands.push({ method, params });
      if (method === "Runtime.evaluate") {
        return { result: { type: "object", objectId: "window-1" } };
      }
      if (method === "Runtime.callFunctionOn") {
        const error = new Error("'Runtime.callFunctionOn' wasn't found (-32601)");
        error.cdpCode = -32601;
        throw error;
      }
      if (method === "Runtime.releaseObject") return {};
      throw new Error(`Unexpected CDP method: ${method}`);
    },
    async evaluate(expression) {
      evaluations.push(expression);
      return true;
    },
  };

  const transferred = await transferVideoToSession(session, loadedPayload);
  assert.equal(evaluations.length, transferred.chunks + 2);
  assert.equal(evaluations.filter((expression) => expression.includes(".beginMedia(")).length, 1);
  assert.equal(commands.filter(({ method }) => method === "Runtime.callFunctionOn").length, 1,
    "Only the pre-begin capability attempt may use callFunctionOn in fallback mode.");
  assert.equal(commands.filter(({ method }) => method === "Runtime.releaseObject").length, 1);
  assert.match(evaluations[0], /\.beginMedia\(/);
});

test("does not switch transports after a transfer has started", async () => {
  let appends = 0;
  let commits = 0;
  let evaluations = 0;
  let releases = 0;
  const session = {
    async send(method, params = {}) {
      if (method === "Runtime.evaluate") {
        return { result: { type: "object", objectId: "window-1" } };
      }
      if (method === "Runtime.callFunctionOn") {
        if (params.functionDeclaration.includes(".beginMedia(")) return booleanResult(true);
        if (params.functionDeclaration.includes(".appendMedia(")) {
          appends += 1;
          if (appends === 2) {
            const error = new Error("'Runtime.callFunctionOn' wasn't found (-32601)");
            error.cdpCode = -32601;
            throw error;
          }
          return booleanResult(true);
        }
        if (params.functionDeclaration.includes(".commitMedia(")) commits += 1;
      }
      if (method === "Runtime.releaseObject") {
        releases += 1;
        return {};
      }
      throw new Error(`Unexpected CDP method: ${method}`);
    },
    async evaluate() {
      evaluations += 1;
      return true;
    },
  };

  await assert.rejects(transferVideoToSession(session, loadedPayload), (error) => error.cdpCode === -32601);
  assert.equal(appends, 2, "The failed chunk must not be retried through evaluate.");
  assert.equal(commits, 0);
  assert.equal(evaluations, 0);
  assert.equal(releases, 1);
});

test("protocol failures and missing contexts never re-enter the legacy upload", async () => {
  for (const fault of ["evaluate", "missing", "other"]) {
    let evaluations = 0;
    const session = {
      async send(method) {
        if (method === "Runtime.releaseObject") return {};
        if (method === "Runtime.evaluate") {
          if (fault === "evaluate") throw Object.assign(Error("method not found"), { cdpCode: -32601 });
          return { result: fault === "missing" ? {} : { objectId: "state" } };
        }
        throw Object.assign(Error("context wasn't found"), { cdpCode: -32000 });
      },
      async evaluate() { evaluations++; return true; },
    };
    await assert.rejects(transferVideoToSession(session, loadedPayload),
      /method not found|context unavailable|context wasn't found/);
    assert.equal(evaluations, 0);
  }
});
