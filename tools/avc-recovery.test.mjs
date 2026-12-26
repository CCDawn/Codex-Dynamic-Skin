import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

// Exercise the exact parser embedded in the CDP payload, without opening a
// browser or distributing a video. Build tiny synthetic ISO BMFF tables.
const source = await readFile(new URL("../runtime/renderer-inject.js",import.meta.url),"utf8");
const parser = source.slice(source.indexOf("const readAvcTrack ="),source.indexOf("let backup ="));
const read = vm.runInNewContext(parser+"\nreadAvcTrack",Object.create(null));
function word(...values) {
  const buffer=Buffer.alloc(values.length*4);
  values.forEach((n,i)=>buffer.writeUInt32BE(n,i*4));
  return buffer;
}
const box=(name,...items)=>{
  const content=Buffer.concat(items);
  return Buffer.concat([word(8+content.length),Buffer.from(name),content]);
};
function fixture({size=4,count=2,offset=8,repeat=2}={}) {
  const stbl=box("stbl",
    box("stsd",word(0,1),box("avc1",Buffer.alloc(78),box("avcC",Buffer.from([1,100,0,31,255,225,0])))),
    box("stsz",word(0,0,count,size,size)),
    box("stss",word(0,1,1)),
    box("stsc",word(0,1,1,2,1)),
    box("stco",word(0,1,offset)),
    box("stts",word(0,1,repeat,1000)));
  const file=Buffer.concat([box("mdat",Buffer.alloc(8)),
    box("moov",box("trak",box("mdia",box("hdlr",word(0,0,0x76696465)),
      box("mdhd",word(0,0,0,30000)),box("minf",stbl))))]);
  return Uint8Array.from(file).buffer;
}
test("AVC fallback retains timing, keyframes and software preference",()=>{
  const result=read(fixture());
  assert.equal(result.config.codec,"avc1.64001f");
  assert.equal(result.config.hardwareAcceleration,"prefer-software");
  assert.equal(result.samples[0].type,"key");
  assert.equal(result.samples[1].type,"delta");
  assert.equal(result.samples[1].timestamp,33333);
  assert.equal(result.samples[1].offset,12);
});
test("AVC fallback rejects truncated, oversized and out-of-mdat samples",()=>{
  for(const option of [{count:0xffffffff},{offset:7},{offset:12},{size:5},{repeat:3},{repeat:0}]){
    assert.throws(()=>read(fixture(option)));
  }
  const file=fixture();
  for(let i=0;i<file.byteLength;i++)assert.throws(()=>read(file.slice(0,i)));
});
