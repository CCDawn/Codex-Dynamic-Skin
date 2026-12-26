import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import vm from "node:vm";
import path from "node:path";
import test, { after } from "node:test";
import { transferVideoToSession } from "../scripts/injector.mjs";

const MEDIA_SIZE = 1_200_000;
const REVISION = "snapshot-revision-1";
const temporaryDirectories = [];

function deterministicBytes(size) {
  const bytes = Buffer.alloc(size);
  for (let index = 0; index < size; index += 1) {
    bytes[index] = (index * 29 + 11) & 0xff;
  }
  return bytes;
}

function fileIdentity(stat) {
  return createHash("sha256")
    .update(JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]))
    .digest("hex");
}

async function createFixture() {
  const temporaryRoot = await fs.realpath(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(temporaryRoot, "dream-skin-snapshot-"));
  temporaryDirectories.push(directory);
  const candidate = path.join(directory, "wallpaper.mp4");
  const bytes = deterministicBytes(MEDIA_SIZE);
  await fs.writeFile(candidate, bytes);
  const mediaPath = await fs.realpath(candidate);
  const stat = await fs.stat(mediaPath);
  const mediaIdentity = fileIdentity(stat);
  assert.equal(path.isAbsolute(mediaPath), true);
  assert.ok(stat.size > 1024 * 1024);
  assert.ok(REVISION.length > 0);
  return {
    directory,
    mediaPath,
    bytes,
    stat,
    loadedPayload: {
      mediaPath,
      mediaMime: "video/mp4",
      mediaSize: stat.size,
      mediaType: "video",
      mediaIdentity,
      revision: REVISION,
    },
  };
}

after(async () => {
  await Promise.all(temporaryDirectories.map((directory) =>
    fs.rm(directory, { recursive: true, force: true })));
});

const booleanResult = (value) => ({ result: { type: "boolean", value } });

function javascriptSources(commands) {
  return commands.flatMap(({ method, params }) => {
    if (method === "Runtime.evaluate") return [params.expression];
    if (method === "Runtime.callFunctionOn") return [params.functionDeclaration];
    return [];
  });
}

function assertNoMediaPathOrLargeSource(commands, mediaPath) {
  const sources = javascriptSources(commands);
  assert.ok(sources.length > 0);
  for (const source of sources) {
    assert.equal(typeof source, "string");
    assert.equal(source.includes(mediaPath), false,
      "The media path must travel through DOM.setFileInputFiles, not compiled JavaScript.");
    assert.ok(source.length < 4096,
      "Per-transfer JavaScript declarations must stay small and payload-free.");
  }
}

function createNativeSession(fixture, options = {}) {
  const commands = [];
  const releases = [];
  const state = {
    evaluated: 0,
    evaluateCalls: 0,
    domCalls: 0,
    functionCalls: 0,
    installArguments: null,
  };
  const session = {
    async send(method, params = {}) {
      commands.push({ method, params });
      if (method === "Runtime.evaluate") {
        state.evaluateCalls += 1;
        assert.equal(state.evaluateCalls, 1, "The native path must probe the document once.");
        assert.equal(params.returnByValue, false);
        assert.equal(params.userGesture, false);
        assert.equal(params.executionContextId, undefined);
        if ("evaluateResult" in options) return options.evaluateResult;
        return { result: { type: "object", objectId: "video-input" } };
      }
      if (method === "DOM.setFileInputFiles") {
        state.domCalls += 1;
        assert.equal(state.domCalls, 1, "DOM attachment must not be replayed.");
        assert.equal(params.objectId, "video-input");
        assert.deepEqual(params.files, [fixture.mediaPath]);
        assert.equal(params.executionContextId, undefined);
        if (options.domError) throw options.domError;
        return {};
      }
      if (method === "Runtime.callFunctionOn") {
        state.functionCalls += 1;
        assert.equal(params.executionContextId, undefined);
        if (state.functionCalls === 1) {
          assert.equal(params.objectId, "video-input");
          assert.equal(params.awaitPromise, true);
          assert.equal(params.returnByValue, false);
          assert.equal(params.userGesture, false);
          assert.deepEqual(params.arguments, [
            { value: fixture.loadedPayload.mediaSize },
            { value: fixture.loadedPayload.mediaMime },
          ]);
          if (options.onSnapshot) await options.onSnapshot();
          if (options.snapshotError) throw options.snapshotError;
          if ("snapshotResult" in options) return options.snapshotResult;
          return { result: { type: "object", objectId: "video-snapshot" } };
        }
        if (state.functionCalls === 2) {
          assert.equal(params.objectId, "video-snapshot");
          assert.equal(params.awaitPromise, true);
          assert.equal(params.returnByValue, true);
          assert.equal(params.userGesture, false);
          assert.deepEqual(params.arguments, [{ value: fixture.loadedPayload.revision }]);
          state.installArguments = params.arguments;
          if (options.installError) throw options.installError;
          if ("installResult" in options) return options.installResult;
          return booleanResult(true);
        }
        assert.fail("Unexpected extra Runtime.callFunctionOn call: " + state.functionCalls);
      }
      if (method === "Runtime.releaseObject") {
        releases.push(params.objectId);
        return {};
      }
      assert.fail("Unexpected CDP method: " + method);
    },
    async evaluate() {
      state.evaluated += 1;
      throw new Error("Native CDP transfer must not call session.evaluate");
    },
  };
  return { session, commands, releases, state };
}

function createFallbackSession(fixture, options = {}) {
  const commands = [];
  const releases = [];
  const appendChunks = [];
  const appendDeclarations = [];
  const state = {
    evaluated: 0,
    evaluateCalls: 0,
    domCalls: 0,
    functionCalls: 0,
    beginCalls: 0,
    appendAttempts: 0,
    commitCalls: 0,
    decodedBytes: 0,
    phase: "probe",
  };
  const session = {
    async send(method, params = {}) {
      commands.push({ method, params });
      if (method === "Runtime.evaluate") {
        state.evaluateCalls += 1;
        assert.equal(params.returnByValue, false);
        assert.equal(params.userGesture, false);
        assert.equal(params.executionContextId, undefined);
        if (state.evaluateCalls === 1) {
          if (options.rendererUnsupported) {
            return { result: { type: "object", subtype: "null" } };
          }
          return { result: { type: "object", objectId: "input-object" } };
        }
        if (state.evaluateCalls === 2) {
          assert.equal(options.rendererUnsupported === true, state.domCalls === 0,
            "Renderer feature fallback skips DOM and DOM-command fallback uses it.");
          return { result: { type: "object", objectId: "state-object" } };
        }
        assert.fail("Unexpected extra Runtime.evaluate call: " + state.evaluateCalls);
      }
      if (method === "DOM.setFileInputFiles") {
        state.domCalls += 1;
        assert.equal(state.domCalls, 1, "Native DOM attachment must be attempted at most once.");
        assert.equal(options.rendererUnsupported, undefined);
        assert.equal(params.objectId, "input-object");
        assert.deepEqual(params.files, [fixture.mediaPath]);
        assert.equal(params.executionContextId, undefined);
        const error = new Error("DOM.setFileInputFiles unavailable (" + options.domCode + ")");
        error.cdpCode = options.domCode;
        throw error;
      }
      if (method === "Runtime.callFunctionOn") {
        state.functionCalls += 1;
        assert.equal(params.objectId, "state-object");
        assert.equal(params.awaitPromise, true);
        assert.equal(params.returnByValue, true);
        assert.equal(params.userGesture, false);
        assert.equal(params.executionContextId, undefined);
        if (state.phase === "probe") {
          state.beginCalls += 1;
          assert.deepEqual(params.arguments, [
            { value: fixture.loadedPayload.mediaMime },
            { value: fixture.loadedPayload.mediaSize },
          ]);
          if ("beginResult" in options) return options.beginResult;
          state.phase = "chunks";
          return booleanResult(true);
        }
        if (state.phase === "chunks") {
          state.appendAttempts += 1;
          assert.equal(params.arguments.length, 1);
          if (options.appendError && state.appendAttempts === 1) throw options.appendError;
          const encoded = params.arguments[0].value;
          assert.equal(typeof encoded, "string");
          const decoded = Buffer.from(encoded, "base64");
          appendChunks.push(decoded);
          appendDeclarations.push(params.functionDeclaration);
          state.decodedBytes += decoded.length;
          if (state.decodedBytes === fixture.loadedPayload.mediaSize) state.phase = "commit";
          else assert.ok(state.decodedBytes < fixture.loadedPayload.mediaSize);
          return booleanResult(true);
        }
        if (state.phase === "commit") {
          state.commitCalls += 1;
          assert.deepEqual(params.arguments, []);
          state.phase = "done";
          return booleanResult(true);
        }
        assert.fail("Unexpected Runtime.callFunctionOn stage: " + state.phase);
      }
      if (method === "Runtime.releaseObject") {
        releases.push(params.objectId);
        return {};
      }
      assert.fail("Unexpected CDP method: " + method);
    },
    async evaluate() {
      state.evaluated += 1;
      throw new Error("CDP compatibility transfer must not call session.evaluate");
    },
  };
  return { session, commands, releases, appendChunks, appendDeclarations, state };
}

test("streams a large validated file through a detached input and releases both snapshot handles", async () => {
  const fixture = await createFixture();
  const mock = createNativeSession(fixture);
  const transferred = await transferVideoToSession(mock.session, fixture.loadedPayload);

  assert.deepEqual(transferred, { bytes: fixture.stat.size, chunks: 1 });
  assert.ok(fixture.loadedPayload.mediaSize > 1024 * 1024);
  assert.equal(fixture.loadedPayload.revision, REVISION);
  assert.deepEqual(mock.commands.map(({ method }) => method), [
    "Runtime.evaluate",
    "DOM.setFileInputFiles",
    "Runtime.callFunctionOn",
    "Runtime.callFunctionOn",
    "Runtime.releaseObject",
    "Runtime.releaseObject",
  ]);
  const domCall = mock.commands.find(({ method }) => method === "DOM.setFileInputFiles");
  assert.deepEqual(domCall.params, {
    objectId: "video-input",
    files: [fixture.mediaPath],
  });
  assert.deepEqual(mock.releases, ["video-snapshot", "video-input"]);
  const calls = mock.commands.filter(({ method }) => method === "Runtime.callFunctionOn");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].params.arguments, [{ value: REVISION }]);
  assert.deepEqual(mock.state.installArguments, [{ value: REVISION }]);
  assertNoMediaPathOrLargeSource(mock.commands, fixture.mediaPath);
  assert.equal(mock.state.evaluated, 0);
  assert.equal(mock.state.domCalls, 1);
});

test("does not retry or fall back when DOM attachment fails with a non-capability error", async () => {
  const fixture = await createFixture();
  const domError = Object.assign(new Error("dom rejected"), { cdpCode: -32000 });
  const mock = createNativeSession(fixture, { domError });
  await assert.rejects(
    transferVideoToSession(mock.session, fixture.loadedPayload),
    (error) => error?.message === "Could not attach the validated wallpaper file",
  );
  assert.deepEqual(mock.commands.map(({ method }) => method), [
    "Runtime.evaluate",
    "DOM.setFileInputFiles",
    "Runtime.releaseObject",
  ]);
  assert.deepEqual(mock.releases, ["video-input"]);
  assert.equal(mock.state.domCalls, 1);
  assert.equal(mock.state.functionCalls, 0);
  assert.equal(mock.state.evaluated, 0);
});

test("releases the input and never retries when snapshot creation throws, times out, or returns no object", async () => {
  const fixture = await createFixture();
  const timeout = new Error("CDP command timed out: Runtime.callFunctionOn");
  const cases = [
    {
      options: { snapshotError: timeout },
      expected: (error) => error === timeout,
    },
    {
      options: {
        snapshotResult: { exceptionDetails: { text: "Uncaught snapshot failure" } },
      },
      expected: (error) => error?.message === "Renderer evaluation failed: Uncaught snapshot failure",
    },
    {
      options: { snapshotResult: { result: { type: "object" } } },
      expected: (error) => error?.message === "Video file snapshot unavailable",
    },
  ];
  for (const { options, expected } of cases) {
    const mock = createNativeSession(fixture, options);
    await assert.rejects(transferVideoToSession(mock.session, fixture.loadedPayload), expected);
    assert.deepEqual(mock.commands.map(({ method }) => method), [
      "Runtime.evaluate",
      "DOM.setFileInputFiles",
      "Runtime.callFunctionOn",
      "Runtime.releaseObject",
    ]);
    assert.deepEqual(mock.releases, ["video-input"]);
    assert.equal(mock.state.domCalls, 1);
    assert.equal(mock.state.functionCalls, 1);
    assert.equal(mock.state.installArguments, null);
    assert.equal(mock.state.evaluated, 0);
  }
});

test("rejects false and non-boolean install results and releases snapshot then input without replay", async () => {
  const fixture = await createFixture();
  const timeout = new Error("CDP command timed out: Runtime.callFunctionOn");
  const installUnsupported = Object.assign(
    new Error("'Runtime.callFunctionOn' wasn't found (-32601)"),
    { cdpCode: -32601 },
  );
  const cases = [
    {
      options: { installResult: booleanResult(false) },
      expected: (error) => error?.message === "Renderer rejected the video snapshot",
    },
    {
      options: { installResult: { result: { type: "number", value: 1 } } },
      expected: (error) => error?.message === "Renderer rejected the video snapshot",
    },
    {
      options: { installResult: { result: { type: "string", value: "true" } } },
      expected: (error) => error?.message === "Renderer rejected the video snapshot",
    },
    {
      options: {
        installResult: { exceptionDetails: { text: "Uncaught install failure" } },
      },
      expected: (error) => error?.message === "Renderer evaluation failed: Uncaught install failure",
    },
    {
      options: { installError: timeout },
      expected: (error) => error === timeout,
    },
    {
      options: { installError: installUnsupported },
      expected: (error) => error === installUnsupported,
    },
  ];
  for (const { options, expected } of cases) {
    const mock = createNativeSession(fixture, options);
    await assert.rejects(transferVideoToSession(mock.session, fixture.loadedPayload), expected);
    assert.deepEqual(mock.commands.map(({ method }) => method), [
      "Runtime.evaluate",
      "DOM.setFileInputFiles",
      "Runtime.callFunctionOn",
      "Runtime.callFunctionOn",
      "Runtime.releaseObject",
      "Runtime.releaseObject",
    ]);
    assert.deepEqual(mock.releases, ["video-snapshot", "video-input"]);
    assert.equal(mock.state.domCalls, 1);
    assert.equal(mock.state.functionCalls, 2);
    assert.equal(mock.state.evaluated, 0);
  }
});

test("rejects identity drift before transfer and after the snapshot is frozen", async () => {
  const before = await createFixture();
  const stalePayload = { ...before.loadedPayload };
  const later = new Date(Date.now() + 5000);
  await fs.utimes(before.mediaPath, later, later);
  const driftedStat = await fs.stat(before.mediaPath);
  assert.notEqual(fileIdentity(driftedStat), stalePayload.mediaIdentity);
  assert.equal(driftedStat.size, stalePayload.mediaSize);
  const preflight = createNativeSession(before);
  await assert.rejects(
    transferVideoToSession(preflight.session, stalePayload),
    (error) => error?.message === "Theme video changed before transfer",
  );
  assert.equal(preflight.commands.length, 0);
  assert.deepEqual(preflight.releases, []);
  assert.equal(preflight.state.evaluated, 0);

  const during = await createFixture();
  let driftedDuringIdentity = null;
  const live = createNativeSession(during, {
    async onSnapshot() {
      const changedAt = new Date(Date.now() + 5000);
      await fs.utimes(during.mediaPath, changedAt, changedAt);
      driftedDuringIdentity = fileIdentity(await fs.stat(during.mediaPath));
    },
  });
  await assert.rejects(
    transferVideoToSession(live.session, during.loadedPayload),
    (error) => error?.message === "Theme video changed during transfer",
  );
  assert.notEqual(driftedDuringIdentity, during.loadedPayload.mediaIdentity);
  assert.deepEqual(live.commands.map(({ method }) => method), [
    "Runtime.evaluate",
    "DOM.setFileInputFiles",
    "Runtime.callFunctionOn",
    "Runtime.releaseObject",
    "Runtime.releaseObject",
  ]);
  assert.deepEqual(live.releases, ["video-snapshot", "video-input"]);
  assert.equal(live.state.domCalls, 1);
  assert.equal(live.state.functionCalls, 1);
  assert.equal(live.state.installArguments, null);
  assert.equal(live.state.evaluated, 0);
});

test("selects the existing by-value transfer only when DOM attachment reports -32601 or -32602", async () => {
  const fixture = await createFixture();
  for (const domCode of [-32601, -32602]) {
    const mock = createFallbackSession(fixture, { domCode });
    const transferred = await transferVideoToSession(mock.session, fixture.loadedPayload);
    assert.equal(transferred.bytes, fixture.stat.size);
    assert.equal(transferred.chunks, mock.appendChunks.length);
    assert.ok(transferred.chunks >= 3);
    assert.deepEqual(Buffer.concat(mock.appendChunks), fixture.bytes);
    assert.equal(mock.state.phase, "done");
    assert.equal(mock.state.beginCalls, 1);
    assert.equal(mock.state.commitCalls, 1);
    assert.equal(mock.state.domCalls, 1);
    assert.equal(mock.state.evaluateCalls, 2);
    assert.equal(mock.state.evaluated, 0);
    assert.deepEqual(mock.releases, ["input-object", "state-object"]);
    assert.equal(new Set(mock.appendDeclarations).size, 1,
      "Every by-value chunk must reuse the same small function declaration.");
    assert.ok(mock.appendDeclarations.every((declaration) => declaration.length < 512));
    const largestEncoded = mock.appendChunks
      .map((chunk) => chunk.toString("base64"))
      .sort((left, right) => right.length - left.length)[0];
    assert.ok(largestEncoded.length > 650_000);
    assert.equal(mock.appendDeclarations[0].includes(largestEncoded), false,
      "Large base64 chunks must travel as arguments, not compiled source.");
    assertNoMediaPathOrLargeSource(mock.commands, fixture.mediaPath);
    assert.deepEqual(mock.commands.slice(0, 3).map(({ method }) => method), [
      "Runtime.evaluate",
      "DOM.setFileInputFiles",
      "Runtime.releaseObject",
    ]);
    assert.equal(mock.commands.at(-1).method, "Runtime.releaseObject");
  }
});

test("uses the compatibility path before attaching when native stream APIs are unavailable", async () => {
  const fixture = await createFixture();
  const mock = createFallbackSession(fixture, { rendererUnsupported: true });
  const transferred = await transferVideoToSession(mock.session, fixture.loadedPayload);
  assert.equal(transferred.bytes, fixture.stat.size);
  assert.deepEqual(Buffer.concat(mock.appendChunks), fixture.bytes);
  assert.equal(mock.state.phase, "done");
  assert.equal(mock.state.domCalls, 0);
  assert.equal(mock.state.evaluateCalls, 2);
  assert.deepEqual(mock.releases, ["state-object"]);
  assert.deepEqual(mock.commands.map(({ method }) => method).slice(0, 2), [
    "Runtime.evaluate",
    "Runtime.evaluate",
  ]);
  assertNoMediaPathOrLargeSource(mock.commands, fixture.mediaPath);
});

test("does not replay DOM attachment or by-value writes after the compatibility path starts", async () => {
  const fixture = await createFixture();
  const rejectedBegin = createFallbackSession(fixture, {
    domCode: -32601,
    beginResult: { result: { type: "number", value: 1 } },
  });
  await assert.rejects(
    transferVideoToSession(rejectedBegin.session, fixture.loadedPayload),
    (error) => error?.message === "Renderer rejected the video transfer",
  );
  assert.equal(rejectedBegin.state.domCalls, 1);
  assert.equal(rejectedBegin.state.evaluateCalls, 2);
  assert.equal(rejectedBegin.state.beginCalls, 1);
  assert.equal(rejectedBegin.state.appendAttempts, 0);
  assert.equal(rejectedBegin.state.commitCalls, 0);
  assert.deepEqual(rejectedBegin.releases, ["input-object", "state-object"]);

  const timeout = new Error("CDP command timed out: Runtime.callFunctionOn");
  const failedAppend = createFallbackSession(fixture, {
    domCode: -32602,
    appendError: timeout,
  });
  await assert.rejects(
    transferVideoToSession(failedAppend.session, fixture.loadedPayload),
    (error) => error === timeout,
  );
  assert.equal(failedAppend.state.domCalls, 1);
  assert.equal(failedAppend.state.evaluateCalls, 2);
  assert.equal(failedAppend.state.beginCalls, 1);
  assert.equal(failedAppend.state.appendAttempts, 1);
  assert.equal(failedAppend.state.commitCalls, 0);
  assert.deepEqual(failedAppend.releases, ["input-object", "state-object"]);
});

test("a missing snapshot method falls back before any media write", async () => {
  const fixture = await createFixture();
  const unsupported = Object.assign(Error("Method not found"), {cdpCode: -32601});
  const mock = createNativeSession(fixture, { snapshotError: unsupported });
  const send = mock.session.send.bind(mock.session);
  let legacy = false;
  const writes = [];
  mock.session.send = async (method, params) => {
    if (legacy && method === "Runtime.evaluate") return {result:{objectId:"state"}};
    if (legacy && method === "Runtime.callFunctionOn") throw unsupported;
    if (legacy && method === "Runtime.releaseObject") return {};
    const response = await send(method, params);
    if (method === "Runtime.releaseObject") legacy = true;
    return response;
  };
  mock.session.evaluate = async expression => { writes.push(expression); return true; };
  const result = await transferVideoToSession(mock.session, fixture.loadedPayload);
  assert.equal(result.bytes, fixture.stat.size);
  assert.equal(mock.state.domCalls, 1);
  assert.equal(mock.state.installArguments, null);
  assert.equal(writes.filter(s => s.includes(".beginMedia(")).length, 1);
  assert.equal(writes.filter(s => s.includes(".commitMedia(")).length, 1);
});

test("preflight rejects navigation, nested worlds and stale themes before granting file access", async () => {
  const fixture = await createFixture();
  const mock = createNativeSession(fixture);
  await transferVideoToSession(mock.session, fixture.loadedPayload);
  const expression = mock.commands[0].params.expression;
  const state = {revision: REVISION, config: {
    mediaType: "video", mediaMime: "video/mp4", mediaSize: fixture.stat.size,
  }};
  const window = {__CODEX_DREAM_SKIN_STATE__: state};
  window.top = window;
  let created = 0;
  const context = {location: {protocol: "app:"}, window, File, TransformStream,
    document: {createElement() { created++; return {}; }}};
  for (const change of [
    () => { context.location.protocol = "https:"; },
    () => { context.location.protocol = "app:"; window.top = {}; },
    () => { window.top = window; state.revision = "other"; },
    () => { state.revision = REVISION; state.config.mediaSize--; },
  ]) {
    change();
    assert.throws(() => vm.runInNewContext(expression, context), /document changed/);
  }
  assert.equal(created, 0);
  state.config.mediaSize++;
  assert.equal(vm.runInNewContext(expression, context).type, "file");
  assert.equal(created, 1);
  const snapshot = mock.commands.find(c => c.method === "Runtime.callFunctionOn").params;
  const read = vm.runInNewContext("(" + snapshot.functionDeclaration + ")", { Response, TransformStream });
  const input = { files: [new File([fixture.bytes], "sample.mp4")], value: "selected" };
  const blob = await read.call(input, fixture.stat.size, "video/mp4");
  assert.equal(input.value, "");
  assert.equal(blob.type, "video/mp4");
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), fixture.bytes);
  await assert.rejects(read.call({...input, isConnected: true}, fixture.stat.size, blob.type), /Invalid video/);
});
