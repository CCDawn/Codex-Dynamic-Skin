import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

// Exercise the exact parser embedded in the CDP payload, without opening a
// browser or distributing a video. Build tiny synthetic ISO BMFF tables.
const source = await readFile(new URL("../runtime/renderer-inject.js",import.meta.url),"utf8");
const parser = source.slice(source.indexOf("const readAvcTrack ="), source.indexOf("const AVC_MAX_MOOV_BYTES ="));
const read = vm.runInNewContext(parser+";\nreadAvcTrack",Object.create(null));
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
function tableBox(name,header,values) {
  const buffer=Buffer.alloc((header.length+values.length)*4);
  header.forEach((n,i)=>buffer.writeUInt32BE(n>>>0,i*4));
  values.forEach((n,i)=>buffer.writeUInt32BE(n>>>0,(header.length+i)*4));
  return box(name,buffer);
}
// mdat is the first top-level box, so its payload spans [8, 8 + mdatSize) and
// every chunk offset in stco is an absolute file offset into that range.
function trackFile({
  mdatSize=8,
  sizes=[4,4],
  chunkOffsets=[8],
  stscEntries=[[1,sizes.length,1]],
  sttsEntries=[[sizes.length,1000]],
  cttsEntries=null,
  cttsVersion=0,
  syncSamples=[1],
  timescale=30000,
  mdhdVersion=0,
  emptyHeader=false,
  duplicateCtts=false,
  sampleSize=0,
  sampleCount=sizes.length,
}={}) {
  const stbl=box("stbl",
    box("stsd",word(0,1),box("avc1",Buffer.alloc(78),box("avcC",Buffer.from([1,100,0,31,255,225,0])))),
    tableBox("stsz",[0,sampleSize,sampleCount],sizes),
    ...(syncSamples===null?[]:[tableBox("stss",[0,syncSamples.length],syncSamples)]),
    tableBox("stsc",[0,stscEntries.length],stscEntries.flat()),
    tableBox("stco",[0,chunkOffsets.length],chunkOffsets),
    tableBox("stts",[0,sttsEntries.length],sttsEntries.flat()),
    ...(duplicateCtts?[tableBox("ctts",[0,1],[sizes.length,0])]:[]),
    ...(cttsEntries?[tableBox("ctts",[cttsVersion<<24,cttsEntries.length],cttsEntries.flat())]:[]));
  const moov=box("moov",box("trak",box("mdia",box("hdlr",word(0,0,0x76696465)),
    box("mdhd",emptyHeader?Buffer.alloc(0):mdhdVersion===1?word(0x01000000,0,0,0,0,timescale):word(0,0,0,timescale)),box("minf",stbl))));
  return Uint8Array.from(Buffer.concat([box("mdat",Buffer.alloc(mdatSize)),moov])).buffer;
}
function rejects(label,options) {
  const file=trackFile(options);
  try{read(file);}catch{return;}
  assert.fail(`expected rejection: ${label}`);
}
test("AVC fallback retains timing, keyframes and software preference",()=>{
  const result=read(fixture());
  assert.equal(result.config.codec,"avc1.64001f");
  assert.equal(result.config.hardwareAcceleration,"prefer-software");
  assert.deepEqual([...result.config.description],[1,100,0,31,255,225,0]);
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
test("AVC fallback applies unsigned ctts offsets to B-frame presentation times",()=>{
  const result=read(trackFile({mdatSize:16,sizes:[4,4,4,4],sttsEntries:[[4,1000]],
    cttsEntries:[[1,1000],[1,3000],[2,0]]}));
  assert.deepEqual(Array.from(result.samples,s=>s.timestamp),[33333,133333,66667,100000]);
  assert.deepEqual(Array.from(result.samples,s=>s.offset),[8,12,16,20]);
  assert.deepEqual(Array.from(result.samples,s=>s.type),["key","delta","delta","delta"]);
});
test("AVC fallback reads version 1 ctts offsets as signed",()=>{
  const result=read(trackFile({mdatSize:16,sizes:[4,4,4,4],sttsEntries:[[4,1000]],cttsVersion:1,
    cttsEntries:[[1,0],[1,2000],[2,-1000]]}));
  assert.deepEqual(Array.from(result.samples,s=>s.timestamp),[0,100000,33333,66667]);
  assert.deepEqual(Array.from(result.samples,s=>s.type),["key","delta","delta","delta"]);
});
test("AVC fallback keeps version 0 ctts offsets unsigned above 2^31",()=>{
  const result=read(trackFile({mdatSize:8,sizes:[4,4],timescale:0x80000000,sttsEntries:[[2,0x40000000]],
    cttsEntries:[[1,0x80000000],[1,0]]}));
  assert.deepEqual(Array.from(result.samples,s=>s.timestamp),[1000000,500000]);
});
test("AVC fallback maps samples across multiple chunks and stsc groups",()=>{
  const result=read(trackFile({mdatSize:64,sizes:[10,6,8,12,4],chunkOffsets:[10,38,62],
    stscEntries:[[1,2,1],[3,1,1]],sttsEntries:[[3,1000],[2,500]],syncSamples:[1,4]}));
  assert.deepEqual(Array.from(result.samples,s=>s.offset),[10,20,38,46,62]);
  assert.deepEqual(Array.from(result.samples,s=>s.size),[10,6,8,12,4]);
  assert.deepEqual(Array.from(result.samples,s=>s.timestamp),[0,33333,66667,100000,116667]);
  assert.deepEqual(Array.from(result.samples,s=>s.type),["key","delta","delta","key","delta"]);
});
test("AVC fallback reads the 64-bit mdhd header for version 1 timescales",()=>{
  const result=read(trackFile({sizes:[4,4],mdhdVersion:1,timescale:1000}));
  assert.deepEqual(Array.from(result.samples,s=>s.timestamp),[0,1000000]);
});
test("AVC fallback treats a track without stss as all sync samples",()=>{
  const result=read(trackFile({syncSamples:null}));
  assert.deepEqual(Array.from(result.samples,s=>s.type),["key","key"]);
});
test("AVC fallback accepts exact mdat and two-hour boundaries",()=>{
  const result=read(trackFile({sizes:[8],mdatSize:8,sttsEntries:[[1,216000000]]}));
  assert.equal(result.samples.length,1);
  assert.equal(result.samples[0].offset,8);
  assert.equal(result.samples[0].size,8);
  assert.equal(result.samples[0].timestamp,0);
});
test("AVC fallback rejects chunk and sample ranges outside mdat",()=>{
  const cases={
    "sample crosses mdat end by one byte":{mdatSize:7,sizes:[4,4]},
    "single sample larger than mdat":{mdatSize:8,sizes:[9]},
    "chunk starts before mdat":{mdatSize:8,sizes:[4],chunkOffsets:[7]},
    "chunk starts at mdat end":{mdatSize:8,sizes:[4],chunkOffsets:[16]},
    "second chunk outside mdat":{mdatSize:8,sizes:[4,4],chunkOffsets:[8,16],stscEntries:[[1,1,1]]},
    "max u32 offset":{mdatSize:8,sizes:[4],chunkOffsets:[0xffffffff]},
    "offset plus size passes u32":{mdatSize:8,sizes:[4],chunkOffsets:[0xfffffffc]},
  };
  for(const [label,options] of Object.entries(cases))rejects(label,options);
  const exact=read(trackFile({mdatSize:8,sizes:[4,4],chunkOffsets:[8,12],stscEntries:[[1,1,1]]}));
  assert.equal(exact.samples.length,2);
});
test("AVC fallback rejects malformed and out-of-range track tables",()=>{
  const cases={
    "truncated mdhd":{emptyHeader:true},
    "sync sample past end":{syncSamples:[1,5]},
    "duplicate sync sample":{syncSamples:[1,1]},
    "stsc does not start at first chunk":{stscEntries:[[2,2,1]]},
    "unreachable stsc group":{stscEntries:[[1,2,1],[2,1,2]]},
    "duplicate ctts":{duplicateCtts:true,cttsEntries:[[2,0]]},
    "unsupported ctts version":{cttsVersion:2,cttsEntries:[[2,0]]},
    "stsz contains excess entries":{sizes:[4,4,4],sampleCount:2,stscEntries:[[1,2,1]],sttsEntries:[[2,1000]]},
    "zero timescale":{timescale:0},
    "zero sample count":{sizes:[4,4],sampleCount:0},
    "fixed stsz sample size":{sizes:[4,4],sampleSize:4},
    "zero sample size":{sizes:[4,0]},
    "stsz count over sample limit":{sizes:Array(216001).fill(4),mdatSize:8},
    "stsz entries shorter than count":{sizes:[4,4],sampleCount:3},
    "zero stts duration":{sttsEntries:[[2,0]]},
    "stts shorter than sample count":{sttsEntries:[[1,1000]]},
    "duration over two hours":{sizes:[4],sttsEntries:[[1,216000001]]},
    "ctts shorter than sample count":{sizes:[4,4,4,4],mdatSize:16,cttsEntries:[[2,0]]},
    "ctts longer than sample count":{sizes:[4,4],cttsEntries:[[3,0]]},
    "ctts zero repeat":{cttsEntries:[[0,0]]},
    "stsc zero samples per chunk":{stscEntries:[[1,0,1]]},
    "stsc description index other than one":{stscEntries:[[1,2,2]]},
    "stsc covers too few samples":{stscEntries:[[1,1,1]]},
    "stsc covers too many samples":{stscEntries:[[1,3,1]]},
    "stco chunk count over sample count":{sizes:[4,4],chunkOffsets:[8,12,16]},
    "empty stss":{syncSamples:[]},
    "stss skips the first sample":{syncSamples:[2]},
  };
  for(const [label,options] of Object.entries(cases))rejects(label,options);
});
