'use strict';
// Small static linker for the single-object, freestanding ARM64 kernel driver.
// Input comes directly from our LLVM backend. No archive or external resolution.
function link(obj,expected){
  const u16=i=>obj.readUInt16LE(i),u32=i=>obj.readUInt32LE(i),u64=i=>Number(obj.readBigUInt64LE(i));
  const requireValid=v=>{if(!v)throw Error('Unsupported ARM64 kernel object. Install ld.lld for general linking.');};
  requireValid(obj.subarray(0,6).equals(Buffer.from([127,69,76,70,2,1]))&&u16(16)===1&&u16(18)===183&&u16(58)===64);
  const header=u64(40);
  const sections=Array.from({length:u16(60)},(_,index)=>{
    const p=header+64*index;
    return {index,type:u32(p+4),offset:u64(p+24),size:u64(p+32),link:u32(p+40),info:u32(p+44),align:u64(p+48),name:u32(p)};
  });
  const name=(s,i)=>{
    const start=s.offset+i,end=obj.indexOf(0,start);
    requireValid(i<s.size&&end>=start&&end<s.offset+s.size);return obj.toString('ascii',start,end);
  };
  const strings=sections[u16(62)];
  const text=sections.find(s=>name(strings,s.name)==='.text'),sym=sections.find(s=>s.type===2);
  requireValid(text&&sym&&text.size<1024*1024&&text.align<=4096&&text.offset+text.size<=obj.length);
  const code=Buffer.from(obj.subarray(text.offset,text.offset+text.size));
  const symbols=Array.from({length:sym.size/24},(_,i)=>{
    const p=sym.offset+24*i;
    return {name:name(sections[sym.link],u32(p)),section:u16(p+6),pos:u64(p+8)};
  });
  const entry=symbols.find(s=>s.name==='_start');
  requireValid(entry?.section===text.index&&entry.pos<code.length);
  let linked=0;
  for(const s of sections.filter(s=>s.info===text.index&&(s.type===4||s.type===9))){
    requireValid(s.type===4&&s.link===sym.index&&s.size%24===0);
    for(let i=s.offset;i<s.offset+s.size;i+=24){
      const off=u64(i),dest=symbols[u32(i+12)];
      requireValid(u32(i+8)===283&&dest?.name===expected&&dest.section===text.index&&u64(i+16)===0);
      const relative=dest.pos-off;
      requireValid(relative%4===0&&dest.pos<code.length&&code.readUInt32LE(off)>>>26===37);
      code.writeUInt32LE((0x94000000|(relative/4&0x3ffffff))>>>0,off);linked++;
    }
  }
  requireValid(linked===1);
  const start=4096,len=start+code.length,out=Buffer.alloc(len);
  const w16=(i,v)=>out.writeUInt16LE(v,i),w32=(i,v)=>out.writeUInt32LE(v,i),w64=(i,v)=>out.writeBigUInt64LE(BigInt(v),i);
  out.set([127,69,76,70,2,1,1]);w16(16,3);w16(18,183);w32(20,1);w64(24,start+entry.pos);w64(32,64);
  w16(52,64);w16(54,56);w16(56,2);w16(58,64);
  w32(64,1);w32(68,5);w64(96,len);w64(104,len);w64(112,65536);
  w32(120,0x6474e551);w32(124,6);w64(168,16);
  code.copy(out,start);return out;
}
module.exports={link};
