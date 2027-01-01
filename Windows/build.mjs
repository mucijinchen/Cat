import fs from 'node:fs';
import path from 'node:path';
import {execFileSync as run} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const cache=path.resolve('.build/windows'),root=path.join(cache,'nativeCat/Cat'),target=path.join(root,'web');
const py=process.platform==='win32'?'python':'python3';
const guard=(...args)=>run(py,['-B','Scripts/package_guard.py',...args],{stdio:['ignore','ignore','inherit']});
guard('inputs');
const zig=process.env.ZIG|| (fs.existsSync(path.join(cache,'zig/zig'))?path.join(cache,'zig/zig'):'zig');
const copy=(a,b)=>{fs.mkdirSync(path.dirname(b),{recursive:true});fs.copyFileSync(a,b)};
const save=(f,v)=>fs.writeFileSync(f,v),read=f=>fs.readFileSync(f,'utf8');
const digest=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
fs.mkdirSync(cache,{recursive:true});
const zip=path.join(cache,'webview.zip'),sdk=path.join(cache,'build/native/include');
if(!fs.existsSync(zip))run('curl',['-fLsS','--retry','3','https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg','-o',zip]);
assert.equal(digest(zip),'5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa');
run(py,['-c','import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2],["build/native/include/WebView2.h","build/native/x64/WebView2Loader.dll","LICENSE.txt"])',zip,cache]);
save(path.join(sdk,'EventToken.h'),'typedef struct EventRegistrationToken { INT64 value; } EventRegistrationToken;');
const ids=[...read(path.join(sdk,'WebView2.h')).matchAll(/MIDL_INTERFACE\("([\da-f-]+)"\)\s+(\w+)\s*:/ig)].map(([,id,name])=>{
 const [a,b,c,d,e]=id.split('-');
 return '__CRT_UUID_DECL('+name+','+[a,b,c,...(d+e).match(/../g)].map(n=>'0x'+n).join(',')+');'
});
save(path.join(sdk,'ids.h'),ids.join('\n'));
fs.rmSync(root,{recursive:true,force:true});fs.mkdirSync(target,{recursive:true});
copy(path.join(cache,'build/native/x64/WebView2Loader.dll'),path.join(root,'WebView2Loader.dll'));
copy(path.join(cache,'LICENSE.txt'),path.join(root,'WebView2-LICENSE.txt'));
import {resources} from './resources.mjs';
// The window and the native tray use the same PNG. Keep it independent of
// loose files in web/, including stale icons left by an older installation.
const icon=fs.readFileSync('Windows/icon.png');
const studio=read('Windows/studio.html');
const iconSrc='src="icon.png"';
assert.equal(studio.split(iconSrc).length,2,'Expected one studio icon');
save(path.join(target,'studio.html'),studio.replace(iconSrc,'src="data:image/png;base64,'+icon.toString('base64')+'"'));
for(const n of ['studio.js','studio.css','scene.js','classic.js','play.js','desktop-client.js','runtime.js','pcm.js','host.js','check.js'])
 copy('Windows/'+n,path.join(target,n));
const animals=[...read('Sources/PetModel.swift').matchAll(/PetModel\(title:"([^"]+)",scale:([.\d]+),variants:\[([^\]]+)\]/g)].map(([,name,k,list])=>({
 name,scale:Number(k),variants:[...list.matchAll(/\("([^"]+)","([^"]+)"\)/g)].map(([,id,title])=>({id,title}))
}));
assert.equal(animals.length,12);assert.equal(animals.flatMap(x=>x.variants).length,66);
const version=read('Resources/Info.plist').match(/<key>CFBundleShortVersionString<\/key>\s*<string>(\d+\.\d+\.\d+)<\/string>/)?.[1];
assert.ok(version,'Missing Cat release version');
save(path.join(target,'model.js'),'window.CatVersion='+JSON.stringify(version)+';\nwindow.CatModels='+JSON.stringify(animals)+';\n'+read('Windows/state.cjs').split('module.exports')[0]+'\nwindow.CatConfig={clean,tracker,defaults};');
save(path.join(cache,'pets.h'),'const wchar_t *coats[]={'+animals.flatMap(a=>a.variants.map(p=>'L"'+p.id+'"')).join(',')+'};\nvoid appendPets(HMENU parent,int current){\n'+animals.map((a,i)=>' {HMENU h=CreatePopupMenu();'+a.variants.map(p=>{const j=animals.flatMap(a=>a.variants).findIndex(b=>b.id===p.id);return 'AppendMenuW(h,current=='+j+'?MF_CHECKED:0,100+'+j+',L"'+p.title+'");'}).join('')+'AppendMenuW(parent,MF_POPUP,(UINT_PTR)h,L"'+a.name+'");}').join('\n')+'}');
for(const row of read('Vendor/Original/SHA256.txt').trim().split('\n')){
 const [hash,name]=row.trim().split(/\s+/);
 assert.equal(digest('Vendor/Original/'+name),hash);
 copy('Vendor/Original/'+name,path.join(target,name));
}
copy('Vendor/CatCursor/Resources/yarn.js',path.join(target,'yarn.js'));
copy('Vendor/CatCursor/LICENSE',path.join(root,'CatCursor-LICENSE.txt'));
for(const n of ['desktop','mixer','paws','bridge','desktopUI','sheet'])copy('Resources/'+n+'.js',path.join(target,n+'.js'));
// WebView2 has no Mac frame deadline worker. Keep its original local-only CSP.
const html=read('Resources/index.html').replace(' worker-src blob:;', '').replace('<canvas></canvas>','<canvas></canvas>\n<script src="runtime.js"></script><script src="pcm.js"></script>');
// Match the outer studio's color scheme before the first paint. Otherwise
// Chromium inserts a white backing between a dark host and its clear canvas.
// The inspector can display only its locally rendered marker bitmaps.
const scene=html.replace("default-src 'none';","default-src 'none'; img-src data:;").replace('<style>', '<meta name="color-scheme" content="light dark">\n<style>');
for(const [name,js] of Object.entries({desktop:['model','host','paws','bridge','desktopUI','check','desktop-client'],scene:['paws','bridge','sheet','play','classic','scene']}))
{
 // Keep the error handler first and the shared sound data separate. Bundle
 // the desktop code at build time so a cold WebView needs three local
 // reads, retaining defer order, local-only script CSP and the studio files.
 const page=(name==='desktop'?html.replace("default-src 'none';","default-src 'none'; connect-src https://api.github.com;"):scene)+js.map(n=>'<script src="'+n+'.js"></script>').join('\n');
 if(name!=='desktop'){save(path.join(target,name+'.html'),page);continue}
 const script=/<script src="([a-zA-Z0-9./-]+\.js)"><\/script>/g;
 const files=[...page.matchAll(script)].map(m=>m[1]);
 assert.equal(files.length,new Set(files).size);
 assert.equal(files[0],'runtime.js');
 assert.equal(files.at(-1),'desktop-client.js');
 assert.ok(files.includes('lib/sounds.js'));
 const chunks=files.filter(f=>f!=='runtime.js'&&f!=='lib/sounds.js').map(f=>{
   assert.ok(!f.includes('..')&&!f.startsWith('/'));
   return '// '+f+'\n'+read(path.join(target,f));
 });
 // A newline terminates trailing line comments and the semicolon keeps
 // neighboring IIFEs separate even for sources without a final semicolon.
 const bundle=`'use strict';\n`+chunks.join('\n;\n')+'\n';
 save(path.join(target,'desktop-client.js'),bundle);
 const doc=page.replace(script,'').trimEnd();
 assert.ok(!doc.includes('<script'));
 save(path.join(target,'desktop.html'),doc+'\n'+
   ['runtime.js','lib/sounds.js','desktop-client.js']
    .map(f=>'<script src="'+f+'" defer></script>').join('\n'));
}
save(path.join(root,'Exit Cat.cmd'),'@echo off\r\n"%~dp0Cat.exe" --quit\r\nif errorlevel 1 (\r\n  echo Cat could not exit. Check Cat.exe in Task Manager.\r\n  pause\r\n  exit /b 1\r\n)\r\n');
copy('Windows/README.md',path.join(root,'README.md'));
save(path.join(cache,'cat.res'),resources(icon,version,fs.readFileSync('Windows/first-frame.png')));
// Check the files needed to boot before creating a tray icon or an overlay.
// Paths are relative to Cat.exe, never to the caller's working directory.
const runtimeFiles=['WebView2Loader.dll',...fs.readdirSync(target,{recursive:true})
 .filter(f=>fs.statSync(path.join(target,f)).isFile()).map(f=>path.join('web',f))].sort();
save(path.join(cache,'runtime-files.h'),
 'constexpr struct { PCWSTR name; DWORD size; } requiredFiles[]={\n'+runtimeFiles.map(f=>
  '{L'+JSON.stringify(f.replaceAll('/','\\'))+','+fs.statSync(path.join(root,f)).size+'},').join('\n')+'\n};\n');
const env={...process.env,ZIG_GLOBAL_CACHE_DIR:path.join(cache,'cache'),ZIG_LOCAL_CACHE_DIR:path.join(cache,'local')};
const cmd=(...args)=>run(zig,args,{cwd:cache,env,stdio:'inherit'});
const compile=(source,binary,...flags)=>cmd('cc',...flags,'-target','x86_64-windows-gnu','-fno-exceptions','-fno-rtti','-fms-extensions','-std=c++17','-Ibuild/native/include','-I.','-Os','-s','-municode','-Wl,--subsystem,windows','../../Windows/'+source,'cat.res','-o',binary,'-luser32','-lgdi32','-lwindowscodecs','-lshell32','-lole32','-ladvapi32','-lwinmm','-lcrypt32','-lpsapi','-ldwmapi','-ldcomp','-lwtsapi32','-luuid','-lshlwapi');
compile('cat.cpp',path.join(root,'Cat.exe'));
if(process.argv.includes('--test-stall')){
 compile('stalled-host.cpp',path.join(cache,'StallTest.exe'));
 compile('cat.cpp',path.join(cache,'BootTest.exe'),'-DCAT_TEST_MISSING_CALLBACK');
}
fs.mkdirSync('dist',{recursive:true});
const out=path.resolve('dist/Cat-Windows-x64.zip');
const staged=path.join(cache,'Cat-Windows-x64.zip');
guard('package-windows',staged,path.dirname(root));
fs.renameSync(staged,out);
save(out+'.sha256',digest(out)+'  Cat-Windows-x64.zip\n');
console.log(digest(out),fs.statSync(out).size);
