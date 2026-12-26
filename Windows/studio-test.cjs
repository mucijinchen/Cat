// Exercise the actual studio routing, including deliveries queued by old frames.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const state={coat:'black',audio:true,volume:.7},sent=[],host=[];
let deliver,route;
const elements={};
const blank=()=>({dataset:{},previousElementSibling:{},classList:{toggle(){}},append(){},replaceChildren(){},
 replaceWith(next){elements.scene=next},contentWindow:{postMessage:m=>sent.push(m)}});
const context=vm.createContext({
 catHost:{send:(...m)=>host.push(m),receive:f=>deliver=f},
 chrome:{webview:{postMessage:v=>host.push(v)}},Option:class {},
 document:{body:blank(),querySelectorAll(){return []},getElementById:id=>elements[id]??=blank(),createElement:blank},
 addEventListener:(_,fn)=>route=(source,data)=>fn({source,data})
});
context.top=context.window=context;
vm.runInContext(fs.readFileSync('Windows/studio.js','utf8'),context);
deliver({state,animals:[{name:'cat',variants:[{title:'black',id:'black'}]}]});
for(let i=0;i<100;i++){
 deliver({page:'play'});
 const current=elements.scene.contentWindow;
 route(current,{loaded:'play'});
 assert.equal(sent.at(-1).blocked,false);
 route(current,{inside:true});assert.deepEqual(host.at(-1),['inside',true]);
 deliver({blocked:true});
 const count=host.length;
 route(current,{inside:true});route(current,{pcm:'pcm:1:late'});
 assert.equal(host.length,count);
 route(current,{pcm:'pcm:1:'});assert.equal(host.at(-1),'pcm:1:');
 deliver({page:'settings'});
 const afterSwitch=host.length;
 for(const m of [{inside:true},{pcm:'pcm:1:late'},{loaded:'play'}])route(current,m);
 assert.equal(host.length,afterSwitch);
 deliver({page:'joints'});
 const next=elements.scene.contentWindow;
 assert.notEqual(current,next);
 route(next,{loaded:'joints'});
 assert.equal(sent.at(-1).blocked,true);
 deliver({blocked:false});
 const restored=host.length;
 route(current,{inside:true});route(current,{pcm:'pcm:0:late'});route(current,{inside:false});
 assert.equal(host.length,restored);
 route(next,{inside:true});assert.deepEqual(host.at(-1),['inside',true]);
}
console.log('PASS 100 studio page cycles with delayed focus and audio messages');
