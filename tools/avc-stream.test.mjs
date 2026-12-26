import test from "node:test";
import assert from "node:assert/strict";
import {createHook} from "node:async_hooks";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../runtime/renderer-inject.js", import.meta.url), "utf8");
const parserStart = source.indexOf("const readAvcTrack =");
const parserEnd = source.indexOf("let backup =");
assert.ok(parserStart >= 0 && parserEnd > parserStart, "renderer AVC parser markers must exist");
const parserSource = source.slice(parserStart, parserEnd);
const api = vm.runInNewContext(
  parserSource + "\n({readAvcTrack, openAvcStream, AVC_MAX_MOOV_BYTES, AVC_SAMPLE_WINDOW_BYTES, AVC_MAX_SAMPLE_BYTES})",
  Object.create(null),
);

const encodeU32 = value => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value >>> 0);
  return buffer;
};
const words = (...values) => Buffer.concat(values.map(encodeU32));
const box = (type, ...parts) => {
  const content = Buffer.concat(parts);
  const result = Buffer.alloc(8 + content.length);
  result.writeUInt32BE(result.length, 0);
  result.write(type, 4, 4, "ascii");
  content.copy(result, 8);
  return result;
};
const avcDescription = Buffer.from([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 0]);
const arrayBufferFor = value => {
  const view = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(value);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
};
const plainSamples = samples => Array.from(samples, sample => ({
  offset: Number(sample.offset),
  size: Number(sample.size),
  timestamp: Number(sample.timestamp),
  type: String(sample.type),
}));
const plainConfig = config => ({
  codec: String(config.codec),
  description: Array.from(config.description, byte => Number(byte)),
  hardwareAcceleration: String(config.hardwareAcceleration),
});

function makeMoov({sampleSizes, offsets, keyframes = [1], timescale = 30000, delta = 1000}) {
  const stsd = box("stsd", words(0, 1),
    box("avc1", Buffer.alloc(78), box("avcC", avcDescription)));
  const stsz = box("stsz", words(0, 0, sampleSizes.length),
    ...sampleSizes.map(size => encodeU32(size)));
  const stsc = box("stsc", words(0, 1, 1, 1, 1));
  const stco = box("stco", words(0, offsets.length, ...offsets));
  const stts = Array.isArray(delta)
    ? box("stts", words(0, delta.length, ...delta.flatMap(duration => [1, duration])))
    : box("stts", words(0, 1, sampleSizes.length, delta));
  const stss = keyframes
    ? [box("stss", words(0, keyframes.length, ...keyframes))]
    : [];
  const stbl = box("stbl", stsd, stsz, ...stss, stsc, stco, stts);
  const mdhd = box("mdhd", words(0, 0, 0, timescale, 0));
  const hdlr = box("hdlr", words(0, 0, 0x76696465));
  return box("moov", box("trak", box("mdia", hdlr, mdhd,
    box("minf", stbl))));
}

function buildFixture({sampleSizes = [4, 4], keyframes = [1], moovFirst = false, delta = 1000} = {}) {
  const payload = Buffer.concat(sampleSizes.map((size, index) => Buffer.alloc(size, index + 1)));
  const mdat = box("mdat", payload);
  let moov, offsets;
  if (moovFirst) {
    const probe = makeMoov({sampleSizes, offsets: sampleSizes.map(() => 0), keyframes, delta});
    let cursor = probe.length + 8;
    offsets = sampleSizes.map(size => {
      const offset = cursor;
      cursor += size;
      return offset;
    });
    moov = makeMoov({sampleSizes, offsets, keyframes, delta});
    assert.equal(moov.length, probe.length);
  } else {
    let cursor = 8;
    offsets = sampleSizes.map(size => {
      const offset = cursor;
      cursor += size;
      return offset;
    });
    moov = makeMoov({sampleSizes, offsets, keyframes, delta});
  }
  const bytes = moovFirst ? Buffer.concat([moov, mdat]) : Buffer.concat([mdat, moov]);
  const moovBoxStart = moovFirst ? 0 : mdat.length;
  const mdatBoxStart = moovFirst ? moov.length : 0;
  return {
    bytes,
    buffer: arrayBufferFor(bytes),
    payload,
    sampleSizes,
    offsets,
    moov: {start: moovBoxStart + 8, end: moovBoxStart + moov.length},
    mdat: {start: mdatBoxStart + 8, end: mdatBoxStart + mdat.length},
  };
}

function makeRangeSource({size, pieces}, hooks = {}) {
  const reads = [];
  const delivered = [];
  return {
    size,
    reads,
    delivered,
    slice(start, end) {
      if (!(Number.isInteger(start) && Number.isInteger(end) &&
          start >= 0 && end > start && end <= size)) {
        throw new Error(`Invalid fixture read ${start}:${end}`);
      }
      const range = {index: reads.length + 1, start, end, length: end - start};
      reads.push(range);
      return {
        async arrayBuffer() {
          if (hooks.before) await hooks.before(range);
          if (hooks.fail?.(range)) throw new Error("simulated source failure");
          const length = hooks.short?.(range) ? Math.max(0, range.length - 1) : range.length;
          const buffer = new ArrayBuffer(length);
          const target = new Uint8Array(buffer);
          if (length === range.length) {
            for (const piece of pieces) {
              const pieceBytes = piece.bytes instanceof Uint8Array
                ? piece.bytes : new Uint8Array(piece.bytes);
              const pieceEnd = piece.start + pieceBytes.byteLength;
              const from = Math.max(start, piece.start);
              const to = Math.min(end, pieceEnd);
              if (from < to) {
                target.set(pieceBytes.subarray(from - piece.start, to - piece.start), from - start);
              }
            }
          }
          delivered.push({range, buffer});
          return buffer;
        },
      };
    },
  };
}
const bufferSource = (bytes, hooks) => makeRangeSource({
  size: bytes.length,
  pieces: [{start: 0, bytes}],
}, hooks);
const inMdatPayload = (fixture, range) =>
  range.start >= fixture.mdat.start && range.end <= fixture.mdat.end;

test("readAvcTrack stays synchronous and accepts pre-located moov metadata", () => {
  const fixture = buildFixture({sampleSizes: [4, 7, 3], keyframes: [1, 3], moovFirst: true});
  const full = api.readAvcTrack(fixture.buffer);
  assert.deepEqual(plainSamples(full.samples), [
    {offset: fixture.offsets[0], size: 4, timestamp: 0, type: "key"},
    {offset: fixture.offsets[1], size: 7, timestamp: 33333, type: "delta"},
    {offset: fixture.offsets[2], size: 3, timestamp: 66667, type: "key"},
  ]);
  assert.deepEqual(plainConfig(full.config), {
    codec: "avc1.64001f",
    description: [...avcDescription],
    hardwareAcceleration: "prefer-software",
  });

  const moovPayload = fixture.bytes.subarray(fixture.moov.start, fixture.moov.end);
  const partial = api.readAvcTrack(arrayBufferFor(moovPayload), {
    base: fixture.moov.start,
    moov: fixture.moov,
    mdat: fixture.mdat,
  });
  assert.deepEqual(plainSamples(partial.samples), plainSamples(full.samples));
  assert.deepEqual(plainConfig(partial.config), plainConfig(full.config));
  assert.deepEqual([...new Uint8Array(fixture.buffer)], [...fixture.bytes],
    "Synchronous parsing must not mutate the caller buffer.");
});

test("openAvcStream reads moov and compressed samples on demand in bounded windows", async () => {
  const sizes = [120, 120, 120, 120, 120, 120];
  const fixture = buildFixture({sampleSizes: sizes, keyframes: [1, 4], moovFirst: true});
  const source = bufferSource(fixture.bytes);
  const stream = await api.openAvcStream(source, {
    maxMoovBytes: 4096,
    sampleWindowBytes: 256,
    maxSampleBytes: 512,
  });
  const sync = api.readAvcTrack(fixture.buffer);
  assert.deepEqual(plainSamples(stream.samples), plainSamples(sync.samples));
  assert.deepEqual(plainConfig(stream.config), plainConfig(sync.config));

  const moovLength = fixture.moov.end - fixture.moov.start;
  const moovRead = source.delivered.find(entry =>
    entry.range.start === fixture.moov.start && entry.range.length === moovLength);
  assert.ok(moovRead, "The moov payload should be read once as a bounded slice.");
  assert.notEqual(stream.config.description.buffer, moovRead.buffer,
    "The small avcC copy must not retain the moov range buffer.");
  assert.ok(source.reads.every(range => range.length <= 4096));
  assert.equal(source.reads.filter(range => inMdatPayload(fixture, range)).length, 0,
    "Opening metadata must not load compressed sample bytes.");

  const upFront = source.reads.length;
  let cursor = 0;
  for (let index = 0; index < sizes.length; index += 1) {
    const chunk = await stream.readSample(index);
    assert.deepEqual([...chunk], [...fixture.payload.subarray(cursor, cursor + sizes[index])]);
    cursor += sizes[index];
  }
  const windowReads = source.reads.slice(upFront);
  assert.deepEqual(windowReads.map(range => range.length), [256, 256, 240]);
  assert.ok(windowReads.every(range => inMdatPayload(fixture, range)));
  stream.close();
});

test("sample windows stay bounded for large samples and cache adjacent reads", async () => {
  const fixture = buildFixture({sampleSizes: [400, 50], keyframes: [1]});
  const source = bufferSource(fixture.bytes);
  const stream = await api.openAvcStream(source, {
    sampleWindowBytes: 256,
    maxSampleBytes: 512,
  });
  const upFront = source.reads.length;
  const first = await stream.readSample(0);
  const second = await stream.readSample(1);
  assert.deepEqual([...first], [...fixture.payload.subarray(0, 400)]);
  assert.deepEqual([...second], [...fixture.payload.subarray(400, 450)]);
  const windows = source.reads.slice(upFront);
  assert.equal(windows.length, 1, "One bounded read should cover both adjacent samples.");
  assert.equal(windows[0].length, 450);
  assert.ok(windows[0].length <= 512);
  stream.close();
});

test("openAvcStream returns cached samples synchronously without changing error rejection", async () => {
  const fixture = buildFixture({sampleSizes: [16, 16, 16], keyframes: [1]});
  const source = bufferSource(fixture.bytes);
  const stream = await api.openAvcStream(source, {
    sampleWindowBytes: 32,
    maxSampleBytes: 64,
  });

  const first = stream.readSample(0);
  assert.equal(typeof first?.then, "function", "a cache miss returns a Promise");
  assert.deepEqual([...await first], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  const second = stream.readSample(1);
  assert.equal(typeof second?.then, "undefined", "a cached sample is returned synchronously");
  assert.ok(ArrayBuffer.isView(second));
  assert.deepEqual([...second], Array(16).fill(2));
  const third = stream.readSample(2);
  assert.equal(typeof third?.then, "function", "a sample beyond the window reads asynchronously");
  assert.deepEqual([...await third], Array(16).fill(3));

  const invalid = stream.readSample(3);
  assert.equal(typeof invalid?.then, "function");
  await assert.rejects(() => invalid, /Unsupported AVC layout/);
  stream.close();
  const closed = stream.readSample(0);
  assert.equal(typeof closed?.then, "function");
  await assert.rejects(() => closed, error => error?.name === "AbortError");
});

test("openAvcStream enforces moov, sample and top-level bounds before payload reads", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120]});
  const moovLength = fixture.moov.end - fixture.moov.start;
  const smallMoov = bufferSource(fixture.bytes);
  await assert.rejects(
    () => api.openAvcStream(smallMoov, {maxMoovBytes: moovLength - 1}),
    /Unsupported AVC layout/,
  );
  assert.ok(smallMoov.reads.every(range => range.length === 8));
  assert.equal(smallMoov.reads.filter(range => inMdatPayload(fixture, range)).length, 0);

  const oversized = buildFixture({sampleSizes: [520, 50]});
  const oversizedSource = bufferSource(oversized.bytes);
  await assert.rejects(
    () => api.openAvcStream(oversizedSource, {sampleWindowBytes: 256, maxSampleBytes: 512}),
    /Unsupported AVC layout/,
  );
  assert.equal(oversizedSource.reads.filter(range => inMdatPayload(oversized, range)).length, 0);

  const claimed = Buffer.alloc(16);
  claimed.writeUInt32BE(24, 0);
  claimed.write("mdat", 4, 4, "ascii");
  const badSource = bufferSource(claimed);
  await assert.rejects(() => api.openAvcStream(badSource), /Unsupported AVC layout/);
  assert.equal(badSource.reads.length, 1);
  assert.equal(badSource.reads[0].length, 8);
});

test("default limits keep a 64 MiB video layout on demand", async () => {
  const sampleBytes = Buffer.alloc(256, 0x5a);
  const mdatBoxSize = 64 * 1024 * 1024;
  const moov = makeMoov({sampleSizes: [sampleBytes.length], offsets: [8]});
  const source = makeRangeSource({
    size: mdatBoxSize + moov.length,
    pieces: [
      {start: 0, bytes: Buffer.concat([encodeU32(mdatBoxSize), Buffer.from("mdat"), sampleBytes])},
      {start: mdatBoxSize, bytes: moov},
    ],
  });
  const stream = await api.openAvcStream(source);
  assert.equal(stream.samples[0].offset, 8);
  const data = await stream.readSample(0);
  assert.deepEqual([...data], [...sampleBytes]);
  assert.equal(source.reads.length, 4);
  assert.equal(source.reads.at(-1).start, 8);
  assert.equal(source.reads.at(-1).length, api.AVC_SAMPLE_WINDOW_BYTES);
  assert.ok(source.reads.every(range => range.length <= api.AVC_SAMPLE_WINDOW_BYTES));
  assert.ok(source.reads.reduce((total, range) => total + range.length, 0) < 2 * 1024 * 1024);
  stream.close();
});

test("openAvcStream cancels and invalidates pending reads without continuing", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120]});
  const isAbort = error => {
    assert.equal(error?.name, "AbortError");
    return true;
  };

  const beforeStart = bufferSource(fixture.bytes);
  await assert.rejects(
    () => api.openAvcStream(beforeStart, {isCurrent: () => false}),
    isAbort,
  );
  assert.equal(beforeStart.reads.length, 0);

  const preAborted = new AbortController();
  preAborted.abort();
  const preAbortedSource = bufferSource(fixture.bytes);
  await assert.rejects(
    () => api.openAvcStream(preAbortedSource, {signal: preAborted.signal}),
    isAbort,
  );
  assert.equal(preAbortedSource.reads.length, 0);

  let current = true;
  const duringOpen = bufferSource(fixture.bytes, {
    before: () => { current = false; },
  });
  await assert.rejects(
    () => api.openAvcStream(duringOpen, {isCurrent: () => current}),
    isAbort,
  );
  assert.equal(duringOpen.reads.length, 1);

  let live = true;
  const duringSample = bufferSource(fixture.bytes, {
    before: range => {
      if (inMdatPayload(fixture, range)) live = false;
    },
  });
  const invalidated = await api.openAvcStream(duringSample, {
    isCurrent: () => live,
    sampleWindowBytes: 64,
    maxSampleBytes: 512,
  });
  await assert.rejects(() => invalidated.readSample(0), isAbort);
  await assert.rejects(() => invalidated.readSample(0), isAbort);
  assert.equal(duringSample.reads.filter(range => inMdatPayload(fixture, range)).length, 1);

  const controller = new AbortController();
  const aborted = bufferSource(fixture.bytes, {
    before: range => {
      if (inMdatPayload(fixture, range)) controller.abort();
    },
  });
  const streaming = await api.openAvcStream(aborted, {
    signal: controller.signal,
    sampleWindowBytes: 64,
    maxSampleBytes: 512,
  });
  await assert.rejects(() => streaming.readSample(0), isAbort);

  const closeSource = bufferSource(fixture.bytes);
  const closed = await api.openAvcStream(closeSource);
  closed.close();
  await assert.rejects(() => closed.readSample(0), isAbort);
  assert.equal(closeSource.reads.filter(range => inMdatPayload(fixture, range)).length, 0);
});

test("openAvcStream propagates read errors and rejects short source responses", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120]});
  const short = bufferSource(fixture.bytes, {
    short: range => range.start === fixture.moov.start,
  });
  await assert.rejects(() => api.openAvcStream(short), /Unsupported AVC layout/);

  const failedOpen = bufferSource(fixture.bytes, {
    fail: range => range.start === fixture.moov.start,
  });
  await assert.rejects(() => api.openAvcStream(failedOpen), /simulated source failure/);

  const failedSample = bufferSource(fixture.bytes, {
    fail: range => inMdatPayload(fixture, range),
  });
  const stream = await api.openAvcStream(failedSample, {
    sampleWindowBytes: 64,
    maxSampleBytes: 512,
  });
  await assert.rejects(() => stream.readSample(0), /simulated source failure/);
  assert.equal(failedSample.reads.filter(range => inMdatPayload(fixture, range)).length, 1);
  await assert.rejects(() => stream.readSample(-1), /Unsupported AVC layout/);
  await assert.rejects(() => stream.readSample(stream.samples.length), /Unsupported AVC layout/);
  stream.close();
});

const recoveryStart = source.indexOf("const createRecoverySurface =");
const recoveryEnd = source.indexOf("const fileIdle = () =>", recoveryStart);
assert.ok(recoveryStart >= 0 && recoveryEnd > recoveryStart, "renderer recovery markers must exist");
const recoverySource = source.slice(recoveryStart, recoveryEnd).trimEnd();

function createRecoveryHarness({
  bytes, rangeSource: inputSource, supported = true, flushHook = null,
  decoder = true, mediaMime = "video/mp4", initialParkedTime = null,
}) {
  const decoded = [];
  let configured = null;
  let decoderClosed = false;
  let flushCalls = 0;
  let nextRaf = 0;
  const rafs = new Map();
  const scheduler = {
    idle: false,
    request(callback) {
      const id = ++nextRaf;
      rafs.set(id, callback);
      return id;
    },
    cancel(id) { rafs.delete(id); },
    take() {
      const callbacks = [...rafs.values()];
      rafs.clear();
      return callbacks;
    },
    pending() { return rafs.size; },
  };
  const dom = {currentElement: null, replaced: false, draws: 0, closed: 0, painted: [], paused: 0};
  const media = {
    pause() { dom.paused += 1; },
    removeAttribute() {},
    load() {},
    replaceWith(node) {
      dom.currentElement = node;
      dom.replaced = true;
    },
  };
  dom.currentElement = media;
  const canvas = {
    width: 0,
    height: 0,
    id: "",
    setAttribute() {},
    getContext() { return {canvas:this, drawImage(frame) {
      dom.draws += 1;
      dom.painted.push(frame.timestamp);
    }}; },
  };
  const documentMock = {
    getElementById(id) { return id === "codex-dream-skin-media" ? dom.currentElement : null; },
    createElement(tag) { return tag === "canvas" ? canvas : null; },
  };
  class MockEncodedVideoChunk {
    constructor(init) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.data = init.data;
    }
  }
  class MockVideoDecoder {
    constructor(init) {
      this.error = init.error;
      this.output = init.output;
      this.state = "configured";
      this.decodeQueueSize = 0;
    }
    static async isConfigSupported() { return {supported}; }
    configure(config) {
      configured = {
        codec: config.codec,
        description: Array.from(config.description, byte => Number(byte)),
        hardwareAcceleration: config.hardwareAcceleration,
      };
    }
    decode(chunk) {
      decoded.push({
        type: chunk.type,
        timestamp: chunk.timestamp,
        bytes: [...chunk.data],
      });
      this.output({
        timestamp:chunk.timestamp,
        displayWidth:1920,
        displayHeight:1080,
        close() { dom.closed++; },
      });
    }
    flush() {
      flushCalls += 1;
      return flushHook ? flushHook() : Promise.resolve();
    }
    close() {
      this.state = "closed";
      decoderClosed = true;
    }
  }
  const state = {installToken: {}};
  const sandbox = {
    source: inputSource,
    media,
    document: documentMock,
    VideoDecoder: decoder ? MockVideoDecoder : undefined,
    EncodedVideoChunk: MockEncodedVideoChunk,
    scheduler,
    state,
    initialParkedTime,
  };
  const script = [
    parserSource,
    "let backup = null, sourceBlob = source, failed = false, generation = 0, pendingRecovery = null;",
    "let parkedTime = initialParkedTime;",
    "const installToken = state.installToken;",
    "const STATE_KEY = '__state';",
    "const window = {[STATE_KEY]: state};",
    "const MEDIA_ID = 'codex-dream-skin-media';",
    "const recoveryKey = 'dream-avc-test';",
    "const videoConfig = {streamUrl:null,mediaMime:'" + mediaMime + "',mediaSize:" + bytes.length + ",playbackRate:1};",
    "const fileIdle = () => scheduler.idle === true;",
    "const sessionStorage = {removed:0,setItem(){},removeItem(){this.removed+=1;}};",
    "const cancelRelease = () => {};",
    "const cancelAnimationFrame = id => scheduler.cancel(id);",
    "const requestAnimationFrame = callback => scheduler.request(callback);",
    "let readyFrames = 0;",
    "const readyFrame = () => { readyFrames += 1; };",
    recoverySource,
    "({recoverVideo,snapshot:()=>({backup,failed,generation,removed:sessionStorage.removed,readyFrames,pendingRecovery,parkedTime}),invalidate(){generation++;pendingRecovery?.abort?.();pendingRecovery=null;backup?.close();backup=null;failed=false;}});",
  ].join("\n");
  const recovered = vm.runInNewContext(script, sandbox);
  return {
    media, dom,
    idle(value) { scheduler.idle = value; },
    source: inputSource,
    initialParkedTime,
    decoded,
    get flushCalls() { return flushCalls; },
    get configured() { return configured; },
    get decoderClosed() { return decoderClosed; },
    snapshot: recovered.snapshot,
    invalidate: recovered.invalidate,
    recoverVideo: () => recovered.recoverVideo(media),
    frame: now => { for (const callback of scheduler.take()) callback(now); },
    async step(now = 0) {
      for (const callback of scheduler.take()) callback(now);
      await new Promise(resolve => setImmediate(resolve));
    },
    async settle() {
      await new Promise(resolve => setImmediate(resolve));
    },
    pendingFrames: () => scheduler.pending(),
  };
}

test("recoverVideo reads compressed samples through bounded windows", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120, 120], keyframes: [1]});
  const source = bufferSource(fixture.bytes);
  assert.equal(Object.hasOwn(source, "arrayBuffer"), false,
    "The range fixture intentionally has no whole-file arrayBuffer method.");
  const harness = createRecoveryHarness({bytes: fixture.bytes, rangeSource: source});
  await harness.recoverVideo();
  assert.equal(harness.pendingFrames(), 1);
  assert.deepEqual(harness.configured, {
    codec: "avc1.64001f",
    description: [...avcDescription],
    hardwareAcceleration: "prefer-software",
  });
  assert.equal(source.reads.filter(range => inMdatPayload(fixture, range)).length, 0,
    "Moov parsing and configuration must not read compressed samples.");

  await harness.step(0);
  const sampleReads = source.reads.filter(range => inMdatPayload(fixture, range));
  assert.equal(sampleReads.length, 1);
  assert.equal(sampleReads[0].length, fixture.payload.length);
  assert.ok(source.reads.every(range => range.length < fixture.bytes.length));
  assert.equal(harness.decoded.length, 3);
  assert.deepEqual(harness.decoded.map(chunk => chunk.type), ["key", "delta", "delta"]);
  assert.deepEqual(harness.decoded.map(chunk => chunk.timestamp), [0, 33333, 66667]);
  assert.deepEqual(harness.decoded.map(chunk => chunk.bytes), [
    [...fixture.payload.subarray(0, 120)],
    [...fixture.payload.subarray(120, 240)],
    [...fixture.payload.subarray(240, 360)],
  ]);
  assert.equal(harness.snapshot().failed, false);
  harness.invalidate();
  assert.equal(harness.decoderClosed, true);
  assert.equal(harness.pendingFrames(), 0);
});

test("recoverVideo stops cleanly when metadata reads are invalidated", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120]});
  let harness;
  const source = bufferSource(fixture.bytes, {
    before: range => {
      if (range.start === fixture.moov.start) harness.invalidate();
    },
  });
  harness = createRecoveryHarness({bytes: fixture.bytes, rangeSource: source});
  await harness.recoverVideo();
  await harness.settle();
  assert.equal(harness.snapshot().backup, null);
  assert.equal(harness.snapshot().failed, false);
  assert.equal(harness.snapshot().removed, 0);
  assert.equal(harness.decoded.length, 0);
  assert.equal(source.reads.length, 3);
  assert.equal(source.reads.filter(range => inMdatPayload(fixture, range)).length, 0);
});

test("recoverVideo cancels pending sample reads when the fallback is invalidated", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120]});
  let harness;
  let sampleHits = 0;
  const source = bufferSource(fixture.bytes, {
    before: range => {
      if (inMdatPayload(fixture, range)) {
        sampleHits += 1;
        harness.invalidate();
      }
    },
  });
  harness = createRecoveryHarness({bytes: fixture.bytes, rangeSource: source});
  await harness.recoverVideo();
  assert.equal(harness.pendingFrames(), 1);
  await harness.step(0);
  assert.equal(sampleHits, 1);
  assert.equal(harness.snapshot().backup, null);
  assert.equal(harness.snapshot().failed, false);
  assert.equal(harness.decoded.length, 0);
  assert.equal(harness.pendingFrames(), 0);
});

test("recoverVideo closes the decoder and marks failure on sample read errors", async () => {
  const fixture = buildFixture({sampleSizes: [120, 120]});
  const source = bufferSource(fixture.bytes, {
    fail: range => inMdatPayload(fixture, range),
  });
  const harness = createRecoveryHarness({bytes: fixture.bytes, rangeSource: source});
  await harness.recoverVideo();
  await harness.step(0);
  const snapshot = harness.snapshot();
  assert.ok(snapshot.backup);
  assert.equal(snapshot.failed, true);
  assert.equal(snapshot.removed, 1);
  assert.equal(harness.decoded.length, 0);
  assert.equal(harness.decoderClosed, true);
  assert.equal(harness.pendingFrames(), 0);
});

test("decoded frames reach canvas, pause without chasing the old clock, and close on cleanup", async () => {
  const fixture = buildFixture({sampleSizes:[8,8,8], keyframes:[1]});
  const harness = createRecoveryHarness({bytes:fixture.bytes, rangeSource:bufferSource(fixture.bytes)});
  await harness.recoverVideo();
  await harness.step(0);
  assert.equal(harness.dom.draws, 0);
  await harness.step(16);
  assert.equal(harness.dom.replaced, true);
  assert.equal(harness.dom.draws, 1);
  const {backup, readyFrames} = harness.snapshot();
  assert.equal(readyFrames, 1);
  assert.equal(backup.sample().frames, 1);
  backup.pause();
  assert.equal(harness.pendingFrames(), 0);
  backup.resume();
  await harness.step(60000);
  assert.equal(backup.sample().frames, 1);
  await harness.step(60034);
  assert.equal(backup.sample().frames, 2);
  assert.equal(backup.drops, 0);
  harness.invalidate();
  assert.equal(harness.dom.closed, harness.decoded.length);
  assert.equal(harness.pendingFrames(), 0);
});

function countPromises(run) {
  let count = 0;
  const hook = createHook({
    init(_id, type) { if (type === "PROMISE") count += 1; },
  }).enable();
  try { run(); } finally { hook.disable(); }
  return count;
}

test("recoverVideo feeds cached samples synchronously and avoids idle pump promises", async () => {
  const fixture = buildFixture({sampleSizes: Array(8).fill(8), keyframes: [1], delta: 30000});
  let releaseFlush;
  const flushGate = new Promise(resolve => { releaseFlush = resolve; });
  const harness = createRecoveryHarness({
    bytes: fixture.bytes,
    rangeSource: bufferSource(fixture.bytes),
    flushHook: () => flushGate,
  });

  await harness.recoverVideo();
  harness.frame(0);
  await harness.settle();
  assert.equal(harness.decoded.length, 6, "the first window miss drains cached samples in one resume");

  assert.equal(countPromises(() => harness.frame(1)), 0, "initial playback does not create a pump Promise");
  assert.equal(harness.decoded.length, 7, "the due frame is immediately replaced from cache");
  assert.equal(countPromises(() => harness.frame(2)), 0);
  assert.equal(harness.decoded.length, 7);
  const fullBufferCount = harness.decoded.length;
  assert.equal(countPromises(() => harness.frame(3)), 0, "a full frame buffer does not start pump work");
  assert.equal(harness.decoded.length, fullBufferCount);

  const flushTickPromises = countPromises(() => harness.frame(1001));
  assert.equal(harness.decoded.length, 8);
  assert.equal(harness.flushCalls, 1);
  assert.ok(flushTickPromises <= 1, "starting flush creates at most its own flush chain");
  assert.equal(countPromises(() => harness.frame(1003)), 0, "waiting on flush does not create pump Promises");
  assert.equal(countPromises(() => harness.frame(1004)), 0, "flush wait remains idle across rAF ticks");
  assert.equal(harness.flushCalls, 1);

  releaseFlush();
  await harness.settle();
  harness.frame(8001);
  assert.equal(countPromises(() => harness.frame(8002)), 0, "a loop restart drains cached samples synchronously");
  assert.equal(harness.decoded.length, 15);
  assert.equal(harness.decoded.length - harness.dom.closed, 6, "refill stops at the six-frame limit");
  assert.deepEqual(harness.decoded.map(chunk => chunk.timestamp), [
    0, 1000000, 2000000, 3000000, 4000000, 5000000, 6000000, 7000000,
    0, 1000000, 2000000, 3000000, 4000000, 5000000, 6000000,
  ]);
  assert.equal(harness.snapshot().failed, false);
  harness.invalidate();
});

test("committing a Blob frees transfer buffers without changing playback bytes", async () => {
  const start = source.indexOf("const publishMedia =");
  const commitStart = source.indexOf("const commitMedia =", start);
  const end = source.indexOf("\n  };", commitStart);
  assert.ok(start >= 0 && commitStart > start && end > commitStart);
  const commit = source.slice(start, end + 5);
  for (const mode of ["supported", "missing", "throws"]) {
    const chunks = [Uint8Array.of(1,2,3), Uint8Array.of(4,5)];
    if (mode !== "supported") {
      for (const chunk of chunks) chunk.buffer.transfer = mode === "missing" ? undefined : () => { throw Error("Unavailable"); };
    }
    let played;
    const run = vm.runInNewContext(`let mediaTransfer={chunks, received:5, expected:5, mime:"video/mp4"};
      let mediaUrl=null, sourceBlob=null;
      const window={}, STATE_KEY="state", installToken=1;
      ${commit}
      commitMedia();`, {
      chunks, Blob, URL:{createObjectURL(blob) { played = blob; return "blob:local"; }},
      syncMediaElement() {},
    });
    assert.equal(run, true);
    assert.deepEqual([...new Uint8Array(await played.arrayBuffer())], [1,2,3,4,5]);
    if (mode === "supported" && typeof ArrayBuffer.prototype.transfer === "function") {
      assert.ok(chunks.every(chunk => chunk.byteLength === 0));
    }
  }
});

test("a pending read pauses cleanly and resumes from the same sample", async () => {
  const fixture = buildFixture();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const rangeSource = bufferSource(fixture.bytes, {
    before: range => inMdatPayload(fixture, range) ? gate : undefined,
  });
  const h = createRecoveryHarness({bytes:fixture.bytes, rangeSource});
  await h.recoverVideo();
  h.frame(0);
  h.idle(true);
  h.snapshot().backup.pause();
  release();
  await h.settle();
  assert.equal(h.decoded.length, 0);
  assert.equal(h.pendingFrames(), 0);
  h.idle(false);
  h.snapshot().backup.resume();
  await h.step(1000);
  assert.deepEqual(h.decoded.map(x => x.timestamp), [0,33333]);
  assert.equal(rangeSource.reads.filter(r => inMdatPayload(fixture,r)).length, 1);
  h.invalidate();
});

for (const stale of [false,true]) {
  test("flush rejection affects only the current recovery, stale=" + stale, async () => {
    const fixture = buildFixture();
    let rejectFlush;
    const h = createRecoveryHarness({
      bytes:fixture.bytes, rangeSource:bufferSource(fixture.bytes),
      flushHook:() => new Promise((_,reject) => { rejectFlush = reject; }),
    });
    await h.recoverVideo();
    await h.step(0);
    assert.equal(h.flushCalls, 1);
    if (stale) h.invalidate();
    rejectFlush(new Error("flush failure"));
    await h.settle();
    assert.equal(h.snapshot().failed, !stale);
    assert.equal(h.snapshot().removed, stale ? 0 : 1);
    assert.equal(h.decoderClosed, true);
    assert.equal(h.dom.closed, h.decoded.length);
    assert.equal(h.pendingFrames(), 0);
  });
}

test("a rounded 30 fps deadline stays on the intended refresh without advancing a full millisecond", async () => {
  const fixture = buildFixture({sampleSizes:[8,8,8,8]});
  const h = createRecoveryHarness({bytes:fixture.bytes, rangeSource:bufferSource(fixture.bytes)});
  await h.recoverVideo();
  await h.step(0);
  h.frame(16.7);
  h.frame(49);
  assert.equal(h.dom.draws, 1);
  h.frame(50);
  assert.equal(h.dom.draws, 2);
  h.frame(66.7);
  assert.equal(h.dom.draws, 2);
  h.frame(83.3);
  assert.equal(h.dom.draws, 3);
  h.invalidate();
});

for (const count of [1,2]) {
  test("sparse loop holds the last frame for its full interval, count=" + count, async () => {
    const {bytes} = buildFixture({sampleSizes:Array(count).fill(8),delta:30000});
    const h = createRecoveryHarness({bytes,rangeSource:bufferSource(bytes)});
    await h.recoverVideo();
    for (const ms of [0,17,34,51,1015,1017,1034,2015,2017]) {
      await h.step(ms);
      assert.equal(h.dom.draws,ms < 17 ? 0 : 1 + Math.floor((ms-17)/1000));
    }
    assert.deepEqual(h.dom.painted,[0,count === 1 ? 0 : 1000000,0]);
    h.invalidate();
  });
}

test("parked compatibility playback resumes at the matching GOP and keeps its clock", async () => {
  const {bytes} = buildFixture({sampleSizes:Array(10).fill(8),keyframes:[1,5,9],delta:30000});
  const h = createRecoveryHarness({bytes,rangeSource:bufferSource(bytes),initialParkedTime:5.25});
  await h.recoverVideo();
  await h.step(0);
  await h.step(17);
  assert.equal(h.decoded[0].timestamp,4000000);
  assert.deepEqual(h.dom.painted,[5000000]);
  assert.equal(h.snapshot().backup.position(),5.25);
  assert.equal(h.snapshot().backup.drops,0);
  await h.step(767);
  assert.deepEqual(h.dom.painted,[5000000,6000000]);
  h.invalidate();
});

test("unavailable compatibility paths never pause the native player", async () => {
  const {bytes} = buildFixture();
  for (const options of [{mediaMime:"video/webm"},{decoder:false},{supported:false}]) {
    const h = createRecoveryHarness({bytes,rangeSource:bufferSource(bytes),...options});
    assert.equal(await h.recoverVideo(),false);
    assert.equal(h.dom.paused,0);
    assert.equal(h.pendingFrames(),0);
    assert.equal(h.snapshot().pendingRecovery,null);
    h.invalidate();
  }
});

test("variable-duration samples hold the final pose through the loop boundary", async () => {
  const {bytes} = buildFixture({sampleSizes:[8,8,8],delta:[3000,6000,21000]});
  const h = createRecoveryHarness({bytes,rangeSource:bufferSource(bytes)});
  await h.recoverVideo();
  for (const ms of [0,17,117,317,350,1015]) await h.step(ms);
  assert.deepEqual(h.dom.painted,[0,100000,300000]);
  await h.step(1017);
  assert.deepEqual(h.dom.painted,[0,100000,300000,0]);
  h.invalidate();
});
