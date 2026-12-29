'use strict'
// Pure event wiring checks. The DOM stub supplies test dimensions only.
// Pixel positions and frame intervals must be checked by IntegrationCheck.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const read=f=>fs.readFileSync(f,'utf8')
const [original,models]=JSON.parse(read(process.argv[2]).trim().slice('muciClassic.configure(...'.length,-1))
const js=read('Resources/classic.js')
const groups=JSON.parse(JSON.stringify(vm.runInNewContext(read('Vendor/Original/coats.js').split('\n').find(l=>l.startsWith('const CatGroups'))+';CatGroups')))
const COATS=Object.fromEntries(models.flatMap((m,i)=>m.variants.map(v=>[v.id,{animal:Object.values(groups).flat()[i]}])))
const heights=[276,175,145,256,201,360,211,185,112,71]
function verify(reduced,width,h){
    const initialWidth=width
    const nodes={}, observers=[], signals=[], frames=new Map(), options=[]
    let eventID=0, height=h, scroll=0, total=heights.reduce((x,y)=>x+y,0)
    const find=id=>nodes[id]
    class Element{
        constructor(tag){Object.assign(this,{tag,children:[],attrs:{},style:{setProperty(k,v){this[k]=v}},classList:{toggle(){},add(){}},dataset:{},events:{}})}
        get id(){return this._id} set id(n){nodes[n]=this;this._id=n}
        get options(){return this.children}
        get clientWidth(){return this.id==='rail'?width:this.id==='moves'?width-68:0}
        get clientHeight(){return this.id==='side'?height:0}
        get scrollHeight(){return total}
        get scrollTop(){return scroll}
        set scrollTop(y){scroll=Math.min(total-height,Math.max(0,y))}
        scrollTo({left,top,behavior}){if(top!=null)this.scrollTop=top;if(left!=null)this.scrollLeft=left;this.behavior=behavior}
        getBoundingClientRect(){return {top:this.id==='side'?42:42+this.y-scroll}}
        get firstChild(){return this.children[0]}
        append(...items){this.children.push(...items)}
        add(e){this.append(e)}
        setAttribute(k,v){this.attrs[k]=String(v)}
        removeAttribute(k){delete this.attrs[k]}
        insertBefore(){}
        contains(t){return t?.y!=null}
        addEventListener(k,v){this.events[k]=v}
        querySelector(){return this.children.find(b=>b.attrs['aria-pressed']==='true')}
        replaceChildren(...x){this.children=x}
        matches(){return false}
        focus(){doc.activeElement=this;find('moves').onfocusin({target:this})}
        click(){if(!this.disabled)this.onclick?.({target:this})}
        getContext(){return {clearRect(){},setTransform(){}}}
        set innerHTML(html){
            if(this.id!=='classic')return
            for(const m of html.matchAll(/<(\w+) [^<>]*?\bid="([^"]+)"/g))new Element(m[1]).id=m[2]
            let i=0,y=0
            for(const m of html.matchAll(/<option value="([^"]*)"[^>]*>([^<]+)<\/option>/g)){
                find('sections').append({value:m[1],text:m[2]})
                if(m[1]){find(m[1]).y=y;y+=heights[i++];options.push(m[1])}
            }
            for(const m of html.matchAll(/<button value="(\w+)">([^<]+)<\/button>/g))
                find('mark').append(Object.assign(new Element('button'),{value:m[1],textContent:m[2]}))
            find('follow').append(new Element('button'),new Element('button'))
        }
    }
    const doc={getElementById:find,head:new Element('head'),body:new Element('body'),createElement:t=>new Element(t),addEventListener(){}}
    const globals={document:doc,Option:class{},ResizeObserver:class{constructor(fn){observers.push(fn)}observe(){}},CatGroups:groups,
        matchMedia:()=>({matches:false,addEventListener(){}}),devicePixelRatio:2,canvas:{remove(){}},ballCanvas:{remove(){}},
        requestAnimationFrame:f=>{frames.set(++eventID,f);return eventID},cancelAnimationFrame:k=>frames.delete(k),
        addEventListener(){},clearTimeout(){},performance,CatRig:{COATS},CatClips:{},PawPrints:{match:()=>''},sound:{set(){}},
        muciPostStatus:s=>signals.push(s),muciSettings(){},muciCoatStripe(){return false},muciCoatOutline(){return true},muciGalleryPose(){}}
    globals.window=globals
    vm.runInNewContext(js,globals,{filename:'classic.js'})
    const api=globals.muciClassic
    const order = reduced ? [1,10,15,11,6,14,0,2,3,4,5,7,8,9,12,13] : original.actions.map((_,i)=>i)
    let conf={...original,reduced,actionOrder:order}
    const update=edit=>{conf={...conf,...edit};api.configure(conf,models,update)}
    update({})
    const status={login:true,count:2,desktop:true,loginNote:'登录项等待批准',input:'已连接',audio:'已连接声音',recovery:'已保留备份'}
    api.system(status)
    assert.equal(find('login').checked,true)
    assert.equal(find('loginNote').textContent,status.loginNote)
    assert.equal(find('recoveryNote').textContent,status.recovery)
    assert.equal(find('inputState').textContent,status.input)
    assert.equal(find('audioState').textContent,status.audio)
    api.system({...status,desktop:false,loginNote:'',recovery:'',count:0})
    for(const id of ['inputState','audioState','loginNote','recoveryNote'])assert.equal(find(id).hidden,true)
    assert.equal(find('manageApps').disabled,true)
    observers.forEach(f=>f())
    const pages=()=>find('movePages').children.filter(b=>!b.hidden)
    const roll=find('rollOptions'), full=find('fullRoll')
    assert.equal(roll.children[0].children[0],find('react-scroll'))
    assert.equal(roll.children[1].children[0],full)
    assert.equal(full.disabled,false)
    full.checked=true; full.onchange(); assert.equal(conf.fullRoll,true)
    update({off:['scroll']})
    assert.equal(full.disabled,true);assert.equal(full.checked,true)
    update({off:[]})
    assert.equal(full.disabled,false);assert.equal(full.checked,true)
    full.checked=false;full.onchange();assert.equal(conf.fullRoll,false)
    function expectPage(i){
        const count=width>=560?6:4, n=width>=560?3:4, t=find('moves'), first=Math.min(16-count,i*count)
        assert.equal(pages().length,n)
        assert.equal(pages().filter(e=>e.attrs['aria-current']==='page').length,1)
        assert.equal(pages()[i].attrs['aria-current'],'page')
        assert.equal(find('prevMoves').disabled,i===0)
        assert.equal(find('nextMoves').disabled,i===n-1)
        assert.ok(Math.abs(t.scrollLeft-first*(t.clientWidth+8)/count)<.01)
    }
    expectPage(0)
    const rail=find('rail'), side=find('side'), menu=find('sections'), label=find('sectionName')
    const sel=id=>{menu.value=id;menu.onchange({target:menu});side.events.scroll();assert.equal(label.dataset.section,id);assert.equal(menu.selectedIndex,0)}
    assert.equal(options.length,10)
    for(const id of options.concat([...options].reverse()))sel(id)
    for(let j=0;j<3;j++)for(let y=0;y<=total;y+=3){
        side.scrollTop=y;side.events.scroll()
        const id=scroll>=total-height-1?'summary':options.filter(k=>find(k).y<=scroll+24).pop()
        assert.equal(label.dataset.section,id)
        assert.equal(label.textContent,menu.options.find(o=>o.value===id).text)
        assert.equal(menu.attrs['aria-label'],'设置目录，当前为'+label.textContent)
    }
    sel('inputCard');sel('systemCard');sel('summary');sel('petCard')
    for(let j=0;j<2;j++){
        for(let i=0;i<pages().length;i++){pages()[i].click();expectPage(i)}
        for(let i=pages().length-2;i>=0;i--){find('prevMoves').click();expectPage(i)}
        for(let i=1;i<pages().length;i++){find('nextMoves').click();expectPage(i)}
        width=width>=560?452:590;observers.forEach(f=>f());expectPage(pages().length-1)
        pages()[0].click();expectPage(0)
    }
    const wheel=d=>rail.events.wheel({deltaX:d,deltaY:0,preventDefault(){}})
    wheel(35);wheel(30);wheel(28);expectPage(1)
    wheel(-31);expectPage(0)
    const track=find('moves')
    for(const key of ['End','Home']){
        track.onkeydown({target:track.children[3],key,preventDefault(){}})
        expectPage(key==='End'?pages().length-1:0)
    }
    for(let i=0;i<16;i++){
        track.children[i].focus()
        track.children[i].click();assert.equal(signals.at(-1),'select '+order[i])
        api.playback({action:order[i],elapsed:0,playing:false,rate:1,direction:5,joints:false,endHold:0})
        assert.equal(track.children[i].attrs['aria-pressed'],'true')
        assert.equal(track.children.filter(b=>b.attrs['aria-pressed']==='true').length,1)
        const n=width>=560?6:4
        assert.ok(i>=track.scrollLeft*n/(track.clientWidth+8)-.001 && i<track.scrollLeft*n/(track.clientWidth+8)+n-.001)
    }
    pages()[0].click()
    width=width>=560?452:590;observers.forEach(f=>f());expectPage(0)
    width=initialWidth;observers.forEach(f=>f());expectPage(0)
    for(let i=0;i<128;i++){const dest=i*5%pages().length;pages()[dest].click();expectPage(dest)}
    const slide=val=>{const v=find('volume');v.value=val;v.oninput();v.onchange()}
    const toggle=checked=>find('audio').onchange({target:{checked}})
    for(let i=0;i<=100;i++){
        toggle(true);slide(i/100)
        assert.equal(conf.volume,i/100)
        assert.equal(find('meow').disabled,!i)
        toggle(false)
        for(const key of ['volume','meow','purr'])assert.equal(find(key).disabled,true)
        slide(.17);assert.equal(find('volumeOut').value,i+'%')
        toggle(true)
        assert.equal(find('volume').disabled,false)
        assert.equal(conf.volume,i/100)
        assert.equal(find('purr').disabled,!i)
    }
    find('volume').value=.42;find('volume').oninput();toggle(false);assert.equal(conf.volume,.42)
    assert.equal(conf.audio,false);assert.equal(frames.size,0)
    update({size:60,distance:37});find('resetInteraction').click();assert.equal(signals.at(-1),'resetInteraction')
    find('resetScene').click();assert.equal(signals.at(-1),'resetScene')
    find('preset').click();assert.equal(conf.size,48);assert.equal(conf.distance,37);assert.equal(conf.volume,.42)
    // Simulate a host returning previous values after pointer-up and
    // during a second slider drag. Newer acknowledged values always win.
    const host={...conf,rangeRevision:0,audio:true,volume:.61,size:48}
    const echo=(rev,values)=>api.configure({...host,rangeRevision:rev,...values},models,update)
    echo(0,{})
    const drag=(id,n)=>{
        const c=find(id);c.onpointerdown?.();c.value=String(n);c.oninput();c.onchange()
        return Number(signals.at(-1).split(' ')[1])
    }
    const first=drag('volume',.12), second=drag('volume',.85), final=drag('size',60)
    assert.ok(first===1 && second===2 && final===3)
    echo(first,{volume:.12})
    assert.equal(Number(find('volume').value),.85)
    assert.equal(Number(find('size').value),60)
    echo(second,{volume:.85})
    assert.equal(Number(find('size').value),60)
    echo(final,{volume:.85,size:60})
    echo(first,{volume:.12,size:48})
    assert.equal(Number(find('volume').value),.85)
    assert.equal(Number(find('size').value),60)
    echo(final,{volume:.61,size:48})
    assert.equal(Number(find('volume').value),.61)
    assert.equal(Number(find('size').value),48)
    console.log('PASS',reduced?'reduce':'normal',width,h,'10 sections, 16 actions, 101 volume levels, three reset intents, roll pair, stale echoes')
}
for(const r of [true,false])for(const [w,h] of [[590,603],[452,492],[559,490],[560,620]])verify(r,w,h)
