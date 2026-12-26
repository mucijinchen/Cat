// Win32 .res records are DWORD aligned. Use the supplied 256 px PNG directly.
const words=(...a)=>{const b=Buffer.alloc(a.length*2);a.forEach((n,i)=>b.writeUInt16LE(n,2*i));return b};
const dwords=(...a)=>{const b=Buffer.alloc(a.length*4);a.forEach((n,i)=>b.writeUInt32LE(n,4*i));return b};
const join=(...a)=>Buffer.concat(a);
const align=b=>join(b,Buffer.alloc((-b.length)&3));
const wide=s=>Buffer.from(s+'\0','utf16le');
function resource(type,id,data){
 return join(dwords(data.length,32),words(65535,type,65535,id),dwords(0),words(type?0x30:0,type?1033:0),dwords(0,0),align(data));
}
function block(key,value,...kids){
 const text=typeof value==='string',b=text?wide(value):value||Buffer.alloc(0);
 const record=join(align(join(words(0,b.length/(text?2:1),Number(text||!value)),wide(key))),b,...kids.map(align));
 record.writeUInt16LE(record.length);return record;
}
export function resources(png){
 const icon=join(words(0,1,1,0,0,1,32),dwords(png.length),words(1));
 const fields={ProductName:'Cat',FileDescription:'Cat Desktop',FileVersion:'1.9.7',ProductVersion:'1.9.7',OriginalFilename:'Cat.exe'};
 const fixed=dwords(0xfeef04bd,0x10000,0x10009,0x70000,0x10009,0x70000,63,0,0x40004,1,0,0,0);
 const version=block('VS_VERSION_INFO',fixed,
  block('StringFileInfo',null,block('040904B0',null,...Object.entries(fields).map(([k,v])=>block(k,v)))),
  block('VarFileInfo',null,block('Translation',words(1033,1200))));
 return join(resource(0,0,Buffer.alloc(0)),resource(3,1,png),resource(14,1,icon),resource(16,1,version));
}
