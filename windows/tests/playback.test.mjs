import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {loadTheme, darkCompanion, observeDecoder, publishPlayback} from "../scripts/injector.mjs";

test("Playback telemetry is bounded, sanitized and prefers an advancing session",async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"ds-status-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,"playback-status.json");
  const now = Date.now();
  const data = {width:1920,height:1080,bytes:42,fps:30,state:"playing",updatedAt:now};
  const session = fields => ({evaluate:async()=>({...data,...fields})});
  await publishPlayback([session({fps:-10}),session({state:"arbitrary"}),session({updatedAt:0})],dir);
  await assert.rejects(fs.stat(file),{code:"ENOENT"});
  const events = {};
  const player = {...session({sensitive:"never persist this"}),send:async()=>{},on:(name,fn)=>events[name]=fn};
  observeDecoder(player);
  events["Media.playerPropertiesChanged"]({playerId:"a",properties:[
    {name:"kTotalBytes",value:"0x2a"}, {name:"kResolution",value:"1920x1080"},
    {name:"kVideoDecoderName",value:"D3D11VideoDecoder"}]});
  await publishPlayback([session({state:"paused"}),player],dir);
  const get = async()=>JSON.parse(await fs.readFile(file,"utf8"));
  assert.deepEqual(await get(),{width:1920,height:1080,fps:30,state:"playing",updatedAt:now,decoder:"hardware",degraded:false});
  events["Media.playersDestroyed"]({playerIds:["a"]});
  await publishPlayback([player],dir);
  assert.equal((await get()).decoder,"native");
  assert.deepEqual(await fs.readdir(dir),["playback-status.json"]);
});

test("dark companion must be a validated local image associated with the exact artwork",async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"ds-pair-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const pairs = path.join(dir,"appearance-pairs"), active=path.join(dir,"active-theme");
  await fs.mkdir(pairs);
  await fs.mkdir(active);
  const bytes = await fs.readFile(new URL("../assets/blank.png",import.meta.url));
  const id = createHash("sha256").update(bytes).digest("hex");
  const file=path.join(pairs,id+".png");
  await fs.writeFile(path.join(active,"theme.json"),JSON.stringify({schemaVersion:1,id:"demo",name:"Demo",image:"wall.png"}));
  await fs.writeFile(path.join(active,"wall.png"),bytes);
  const load=()=>loadTheme(active,{preferencesPath:path.join(dir,"theme-preferences.json")});
  const plain=await load();
  assert.equal(await darkCompanion(dir,"../outside"),null);
  await fs.writeFile(file,"invalid");
  assert.equal(await darkCompanion(dir,id),null);
  await fs.writeFile(file,bytes);
  const paired=await load();
  assert.notEqual(plain.fingerprint,paired.fingerprint);
  assert.equal(paired.theme.darkCompanion,"data:image/png;base64,"+bytes.toString("base64"));
  await fs.unlink(file);
  assert.equal((await load()).fingerprint,plain.fingerprint);
});

test("battery switch only uses an existing matching 24 fps local proxy",async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"ds-battery-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const active = path.join(dir,"active-theme"),cache = path.join(dir,"media-cache");
  await fs.mkdir(active);
  await fs.mkdir(cache);
  const bytes = Buffer.alloc(512);
  bytes.write("ftyp",4,"ascii");
  const source = path.join(active,"loop.mp4");
  await fs.writeFile(source,bytes);
  await fs.writeFile(path.join(active,"theme.json"),JSON.stringify({
    schemaVersion:1,id:"custom",name:"Demo",image:"loop.mp4",media:{type:"video"}}));
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0,16);
  const proxy = path.join(cache,"local-"+hash+"-512-123-1920x1080-24fps.mp4");
  const load=async onBattery=>(await loadTheme(active,{
    preferencesPath:path.join(dir,"theme-preferences.json"),onBattery})).mediaPath;
  assert.equal(await load(true),source);
  const open = fs.open;
  let reads = 0;
  t.mock.method(fs, "open", async (file, ...args) => {
    const handle = await open(file, ...args);
    if (file === source) {
      const stream = handle.createReadStream.bind(handle);
      handle.createReadStream = options => { reads++; return stream(options); };
    }
    return handle;
  });
  await fs.writeFile(proxy.replace("-512-", "-513-"),bytes);
  assert.equal(await load(true),source);
  assert.equal(reads,0);
  await fs.writeFile(proxy,bytes);
  assert.equal(await load(true),proxy);
  assert.equal(await load(true),proxy);
  assert.equal(reads,1);
  const replacement = path.join(active, "replacement");
  await fs.writeFile(replacement,bytes);
  await fs.rename(replacement,source);
  assert.equal(await load(true),proxy);
  assert.equal(reads,2);
  assert.equal(await load(false),source);
  await fs.writeFile(proxy,"not a movie");
  assert.equal(await load(true),source);
  await fs.writeFile(proxy,bytes);
  bytes[27]=7;
  await fs.writeFile(source,bytes);
  assert.equal(await load(true),source);
});

test("stable playback skips one write but polls every tick and publishes changes immediately", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"ds-heartbeat-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  let polls = 0, state = "playing", now = Date.now();
  t.mock.method(Date,"now",() => now);
  const session = {evaluate:async () => {
    polls++;
    return {state,width:1920,height:1080,fps:30,updatedAt:now};
  }};
  const file = path.join(dir,"playback-status.json");
  const read = async () => JSON.parse(await fs.readFile(file,"utf8"));
  let last;
  const sample = async () => { last = await publishPlayback([session],dir,last); };
  await sample();
  now += 3400;
  await sample();
  assert.equal((await read()).updatedAt, now-3400);
  now += 3400;
  await sample();
  assert.equal((await read()).updatedAt, now);
  state = "paused";
  now += 100;
  await sample();
  assert.equal((await read()).state, "paused");
  await fs.unlink(file);
  await sample();
  assert.equal((await read()).state, "paused");
  assert.equal(polls, 5);
});
