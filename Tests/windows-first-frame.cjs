// Regenerate from the packaged renderer with Node and @napi-rs/canvas.
// Run from the repository root after node Windows/build.mjs.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {createCanvas,Path2D}=require('@napi-rs/canvas');
const read=file=>fs.readFileSync('.build/windows/nativeCat/Cat/web/'+file,'utf8');
const surface=()=>Object.assign(createCanvas(1,1),{style:{},cloneNode:surface,addEventListener(){}});
const canvas=surface(),dpr=4,point=400;
let frame,receive;
const doc={hidden:false,body:{append(){},addEventListener(){}},querySelector:()=>canvas,createElement:surface,addEventListener(){}};
const ctx=vm.createContext({document:doc,Path2D,console,innerWidth:800,innerHeight:800,devicePixelRatio:dpr,
  performance:{now:()=>1000},addEventListener(){},setInterval(){},clearTimeout(){},setTimeout(){},
  requestAnimationFrame:fn=>{frame=fn;return 1},cancelAnimationFrame(){},
  catHost:{send(){},receive:fn=>{receive=fn}}});
ctx.window=ctx;
for(const [,file] of read('desktop.html').matchAll(/<script src="([^"]+)"/g))vm.runInContext(read(file),ctx,{filename:file});
assert.equal(ctx.CatConfig.defaults.coat,'black');
receive({state:{...ctx.CatConfig.defaults,scale:.64,audio:false}});
receive({input:[point,point,'',0,0]});
frame(1000);
const [x,y]=vm.runInContext('[canvasX,canvasY]',ctx);
const z=96,im=surface();
im.width=im.height=z*dpr;
const c=im.getContext("2d");
const dx=(x-point+12)*dpr,dy=(y-point+80)*dpr;
c.drawImage(canvas,dx,dy);
// Keep every nontransparent pixel and the native anchor used by FirstPet.
assert.equal(canvas.width,640);
assert.equal(canvas.height,602);
function count(pic){
  const data=pic.getContext('2d').getImageData(0,0,pic.width,pic.height).data;
  let n=0;
  for(let i=3;i<data.length;i+=4)if(data[i])n++;
  return n;
}
assert(count(canvas)>25000&&count(im)===count(canvas));
fs.writeFileSync('Windows/first-frame.png',im.toBuffer('image/png'));
