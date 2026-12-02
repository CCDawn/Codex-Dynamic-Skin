// The macOS injector must tell "Codex is showing its sign-in screen" apart from
// every other reason the app shell cannot be found, so the launcher can give an
// actionable message instead of pointing at a log file.
//
// The in-page probe itself is covered by the identity test in
// injector-bootstrap.test.mjs. Here the resulting exit code is exercised end to
// end: the real injector runs against a fake loopback CDP endpoint (HTTP
// /json/list plus a hand-rolled WebSocket server) that shows exactly one kind
// of page.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const macosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const injectorPath = path.join(macosRoot, "scripts", "injector.mjs");

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function readFrame(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < offset + 2) return null;
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buffer.length < offset + 8) return null;
    const high = buffer.readUInt32BE(offset);
    const low = buffer.readUInt32BE(offset + 4);
    length = high * 2 ** 32 + low;
    offset += 8;
  }
  let mask = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    mask = buffer.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buffer.length < offset + length) return null;
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (mask) {
    for (let index = 0; index < payload.length; index += 1) {
      payload[index] ^= mask[index % 4];
    }
  }
  return { opcode, payload, rest: buffer.subarray(offset + length) };
}

function writeTextFrame(socket, text) {
  const payload = Buffer.from(text, "utf8");
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

// Serves one app:// page target and answers every Runtime.evaluate with the
// given probe result.
async function startFakeCdp(probe) {
  const targetId = "A1B2C3D4".repeat(4);
  const server = http.createServer((request, response) => {
    if (request.url !== "/json/list") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify([{
      type: "page",
      id: targetId,
      title: "ignored",
      url: "app://-/index.html",
      webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}/devtools/page/${targetId}`,
    }]));
  });
  server.on("upgrade", (request, socket, head) => {
    const accept = crypto.createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}${WS_GUID}`)
      .digest("base64");
    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"));
    let pending = head ?? Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      let frame;
      while ((frame = readFrame(pending))) {
        pending = frame.rest;
        // Answer the closing handshake like Chromium does; otherwise the
        // injector's socket lingers in CLOSING and keeps its event loop alive.
        if (frame.opcode === 0x8) {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
          continue;
        }
        if (frame.opcode !== 0x1) continue;
        const message = JSON.parse(frame.payload.toString("utf8"));
        if (typeof message.id !== "number") continue;
        writeTextFrame(socket, JSON.stringify({
          id: message.id,
          result: message.method === "Runtime.evaluate" ? { result: { value: probe } } : {},
        }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

// Async on purpose: the fake endpoint lives in this process, so a synchronous
// spawn would block the event loop and never answer the child.
function runVerifier(port, themeDir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [
      injectorPath, "--verify", "--port", String(port), "--theme-dir", themeDir, "--timeout-ms", "700",
    ], {
      // Keep the run offline: the compat profile fetch is not part of this test.
      env: { ...process.env, DREAMSKIN_COMPAT_PROFILE: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

test("--verify exits 3 only when the unreachable page is the sign-in screen", async (t) => {
  // Verification fails before any theme is read; the directory only has to exist.
  const themeDir = await fs.mkdtemp(path.join(os.tmpdir(), "dreamskin-sign-in-test."));
  const unreachable = {
    markers: { shell: false, sidebar: false, composer: false, main: false, generic: false },
    excludedPetSurface: false,
    codex: false,
  };
  const signInPage = await startFakeCdp({ ...unreachable, authGate: true });
  const otherPage = await startFakeCdp({ ...unreachable, authGate: false });
  t.after(async () => {
    signInPage.server.close();
    otherPage.server.close();
    await fs.rm(themeDir, { recursive: true, force: true });
  });

  const signIn = await runVerifier(signInPage.port, themeDir);
  assert.equal(signIn.status, 3, `${signIn.stdout}\n${signIn.stderr}`);
  assert.match(signIn.stderr, /No verified ChatGPT renderer on 127\.0\.0\.1:\d+/);
  assert.equal(signIn.stdout, "", "stdout stays a pure JSON channel");

  // Any other unreachable page keeps the generic failure code.
  const other = await runVerifier(otherPage.port, themeDir);
  assert.equal(other.status, 1, `${other.stdout}\n${other.stderr}`);
  assert.match(other.stderr, /No verified ChatGPT renderer on 127\.0\.0\.1:\d+/);
});
