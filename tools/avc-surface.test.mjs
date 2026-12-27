import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../runtime/renderer-inject.js", import.meta.url), "utf8");
const factory = source.slice(source.indexOf("const createRecoverySurface ="), source.indexOf("const recoverVideo ="));

function setup(failure) {
  let now = 0, stopped = 0, aborted = 0, ready = null;
  const written = [], painted = [];
  const writer = {
    desiredSize: 1,
    async abort() { aborted++; },
    async write(frame) {
      if (failure === "write") throw Error("Closed");
      written.push(frame);
    }
  };
  class Track {
    readyState = "live";
    writable = {getWriter: () => writer};
    stop() { stopped++; }
  }
  const create = vm.runInNewContext(factory + "\ncreateRecoverySurface", {
    MEDIA_STALL_MS: 10000,
    performance: {now: () => now},
    MediaStreamTrackGenerator: failure === "unsupported" ? undefined : Track,
    MediaStream: class {},
    document: {createElement(tag) {
      return {
        tag,
        setAttribute() {},
        getVideoPlaybackQuality: () => ({totalVideoFrames:0, droppedVideoFrames:0}),
        async play() { if (failure === "play") throw Error("Blocked"); },
        getContext() { return {canvas:this, drawImage(...args) { painted.push(args); }}; },
      };
    }},
  });
  const surface = create(element => { ready = element; });
  const frame = {displayWidth:1920, displayHeight:1080, clone() { return this; }, close() {}};
  const draw = (previous, elapsed = 1100) => { now += elapsed; return surface.draw(frame, previous); };
  return {draw, frame, checkStartup:surface.checkStartup, sample:surface.sample, resume:surface.resetClock, advance(ms) { now += ms; }, written, painted, writer, close:surface.close,
    state:() => ({ready, stopped, aborted})};
}

test("recovery uses the video compositor and releases the stream on cleanup", () => {
  const h = setup();
  const video = h.draw();
  assert.equal(video.tag, "video");
  assert.ok(video.muted && video.playsInline && video.srcObject);
  assert.equal(h.state().ready, null);
  video.onloadeddata();
  assert.equal(h.state().ready, video);
  assert.equal(h.draw(video), video);
  assert.deepEqual(h.written, [h.frame,h.frame]);
  assert.equal(h.painted.length, 0);
  h.close();
  h.close();
  assert.equal(video.srcObject, null);
  assert.deepEqual(h.state(), {ready:video, stopped:1, aborted:1});
});

for (const reason of ["unsupported", "play", "write", "stall", "backpressure"]) {
  test("full-size canvas survives " + reason, async () => {
    const h = setup(reason);
    let element = h.draw();
    await Promise.resolve();
    if (reason === "backpressure") h.writer.desiredSize = 0;
    for (let i = 0; i < 12; i++) element = h.draw(element);
    assert.equal(element.tag, "canvas");
    assert.equal(h.state().ready, element);
    assert.deepEqual([element.width,element.height], [1920,1080]);
    assert.deepEqual(h.painted.at(-1), [h.frame,0,0,1920,1080]);
    assert.equal(h.draw(element), element);
    h.close();
    assert.equal(h.state().stopped, reason === "unsupported" ? 0 : 1);
  });
}

test("queued frames are not presentations and canvas handover keeps counters", () => {
  const h = setup();
  const video = h.draw();
  assert.equal(h.sample().frames, 0);
  assert.equal(h.draw(video), video);
  assert.equal(h.sample().frames, 0);
  video.getVideoPlaybackQuality = () => ({totalVideoFrames:10, droppedVideoFrames:2});
  assert.equal(h.sample().frames, 8);
  h.writer.desiredSize = 0;
  assert.equal(h.draw(video), video);
  assert.equal(h.sample().frames, 8);
  const canvas = h.draw(video, 10001);
  assert.equal(canvas.tag, "canvas");
  assert.equal(h.sample().frames, 9);
  assert.equal(h.sample().drops, 2);
  h.draw(canvas);
  assert.equal(h.sample().frames, 10);
  h.close();
});

test("a sparse stalled stream falls back but time spent paused does not count", () => {
  const h = setup();
  const video = h.draw();
  h.advance(16000);
  h.resume();
  assert.equal(h.draw(video, 50), video);
  assert.equal(h.draw(video, 3100).tag, "canvas");
  assert.equal(h.sample().frames, 1);
  h.close();
});

test("startup rescues the first frame without waiting for the next timestamp", () => {
  const h = setup();
  let retainedClosed = 0;
  let copies = 0;
  h.frame.clone = () => {
    const id = ++copies;
    return {...h.frame, close() { if (id === 1) retainedClosed++; }};
  };
  const video = h.draw();
  h.advance(1800);
  assert.equal(h.checkStartup(video), undefined);
  assert.equal(retainedClosed, 0);
  h.advance(300);
  assert.equal(h.checkStartup(video).tag, "canvas");
  assert.equal(h.sample().frames, 1);
  assert.equal(h.painted.length, 1);
  h.close();
  assert.equal(retainedClosed, 1);
});

test("transient writer pressure recovers even when the next source frame is far away", () => {
  const h = setup();
  const video = h.draw();
  video.getVideoPlaybackQuality = () => ({totalVideoFrames:1, droppedVideoFrames:0});
  assert.equal(h.sample().frames,1);
  h.writer.desiredSize = 0;
  assert.equal(h.draw(video,16),video);
  assert.equal(h.written.length,1);
  h.writer.desiredSize = 1;
  h.advance(16);
  assert.equal(h.checkStartup(video),video);
  assert.equal(h.written.length,2);
  assert.equal(h.state().stopped,0);
  assert.equal(h.painted.length,0);
  h.close();
});
