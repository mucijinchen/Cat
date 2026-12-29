// Shared interactive dashboard. It owns a separate renderer, never the
// desktop controller. Only the stage responds to pointer tracking.
(() => {
    'use strict';
    const api = window.muciClassic = {configure,suspend,layout,playback,restore,system,jump};
    const initial = {action:-1,elapsed:0,playing:false,rate:1,direction:5,joints:false,endHold:0};
    let clock=initial, origin=0;
    const $ = id=>document.getElementById(id);
    let state, models, save, group, buttons, selected, hovering;
    let suspended=false, raf, timeout;
    let cards=[];
    const C=()=>CatClips.clips;
    const sets=()=>Object.values(CatGroups);
    const species=id=>CatRig.COATS[id].animal || 'cat';
    const variants=key=>models.find(row=>species(row.variants[0].id)===key).variants;
    const wears=key=>selected===key ? state.coat : state.last[key] || variants(key)[0].id;
    const calm=()=>state.reduced || matchMedia('(prefers-reduced-motion: reduce)').matches;
    let showSide=true, panelWidth=300;
    function applyLayout(root) {
        root.style.setProperty('--panel',panelWidth+'px');
        root.dataset.side=String(showSide);
    }
    function layout(side,width,onlyPet=false,showControls=false) {
        const resized=side!==showSide || width!==panelWidth;
        if(showSide&&!side)remember();
        const appearing=!showSide && side;
        showSide=side; panelWidth=width;immersive=onlyPet;controls=showControls;
        if(!state)return;
        $('controls').checked=controls;
        $('immersive').checked=immersive;
        if(!resized)return;
        const root=$('classic');
        applyLayout(root);
        hovering=null;
        if(showSide){paintPets();syncInk();if(appearing)$('side').scrollTop=priorOffset}
        paintMoves();
        if(!root.matches(':hover')) interact(false);
        kick();
    }
    // Scroll one page at a time, with a shared end stop for wheel, keyboard
    // and arrow input. A trackpad's inertial tail stays on the chosen page.
    let first=0,count=4,step=0;
    // Pager, keyboard and DOM use positions. The transport and skeleton
    // use clip IDs. Convert only at the boundaries between the two.
    let order=[];
    const slot=id=>order.indexOf(id);
    const clipButton=id=>buttons[slot(id)];
    const pageCount=()=>Math.ceil(buttons.length/count);
    function pageTo(start,smooth=true) {
        const track=$('moves'), oldFirst=first, pages=pageCount();
        // The last wide page overlaps the previous one by two thumbnails.
        const page=start>=buttons.length-count ? pages-1 : Math.floor(Math.max(0,start)/count);
        first=Math.min(buttons.length-count,page*count);
        const animate=smooth && Math.abs(first-oldFirst)<=count && !calm();
        track.scrollTo({left:first*step,behavior:animate?'smooth':'instant'});
        for(const [i,b] of [...$('movePages').children].entries()){
            b.hidden=i>=pages;
            if(!b.hidden){
                b.setAttribute('aria-current',i===page?'page':'false');
                b.title='第 '+(i+1)+' 页，共 '+pages+' 页';
                b.setAttribute('aria-label',b.title);
            }else b.removeAttribute('aria-current');
        }
        $('prevMoves').disabled=first===0;
        $('nextMoves').disabled=first+count>=buttons.length;
        if (selected && first!==oldFirst) paintWindow();
        if(selected)remember();
        syncTile();
    }
    function fitRail() {
        const rail=$('rail'),track=$('moves');
        const oldCount=count, atEnd=first+count>=buttons.length;
        count=rail.clientWidth>=560?6:4;
        if(count!==oldCount){
            const focus=buttons.indexOf(document.activeElement);
            const visible=i=>i>=first && i<first+oldCount;
            const active=slot(clock.action);
            const keep=visible(focus)?focus:visible(active)?active:-1;
            first=atEnd?buttons.length-count:Math.floor(first/count)*count;
            if(keep>=0 && (keep<first||keep>=first+count))
                first=Math.floor(keep/count)*count;
        }
        step=(track.clientWidth+8)/count;
        track.style.setProperty('--tile',(step-8)+'px');
        pageTo(first,false);
        paintMoves();
    }
    function turn(forward) {
        pageTo(forward ? first+count : Math.floor((first-1)/count)*count);
    }
    function navigation() {
        const rail=$('rail'),track=$('moves');
        for(let i=0;i<Math.ceil(buttons.length/4);i++){
            const b=document.createElement('button');
            b.type='button';
            b.setAttribute('aria-controls','moves');
            b.onclick=()=>pageTo(i*count);
            $('movePages').append(b);
        }
        $('prevMoves').onclick=()=>turn(false);
        $('nextMoves').onclick=()=>turn(true);
        let travel=0, last=-Infinity, advanced=false;
        track.addEventListener('scroll',syncTile,{passive:true});
        rail.addEventListener('wheel',e=>{
            if (suspended || e.ctrlKey || e.metaKey) return;
            const dx=Math.abs(e.deltaX)>=Math.abs(e.deltaY)?e.deltaX:e.deltaY;
            if (!dx) return;
            e.preventDefault();
            const now=performance.now();
            if(now-last>175 || (dx*travel<0 && Math.abs(dx)>5)) { travel=0;advanced=false }
            last=now;
            if(advanced)return;
            travel+=dx*(e.deltaMode===1?16:e.deltaMode===2?track.clientWidth:1);
            if(Math.abs(travel)<24)return;
            advanced=true;
            turn(travel>0);
        },{passive:false});
        track.onkeydown=e=>{
            const current=buttons.indexOf(e.target);
            if(current<0)return;
            const dest={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:buttons.length-1}[e.key];
            if(!Number.isInteger(dest))return;
            e.preventDefault();
            buttons[dest]?.focus({preventScroll:true});
        };
        track.onfocusin=e=>{
            const i=buttons.indexOf(e.target);
            if(i>=0 && (i<first || i>=first+count))pageTo(Math.floor(i/count)*count,false);
        };
        fitRail();
    }
    // The range and its readout have independent fixed tracks. Keep
    // asynchronous settings replies from moving the thumb mid-drag.
    // While AppKit is applying a drag, an older snapshot can arrive after
    // pointer-up. Hold only the affected range(s) until their edit is echoed.
    let sentRevision=0, acceptedRevision=0;
    const sentRanges=new Map();
    function submitRanges(edit) {
        if (!Number.isSafeInteger(state.rangeRevision)) { save(edit); return; }
        const revision=++sentRevision;
        for (const [key,value] of Object.entries(edit)) sentRanges.set(key,{revision,value});
        muciPostStatus('range '+revision+' '+JSON.stringify(edit));
    }
    let sizing=false, sizeFrame, pendingSize;
    function showSize(size) {
        const label=Math.round(size*100/48)+'%';
        $('amount').textContent=$('summarySize').textContent=label;
        $('size').setAttribute('aria-valuetext',label);
        $('size').style.setProperty('--progress',((size-30)*100/75)+'%');
    }
    function commitSize() {
        sizeFrame=null;
        if (pendingSize == null) return;
        const size=pendingSize;
        pendingSize=null;
        submitRanges({size});
    }
    // Only the right column scrolls. Keep every range and checkbox mounted so
    // moving the thumb, changing a pet or receiving a native echo preserves focus.
    let immersive=false, controls=false;
    let priorOffset=0, locationKey='', movingHome=false;
    // Cache section positions, not screen rectangles. The title lives outside
    // the scrollport so changing it never changes a card's height or offset.
    let sections=[], chosen=null;
    function measureSections(){
        const side=$('side');
        if(!showSide || !side.clientHeight)return;
        const origin=side.getBoundingClientRect().top-side.scrollTop;
        sections=Array.from($('sections').options).slice(1).map(o=>({
            id:o.value, name:o.text, top:$(o.value).getBoundingClientRect().top-origin
        }));
        currentSection(side);
    }
    function currentSection(side){
        if(!sections.length)return;
        const y=Math.max(0,side.scrollTop), max=side.scrollHeight-side.clientHeight;
        // More than one target can share the last scroll offset. Respect an
        // explicit selection until the user actually scrolls away from it.
        if(chosen && Math.abs(chosen.y-y)>1)chosen=null;
        const active=(chosen && sections.find(s=>s.id===chosen.id)) ||
            (max>0 && y>=max-1 ? sections[sections.length-1] :
            sections.findLast(s=>s.top<=y+24)) || sections[0];
        const label=$('sectionName');
        if(label.dataset.section===active.id)return;
        label.dataset.section=active.id;
        label.textContent=active.name;
        $('sections').setAttribute('aria-label','设置目录，当前为'+active.name);
    }
    function remember(){
        if(!state || !showSide || !$('side')?.clientHeight || movingHome)return;
        const side=$('side');
        currentSection(side);
        priorOffset=Math.max(0,Math.min(side.scrollHeight-side.clientHeight,side.scrollTop));
        const key=[priorOffset,group,first].join(' ');
        if(locationKey!==key){locationKey=key;muciPostStatus('location '+key)}
    }
    function jump(id) {
        const side=$('side'), target=$(id);
        if(!side||!target||!side.contains(target))return;
        const y=side.scrollTop+target.getBoundingClientRect().top-side.getBoundingClientRect().top;
        side.scrollTo({top:y,behavior:'instant'});
        chosen={id,y:Math.max(0,side.scrollTop)};
        if(!sections.length)measureSections();
        remember();
    }
    function restore(offset,g,rail){
        if(!state)return;
        movingHome=true;
        if(g>=0 && g<sets().length && group!==g){group=g;showCards()}
        if(clock.action<0)pageTo(rail,false);
        priorOffset=offset;
        if(showSide)$('side').scrollTop=offset;
        movingHome=false;
        remember();
    }
    function system({login,count,desktop,loginNote,input,audio,recovery}) {
        if(typeof desktop==='boolean'){
            $('desktopRow').hidden=false;
            $('desktopFollow').checked=desktop;
            $('inputHint').textContent=desktop?'指针移出主页后，宠物会跟随指针。关闭主页仍可跟随，菜单栏可退出。':'桌面跟随已关闭，仍可在主页内试玩。菜单栏可以重新开启跟随。';
        }
        $('login').checked=login;
        for(const [id,text] of [['loginNote',loginNote],['inputState',desktop&&input],
                                ['audioState',desktop&&audio],['recoveryNote',recovery]]) {
            $(id).textContent=text||'';
            $(id).hidden=!text;
        }
        $('manageApps').disabled=!count;
        $('manageApps').textContent=count?'管理 ('+count+')':'管理';
    }
    function directory(){
        return '<nav id="jumpMenu" aria-label="设置导航">'+
            icon('M8 6h13M8 12h13M8 18h13M3 6h.3M3 12h.3M3 18h.3')+
            '<select aria-label="设置目录" aria-controls="side" id="sections">'+
            '<option value="" disabled selected>设置目录</option>'+
            [['petCard','选择宠物'],['cursorCard','光标与音效'],['playbackOptions','画面与播放'],['inkCard','光标细节'],['followCard','跟随方式'],['reactionCard','互动开关'],['restCard','休息与动作'],['systemCard','桌面与启动'],['inputCard','输入状态'],['summary','当前设置']].map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('')+
            '</select><span id="sectionName" aria-hidden="true"></span></nav>';
    }
    function generalHTML(){
        return [
            '<article id="systemCard"><h2>'+icon('M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M2 9h20M5 6.5h.5M9 6.5h.5')+'桌面与启动</h2>',
            '<div id="desktopRow" class="checks" hidden>'+check('desktopFollow','桌面跟随')+'</div>',
            '<div class="checks">'+check('login','登录时自动启动')+'</div><p id="loginNote" hidden></p>',
            '<div class="rule"></div><div class="checks"><span>在指定应用中暂停</span><button id="manageApps" disabled>管理</button></div>',
            '<button id="addApp">'+icon('M12 5v14M5 12h14')+'添加应用</button></article>',
            '<article id="inputCard"><h2>'+icon('M5 2v17l5-5 4 8 3-2-4-7h8z')+'输入状态</h2>',
            '<p id="inputHint">在窗口内试玩，指针移到窗口外可在桌面跟随。</p>',
            '<p id="inputState" hidden></p><p id="audioState" hidden></p><p id="recoveryNote" hidden></p></article>'
        ].join('');
    }
    const ranges={
        volume:['音效音量',0,1,.01,v=>Math.round(v*100)+'%'],
        distance:['跟随距离',0,60,1,v=>Math.round(v)+' pt'],
        speed:['跟随速度',.5,2,.05,v=>v.toFixed(2)+'×'],
        sensitivity:['摇晃灵敏度',.65,1.7,.05,v=>v.toFixed(2)+'×'],
        rest:['休息时间',.5,4,.1,v=>v.toFixed(1)+'×']
    };
    const inks=[['炭灰','#2B2B2E'],['红色','#D63C32'],['橙色','#E2711D'],['芥黄','#B98200'],
                ['绿色','#2E9150'],['蓝色','#1C7FC4'],['紫色','#7650C9'],['粉色','#D94A8C']];
    function icon(path) {
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
    }
    function check(id,title){
        return '<label><input id="'+id+'" type="checkbox">'+title+'</label>';
    }
    function range(id){
        const [label,lo,hi,step]=ranges[id];
        return '<label class="range">'+label+'<input type="range" id="'+id+'" min="'+lo+'" max="'+hi+'" step="'+step+'"><output for="'+id+'" id="'+id+'Out"></output></label>';
    }
    function controlsHTML() {
        return [
            range('volume'),
            '<div class="pair"><button id="meow">叫一声</button><button id="purr">呼噜</button></div>',
            '</article>',
            '<article id="playbackOptions"><h2>'+icon('M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 8.5l5.5 3.5-5.5 3.5z')+'画面与播放</h2>',
            '<div class="pair"><button id="resetScene" title="还原场景中的宠物、文档和毛线球，保留所有设置">'+icon('M4 10a8 8 0 1 1 2 8M4 4v6h6')+'重置场景</button>',
            '<button id="playAll" title="同时播放下方的全部动作缩略图">'+icon('M7 4l12 8-12 8z')+'全部播放</button></div>',
            '<label class="setting">动作朝向<span class="menu"><select id="direction"></select></span></label>',
            '<div class="checks">'+check('immersive','隐藏指针')+check('controls','显示播放控制')+'</div>',
            '</article>',
            '<article id="followCard"><h2>'+icon('M4 3v16l5-5 4 8 3-2-4-7h8zM12 3h6m-3 3h6')+'跟随方式</h2>',
            '<div class="segmented" id="follow" role="group" aria-label="跟随方式"><button>贴近光标</button><button>追随</button></div>',
            range('distance'),range('speed'),range('sensitivity'),'</article>',
            '<article id="reactionCard"><div class="checks"><h2>'+icon('M9 12V5a1.7 1.7 0 0 1 3.4 0v6-2a1.6 1.6 0 0 1 3.2 0v2a1.6 1.6 0 0 1 3.2 0v1a1.5 1.5 0 0 1 3 0v3c0 4-2 7-7 7-4 0-6-2-8-5l-2-3a1.7 1.7 0 0 1 2.5-2.1L9 14zM5 9a6 6 0 1 1 12-5')+'互动开关</h2><button id="enableActions">全部启用</button></div>',
            '<div id="reactions"></div><div class="rule"></div>',
            check('dragBall','普通拖动时带出临时毛线球'),'</article>',
            '<article id="restCard"><h2>'+icon('M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10zM18 3v6M15 6h6')+'休息与动作</h2>',
            range('rest'),'<div class="delay" id="delays"></div>',
            check('launchReaction','打开应用时短暂显示加载动作'),
            check('debug','显示点击点与落爪十字'),
            '<button id="resetInteraction" title="重置跟随方式、互动开关、休息与动作，保留宠物大小、光标和音效">重置跟随与互动</button></article>',
            '<article id="inkCard"><h2>'+icon('M11 3a9 9 0 1 0 0 18h2c4 0 1-3 1-5 0-3 7 1 7-5a9 9 0 0 0-10-8M7 10h.3M11 7h.3M16 9h.3M7 14h.3')+'光标细节</h2>',
            check('busyCursor','跟随系统忙碌光标'),'<div class="rule"></div>',
            '<div class="checks"><label>标记颜色<input type="color" id="customInk" aria-label="标记颜色"><span id="inkValue">自动</span></label><button id="autoInk">跟随毛色</button></div>',
            '<div id="swatches"></div><div class="pair" id="markPreviews"><canvas></canvas><canvas></canvas></div>',
            '<small id="inkHint"></small></article>',generalHTML()
        ].join('');
    }
    let pending = {}, scheduled, activeRange=null;
    function sendChanges(){
        if(scheduled)cancelAnimationFrame(scheduled);
        scheduled=0;
        if(Object.keys(pending).length){const edit=pending;pending={};submitRanges(edit)}
    }
    function showRange(id,value){
        const el=$(id), [title,lo,hi,step,format]=ranges[id];
        el.value=String(value);
        el.style.setProperty('--progress',((value-lo)/(hi-lo)*100)+'%');
        $(id+'Out').value=format(value);
        el.setAttribute('aria-valuetext',format(value));
        if(id==='rest'){
            const names=['坐下','趴下','入睡'];
            $('delays').innerHTML=[value,2.2*value,2.2*value+2.1*(1-.2775)].map((v,i)=>'<span>'+names[i]+' '+v.toFixed(1)+' 秒</span>').join('');
        }
    }
    function bindExtra(){
        $('sections').onchange=e=>{const dest=e.target.value;e.target.selectedIndex=0;jump(dest)};
        $('desktopFollow').onchange=e=>muciPostStatus(e.target.checked?'desktop on':'desktop off');
        $('login').onchange=e=>muciPostStatus(e.target.checked?'login on':'login off');
        $('addApp').onclick=()=>muciPostStatus('addApp');
        $('manageApps').onclick=()=>muciPostStatus('manageApps');
        $('side').addEventListener('scroll',remember,{passive:true});
        $('side').insertBefore($('inkCard'),$('followCard'));
        const offsets=new ResizeObserver(measureSections);
        offsets.observe($('side'));
        for(const o of $('sections').options)if(o.value)offsets.observe($(o.value));
        for(const [i,name] of state.headings.entries()) $('direction').add(new Option(name,String(i)));
        $('direction').value=String(clock.direction);
        $('direction').onchange=e=>muciPostStatus('direction '+e.target.value);
        for(const id of ['playAll','resetScene','resetInteraction','enableActions']) $(id).onclick=()=>muciPostStatus(id);
        for(const id of ['controls','immersive']) $(id).onchange=e=>muciPostStatus(id+(e.target.checked?' on':' off'));
        for(const id of ['busyCursor','launchReaction','debug','dragBall']) $(id).onchange=e=>save({[id]:e.target.checked});
        for(const [id,name] of state.reactionLabels){
            const label=document.createElement('label'),input=document.createElement('input');
            input.type='checkbox';input.id='react-'+id;
            input.onchange=()=>save({reaction:id,enabled:input.checked});
            label.append(input,name);
            if (id==='scroll') {
                const line=document.createElement('div'),other=document.createElement('label');
                const full=document.createElement('input');
                line.id='rollOptions'; line.className='checks';
                full.type='checkbox'; full.id='fullRoll';
                full.onchange=()=>{ if(!full.disabled)save({fullRoll:full.checked}) };
                other.title='开启后，即使系统启用了“减弱动态效果”，也会播放完整翻滚。';
                other.append(full,'始终完整翻滚');
                line.append(label,other);
                $('reactions').append(line);
            } else $('reactions').append(label);
        }
        for(const [i,b] of [...$('follow').children].entries())b.onclick=()=>save({chase:!!i});
        for (const id of Object.keys(ranges)){
            const el=$(id);
            el.onpointerdown=()=>{if(!el.disabled)activeRange=id};
            el.oninput=()=>{
                if(el.disabled){showRange(id,state[id]);return}
                pending[id]=Number(el.value);showRange(id,pending[id]);
                if(!scheduled)scheduled=requestAnimationFrame(sendChanges);
            };
            el.onchange=()=>{
                if(el.disabled){showRange(id,state[id]);return}
                pending[id]=+el.value;activeRange=null;sendChanges()
            };
            el.onpointerup=el.onpointercancel=el.onblur=()=>{if(activeRange===id){activeRange=null;sendChanges()}};
        }
        function sample(purr){
            if(!state.audio||state.volume<=0)return;
            CatRig.coat=state.coat;
            sound.set(true,state.volume,state.test);
            if(purr)sound.preview();else sound.meow(1);
        }
        $('meow').onclick=()=>sample(false);$('purr').onclick=()=>sample(true);
        const setInk=hex=>{ if(state.mark!=='system')save({ink:{[state.mark]:hex}}) };
        for(const [name,hex] of inks) {
            const b=document.createElement('button');b.title=name;b.setAttribute('aria-label',name);
            b.style.setProperty('--chip',hex);
            b.onclick=()=>setInk(hex);$('swatches').append(b);
        }
        $('autoInk').onclick=()=>setInk(null);
        $('customInk').oninput=e=>setInk(e.target.value.toUpperCase());
        const summary=$('summary'),details=$('details');
        function expand(on){details.hidden=!on;summary.setAttribute('aria-expanded',String(on))}
        summary.onclick=()=>expand(details.hidden);
        document.addEventListener('keydown',e=>{if(e.key==='Escape')expand(false)});
        document.addEventListener('pointerdown',e=>{if(!details.contains(e.target)&&!summary.contains(e.target))expand(false)},true);
        window.addEventListener('blur',()=>expand(false));
    }
    function syncInk(){
        const system=state.mark==='system',saved=state.ink?.[state.mark];
        $('customInk').disabled=system;
        $('autoInk').disabled=system || !saved;
        $('inkValue').textContent=saved||'自动';
        $('customInk').value=saved||PawPrints.match(state.coat);
        $('inkHint').textContent=system?'选择爪印或圆点后可调色':'实际大小 · 浅色和深色背景';
        [...$('swatches').children].forEach((b,i)=>{
            b.disabled=system;
            b.setAttribute('aria-pressed',saved?.toUpperCase()===inks[i][1]);
        });
        for(const canvas of $('markPreviews').children){
            const {w,h,g}=fit(canvas);
            if(!w||!h)continue;
            if(system){
                g.save();g.translate(w/2-6,h/2-9);
                g.fillStyle='#212121';g.strokeStyle='white';g.lineWidth=1.25;g.lineJoin='round';
                const arrow=new Path2D('M0 0v18l4-4 3.4 7 3.5-1.8-3.5-7H14Z');g.fill(arrow);g.stroke(arrow);g.restore()
            } else {
                const size=Math.max(16,25*Math.sqrt(state.size/75));
                muciPaintMark(g,state.coat,state.mark,saved,w/2,h/2+(state.mark==='paw'?size*.14:0),size,0)
            }
        }
    }
    function syncExtra(){
        $('controls').checked=controls;
        $('immersive').checked=immersive;
        $('immersive').disabled=state.paused;
        $('direction').value=String(clock.direction);
        for(const id of ['busyCursor','launchReaction','fullRoll','debug','dragBall']) $(id).checked=!!state[id];
        for(const id of Object.keys(ranges)) if(activeRange!==id && !(id in pending))showRange(id,state[id]);
        for(const [id] of state.reactionLabels) $('react-'+id).checked=!state.off.includes(id);
        $('volume').disabled=!state.audio;
        ['meow','purr'].forEach(id=>$(id).disabled=!state.audio||!state.volume);
        $('enableActions').disabled=!state.off.length;
        $('rest').disabled=state.off.includes('rest');
        $('delays').classList.toggle('muted',state.off.includes('rest'));
        $('dragBall').disabled=state.off.includes('drag');
        // Preserve the prior choice and the row width when scrolling is disabled.
        $('fullRoll').disabled=state.off.includes('scroll');
        [...$('follow').children].forEach((b,i)=>b.setAttribute('aria-pressed',!!i===state.chase));
        syncInk();
    }


    function mount() {
        const style=document.createElement('style');
        style.textContent=`
          :root{font:13px -apple-system,"Segoe UI","Microsoft YaHei UI",sans-serif;color-scheme:light dark;
            --fg:#262626;--muted:#797979;--bg:#f5f4f0;--card:#fff;--line:#00000012;--rail:#ededed;
            --accent:#ee792c;--on:#fff8f4;--ink:#e96d22}
          @media(prefers-color-scheme:dark){:root{--fg:#f4f4f4;--muted:#bdbdbd;--bg:#242523;--card:#2d2e30;--line:#ffffff1a;--rail:#48494b;--on:#463328;--ink:#ffad76}}
          *{box-sizing:border-box}body{margin:0;color:var(--fg)}
          #classic{display:grid;grid-template-columns:minmax(0,1fr) var(--panel);grid-template-rows:minmax(0,1fr);height:100vh;gap:14px;overflow:hidden;user-select:none;-webkit-user-select:none}
          #classic[data-side=false]{grid-template-columns:minmax(0,1fr)}
          [data-side=false] #inspector{display:none}
          /* The directory stays outside the scrollport. Menu jumps, tab focus
             and restoring offsets share exactly the same visible origin. */
          #inspector{display:grid;grid-template-rows:32px minmax(0,1fr);min-width:0;min-height:0;gap:10px}
          #jumpMenu{position:relative;min-width:0}
          #sections{width:100%;height:100%;border-radius:9px;font-weight:600;padding:0 34px 0 39px;background:var(--on);color:var(--ink)}
          #sectionName{position:absolute;inset:0 34px 0 106px;display:flex;align-items:center;gap:12px;pointer-events:none;color:var(--fg);font-size:13px;white-space:nowrap}
          #sectionName:before{content:'';height:14px;width:1px;background:currentColor;opacity:.18}
          #sections:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
          #jumpMenu svg{position:absolute;top:8px;left:15px;pointer-events:none;width:16px;height:16px;fill:none;stroke:var(--ink);stroke-linecap:round;stroke-width:2}
          #jumpMenu:after{content:'';pointer-events:none;position:absolute;right:17px;top:11px;width:6px;height:6px;transform:rotate(45deg);border:solid var(--ink);border-width:0 1.6px 1.6px 0}
          /* The live playground sits above the empty first row on both hosts. */
          #stage{display:grid;grid-template-rows:minmax(0,1fr) 94px;min-width:0;min-height:0;gap:12px}
          /* Keep the page controls inside the 94 px track. Even a hidden
             overflow can let focus/scrollIntoView move the entire dashboard. */
          #rail{display:grid;grid-template-columns:26px minmax(0,1fr) 26px;grid-template-rows:minmax(0,1fr) 16px;align-items:center;column-gap:8px}
          :root{--desk:#faf9f5;--spot:#f2ede4;--selected:#ffedd7;--action-text:#34312e;--action-ink:#9c480d}
          @media(prefers-color-scheme:dark){:root{--desk:#242426;--spot:#353537;--selected:#513925;--action-text:#f7f5ee;--action-ink:#ffbe7d}}
          [data-side=false] #stage{grid-template-rows:minmax(0,1fr) 124px}
          [data-side=false] #rail{width:min(100%,876px);justify-self:center;grid-template-rows:minmax(0,1fr) 20px;column-gap:10px;grid-template-columns:34px minmax(0,1fr) 34px}
          #rail>.nav{display:grid;place-content:center;padding:0;width:26px;height:36px;border:0;border-radius:18px;color:var(--fg);background:transparent}
          [data-side=false] #rail>.nav{width:34px;height:34px;background:var(--card);box-shadow:0 1px 4px #2313000d,inset 0 0 0 1px var(--line)}
          #rail>.nav:hover:enabled{color:var(--action-ink);background:var(--selected)}
          #rail>.nav:disabled{opacity:.32}
          #rail>.nav svg{width:16px;height:16px;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;fill:none}
          canvas{position:static;display:block;width:100%;height:60px}
          #moves{display:flex;gap:8px;overflow:hidden;min-width:0;overscroll-behavior:contain}
          /* Change text and background together when a window changes theme. */
          #moves button{flex:0 0 var(--tile,20%);min-width:0;white-space:nowrap;line-height:18px}
          #moves button:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
          #moves canvas{height:52px}
          [data-side=false] #moves canvas{height:77px}
          #movePages{grid-column:1/-1;height:16px;display:flex;justify-content:center;align-items:center}
          #movePages button{padding:0;width:22px;height:16px;border:0;background:transparent;display:grid;place-items:center}
          #movePages button[hidden]{display:none}
          #movePages button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
          #movePages button:before{content:'';width:5px;height:5px;border-radius:4px;background:var(--muted);opacity:.45}
          #movePages button:hover:before{opacity:1}
          #movePages button[aria-current=page]:before{width:13px;background:var(--accent);opacity:1}
          #side{display:flex;flex-direction:column;gap:10px;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;
            overscroll-behavior:contain;overflow-anchor:none;scrollbar-width:thin;scrollbar-color:var(--line) transparent;scroll-padding:10px;outline-offset:-2px}
          #side article{border:1px solid var(--line);border-radius:16px;padding:15px;display:grid;gap:12px;flex:none;
            min-width:0;background:var(--card);grid-template-columns:minmax(0,1fr)}
          h2{display:flex;align-items:center;gap:8px;font-size:13px;line-height:19px;margin:0;font-weight:650}
          h2 svg{height:15px;width:15px;flex:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round;fill:none}
          button,input,select{font:inherit;color:inherit;border:1px solid transparent;border-radius:6px;min-width:0;padding:0;margin:0;accent-color:var(--accent)}
          button,select{cursor:pointer;color:var(--ink);background:var(--on);padding:0 9px;height:25px;white-space:nowrap}
          button:hover,select:hover{border-color:var(--accent)}button:disabled{opacity:.42;cursor:default}
          select{appearance:none;-webkit-appearance:none;width:100%;padding-right:23px}
          .menu{position:relative;display:block;min-width:0}
          .menu:before,.menu:after{content:"";position:absolute;right:10px;border:solid var(--ink);border-width:1.5px 1.5px 0 0;width:4px;height:4px;pointer-events:none}
          .menu:before{top:6px;transform:rotate(-45deg)}.menu:after{bottom:6px;transform:rotate(135deg)}
          .checks{display:flex;align-items:center;justify-content:space-between;gap:5px}
          .checks label{display:flex;align-items:center;gap:5px;white-space:nowrap;cursor:pointer}
          .checks label:has(:disabled){opacity:.5;cursor:default}
          #side .setting{display:grid;grid-template-columns:56px minmax(0,1fr);align-items:center;gap:8px}
          .size{display:grid;grid-template-columns:minmax(0,1fr) 43px;gap:7px;align-items:center}
          #size{display:block;width:100%;height:20px;cursor:pointer;padding:0;background:transparent}
          #amount{font-variant-numeric:tabular-nums;text-align:right;color:var(--muted);width:43px;padding:0;background:none;border:0;height:22px}
          #amount:hover{color:var(--ink)}
          @media(forced-colors:none){
            .windows #size{appearance:none;background:linear-gradient(to right,var(--accent) var(--progress),var(--rail) var(--progress)) center/100% 6px no-repeat}
            .windows #size::-webkit-slider-thumb{appearance:none;width:17px;height:17px;background:#fff;border-radius:50%;box-shadow:0 1px 4px #0003;border:1px solid #0001}
          }
          #groups,.segmented{display:flex;background:var(--rail);height:25px;border-radius:6px}
          #groups button,.segmented button{flex:1;padding:0;color:var(--fg);background:none;border-radius:6px}
          #groups [aria-pressed=true],.segmented [aria-pressed=true]{background:var(--accent);color:white}
          #pets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
          #pets button{color:var(--fg);font-size:12px;padding:1px 0 6px;border-radius:10px;height:auto;background:var(--card);border-color:var(--line)}
          #pets button:is(:hover,[aria-pressed=true]){background:var(--on);border-color:var(--accent)}
          #moves button{color:var(--action-text);font-size:12px;font-weight:550;padding:1px 0 6px;border:0;border-radius:14px;height:auto;background:var(--desk)}
          [data-side=false] #moves button{font-size:13px;font-weight:600;padding-bottom:7px}
          #moves button:is(:hover,:active,[aria-pressed=true]){color:var(--action-ink)}
          #moves button:is(:hover,:active,[aria-pressed=true]) canvas{
            background:radial-gradient(ellipse 34% 14% at 50% 77%,#f0b841 96%,transparent 100%)}
          @media(prefers-color-scheme:dark){#moves canvas{filter:drop-shadow(0 0 1.2px #ffffffbd)}}
          input[type=checkbox]{width:16px;height:16px;flex:none;cursor:pointer}
          .checks :disabled{cursor:default}
          #side h2{font-size:14px;gap:8px}
          #side h2 svg{width:16px;height:16px}
          #side button:focus-visible,#side input:focus-visible,#side select:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
          #side #groups,#side .segmented,#side button:not(#amount),#side select{height:28px;border-radius:7px}
          #side #pets button{height:auto;padding:3px 0 7px;border-radius:10px}
          #side #pets button[aria-pressed=true]{color:var(--ink)}
          #side .menu:before{top:8px}
          #side .menu:after{bottom:8px}
          #side #amount,#side output{font-variant-numeric:tabular-nums;color:var(--muted);white-space:nowrap;text-align:right}
          #side #amount:hover{color:var(--ink)}
          #side label:has(input[type=checkbox]){display:flex;align-items:center;gap:6px;line-height:19px;cursor:pointer}
          #side label:has(input:disabled),#side .muted{opacity:.45;cursor:default}
          #side input[type=checkbox]{appearance:none;-webkit-appearance:none;position:relative;background:var(--rail);border:none;border-radius:5px;width:16px;height:16px}
          #side input[type=checkbox]:checked{background:var(--accent)}
          #side input[type=checkbox]:checked:after{content:'';position:absolute;left:5px;top:2px;width:4.5px;height:8px;border:solid white;border-width:0 2px 2px 0;transform:rotate(40deg)}
          #side input[type=range]{width:100%;height:22px;cursor:pointer;appearance:none;-webkit-appearance:none;border:0;background:linear-gradient(to right,var(--accent) var(--progress,24%),var(--rail) var(--progress,24%)) center/100% 6px no-repeat}
          #side input[type=range]::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;background:#fff;width:21px;height:16px;border-radius:12px;border:1px solid #0001;box-shadow:0 1px 5px #0002}
          #side .range{display:grid;grid-template-columns:67px minmax(0,1fr) 43px;gap:8px;align-items:center}
          #side .range:has(#volume:disabled){opacity:1;color:var(--muted)}
          #side #volume:disabled{--accent:var(--muted);cursor:default;opacity:.65}
          #side #meow:disabled,#side #purr:disabled{opacity:1;background:var(--rail);color:var(--muted);border-color:transparent}
          #side .rule{height:1px;background:var(--line)}
          #side .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
          #side .pair button{display:flex;align-items:center;justify-content:center;gap:6px;height:30px}
          #side .pair svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linejoin:round;stroke-linecap:round}
          #side #playAll svg{fill:currentColor}
          #side #reactions{display:grid;gap:13px}
          #side .delay{display:flex;justify-content:space-between;align-items:center;gap:4px;font-size:11.5px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;margin-top:-5px}
          #side #enableActions{font-size:12px;height:25px}
          #side #swatches{display:flex;justify-content:space-between;align-items:center}
          #side #swatches button{border:3px solid var(--card);background:var(--chip);width:27px;height:27px;border-radius:50%;padding:0}
          #side #swatches button[aria-pressed=true]{outline:1.5px solid var(--fg);outline-offset:0}
          #side #swatches button:hover:enabled{box-shadow:0 0 0 1px var(--muted)}
          #side #customInk{width:28px;height:25px;cursor:pointer;background:var(--rail)}
          #side #inkValue{font-variant-numeric:tabular-nums;color:var(--muted);font-size:12px}
          #side #markPreviews canvas{min-width:0;border-radius:9px;background:#f6f6f6;height:69px}
          #side #markPreviews canvas+canvas{background:#252525}
          #side #inkHint{color:var(--muted);font-size:12px;line-height:18px}
          #side footer{position:relative;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;padding:1px 3px 2px;flex:none}
          #side #summary{display:flex;width:100%;align-items:center;min-width:0;line-height:22px;font-size:12px;border:0;padding:0 5px;color:var(--muted);background:none}
          #side #summary:hover,#side #summary:focus-visible{background:var(--on);color:var(--ink)}
          #side #summary span{white-space:nowrap;font-variant-numeric:tabular-nums}
          #side #summaryPet{overflow:hidden;text-overflow:ellipsis;min-width:0}
          #side #summary span+span{flex:none}
          #side #summary span+span:before{content:'·';margin:0 7px;color:var(--muted)}
          #side #summary:after{content:'';width:6px;height:6px;flex:none;border-right:1.5px solid;border-bottom:1.5px solid;transform:rotate(45deg);margin-left:auto;margin-right:3px;margin-bottom:4px}
          #side #summary[aria-expanded=true]:after{transform:rotate(225deg);margin-bottom:-3px}
          #side #details[hidden]{display:none}
          #side #details{display:grid;grid-template-columns:1.22fr 1fr 1fr;background:var(--card);position:absolute;left:2px;right:2px;bottom:calc(100% + 5px);font-size:12px;gap:10px 3px;padding:14px 10px;line-height:18px;box-shadow:0 4px 16px #0002;border:1px solid var(--line);border-radius:12px;z-index:5}
          #side #details span:nth-child(3n+2){text-align:center}
          #side #details span:nth-child(3n){text-align:right}
          #side #preset{height:34px;border-radius:8px;display:flex;align-items:center;justify-content:center;gap:10px}
          #side #preset span{font-size:12px;line-height:14px;padding-left:10px;border-left:1px solid var(--line);color:var(--muted)}
          @media(prefers-color-scheme:dark){#side input[type=checkbox]:not(:checked){background:#545456}}
          #side output,#side #summary span{display:block;min-width:0}
          #side #summary{display:grid;grid-template-columns:minmax(0,1fr) 57px 80px 13px;column-gap:1px;align-items:center}
          #side #summary span+span{position:relative;text-align:center}
          #side #summaryPet{text-align:left}
          #side #summary span+span:before{display:block;content:'·';margin:0;position:absolute;left:0;top:0}
          #side #summary span:nth-child(2){font-variant-numeric:tabular-nums}
          #side #summary:after{margin-right:2px}
          #side .delay{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
          #side .delay span:nth-child(2){text-align:center}
          #side .delay span:last-child{text-align:right}
          #side #addApp{display:flex;align-items:center;justify-content:center;gap:4px}
          #side #addApp svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
          #side #manageApps{min-width:80px}
          #desktopRow[hidden]{display:none!important}
          #inputHint{min-height:54px} #inputState,#audioState{min-height:36px} #loginNote,#recoveryNote{overflow-wrap:anywhere}
          #side #systemCard small,#side p{font-size:12px;line-height:18px;color:var(--muted);margin:0}
          /* Leave room for different system font metrics and the menu bar.
             Keep the controls full size and let short windows scroll. */
          #side :is(#petCard,#cursorCard,#playbackOptions){
            gap:clamp(4px,calc(4vh - 19px),8px);
            padding:clamp(6px,calc(5vh - 22px),12px) 15px}
          #side #pets canvas{height:clamp(42px,calc(14vh - 35px),56px)}
          #side #pets button{line-height:16px}
          @media(max-height:570px){
            #inspector,#side{gap:6px}
            #side #pets button{padding-block:2px 4px}
          }
          #side #inkValue{display:inline-block;width:65px;white-space:nowrap;font-family:ui-monospace,Menlo,monospace}
          #side .setting{grid-template-columns:67px minmax(0,1fr)}
          #side .size{gap:8px}
          #side #summary{font-size:12px}
          #side #markPreviews canvas{border:1px solid var(--line)}
          #side #customInk{flex:none}
          #side .checks label:has(#customInk){display:grid;grid-template-columns:52px 28px 65px;gap:6px;align-items:center;white-space:nowrap}
          #side #details{font-variant-numeric:tabular-nums}
          #side .checks label:has(#customInk:disabled){opacity:0.65}

        `;
        document.head.append(style);
        const root=document.createElement('main');
        root.id='classic';
        root.innerHTML=[
          '<section id="stage" aria-label="动作图鉴"><div aria-hidden="true"></div>',
          '<div id="rail" title="双指左右滑动或滚动鼠标滚轮翻看动作">',
          '<button class="nav" id="prevMoves" aria-label="上一组动作"><svg viewBox="0 0 20 20"><path d="M12 4l-6 6 6 6"/></svg></button>',
          '<div id="moves" role="group" aria-label="全部动作"></div>',
          '<button class="nav" id="nextMoves" aria-label="下一组动作"><svg viewBox="0 0 20 20"><path d="M8 4l6 6-6 6"/></svg></button>',
          '<div id="movePages" role="group" aria-label="动作分页"></div></div></section>',
          '<aside id="inspector" aria-label="设置">',directory(),
          '<section id="side" aria-label="设置内容"><article id="petCard">',
          '<h2><svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="5" cy="10" rx="2.1" ry="3"/><ellipse cx="10" cy="5.4" rx="2" ry="3"/><ellipse cx="16" cy="5.8" rx="2" ry="3"/><ellipse cx="20" cy="11.3" rx="2" ry="3"/><path d="M5 18q0-2 3-4l2-3c1-1.7 4-1.7 5 0l2 3c5 4 1 9-3 7q-2-1-4 0c-2 1-5 0-5-3Z"/></svg>选择宠物</h2>',
          '<div id="groups" role="group" aria-label="宠物类别"></div><div id="pets"></div>',
          '<label class="setting">毛色<span class="menu"><select id="variant"></select></span></label>',
          '<div class="setting"><label for="size">宠物大小</label><div class="size"><input type="range" id="size" min="30" max="105" step=".5"><button id="amount" title="恢复到 100%" aria-label="将宠物大小恢复到 100%"></button></div></div>',
          '<div class="checks"><label title="为当前毛色显示条纹"><input type="checkbox" id="stripeOn">显示条纹</label>',
          '<label title="为当前毛色显示轮廓线"><input type="checkbox" id="outlineBlack">显示描边</label></div>',
          '</article>',
          '<article id="cursorCard"><h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2v17l5-5 4.2 8 2.7-1.4-4.2-8L19 12Z" fill="currentColor"/></svg>光标与音效</h2>',
          '<div id="mark" class="segmented" role="group" aria-label="光标标记"><button value="system">仅系统指针</button><button value="paw">爪印</button><button value="dot">圆点</button></div>',
          '<div class="checks"><label><input type="checkbox" id="avoidText">输入文字时让开</label>',
          '<label><input type="checkbox" id="audio">启用音效</label></div>',
          controlsHTML(),
          '<footer><button id="summary" aria-controls="details" aria-expanded="false" title="查看当前设置">',
          '<span id="summaryPet"></span><span id="summarySize"></span><span id="summaryMark"></span></button>',
          '<div id="details" hidden><span id="summaryAvoid"></span><span id="summaryAudio"></span><span id="summaryFollow"></span>',
          '<span id="summaryStripe"></span><span id="summaryOutline"></span><span id="summaryActions"></span></div>',
          '<button id="preset" title="恢复黑色短毛猫、100% 大小和爪印，开启文字避让和忙碌光标，关闭音效。保留音量、配色和互动设置。">恢复默认<span>宠物、光标与音效</span></button></footer></section></aside>'
        ].join('');
        applyLayout(root);
        if(api.interact)root.classList.add('windows');
        document.body.append(root);
        bindExtra();
        ballCanvas.remove();
        canvas.remove();
        const list=state.actionOrder;
        order=Array.isArray(list) && list.length===state.actions.length &&
            state.actions.every((_,i)=>list.includes(i)) ? list : state.actions.map((_,i)=>i);
        buttons=order.map(i=>{
            const button=card($('moves'),state.actions[i]);
            button.dataset.action=String(i);
            button.onclick=()=>select(i);
            return button;
        });
        ['猫','狗','蜘蛛','小宠'].forEach((name,i)=>{
            const button=document.createElement('button');
            button.textContent=name;
            button.onclick=()=>{group=i; showCards();remember();};
            $('groups').append(button);
        });
        navigation();
        root.onpointerleave=()=>interact(false);
        root.onpointerenter=()=>interact(true);
        window.addEventListener('blur',()=>{ interact(false) });
        window.addEventListener('focus',()=>{if(root.matches(':hover'))interact(true)});
        $('variant').onchange=e=>save({coat:e.target.value});
        const slider=$('size');
        slider.oninput=()=>{
            sizing=true;
            showSize(pendingSize=+slider.value);
            if (!sizeFrame) sizeFrame=requestAnimationFrame(commitSize);
        };
        slider.onchange=()=>{
            if (sizeFrame) cancelAnimationFrame(sizeFrame);
            pendingSize=+slider.value;
            commitSize();
            sizing=false;
            showSize(+slider.value);
        };
        slider.onpointercancel=slider.onblur=()=>{if(sizing) slider.onchange()};
        $('amount').onclick=()=>submitRanges({size:48});
        $('avoidText').onchange=e=>save({avoidText:e.target.checked});
        $('audio').onchange=e=>{
            const audio=e.target.checked;
            if('volume' in pending)sendChanges();
            save({audio});
        };
        for (const b of $('mark').children) b.onclick=()=>save({mark:b.value});
        $('stripeOn').onchange=e=>{
            const id=state.coat;
            save({stripes:{[id]:{on:e.target.checked}}});
        };
        $('outlineBlack').onchange=e=>{
            const id=state.coat, outline=e.target.checked;
            save(id==='black'?{outlineBlack:outline}:{stripes:{[id]:{outline}}});
        };
        $('preset').onclick=()=>{
            // Also return the browser to the matching group if the coat
            // is already black and the host has no changes to echo back.
            group=sets().findIndex(list=>list.includes('cat'));
            showCards();remember();
            save({coat:'black',size:48,mark:'paw',audio:false,avoidText:true,busyCursor:true});
        };
        const resize=new ResizeObserver(()=>{if(state){paintPets();fitRail();kick()}});
        for (const area of [$('pets'),$('rail')]) resize.observe(area);
        new ResizeObserver(()=>{if(state && showSide)syncInk()}).observe($('markPreviews'));
        measureSections();
        document.addEventListener('visibilitychange',()=>{syncTile();kick()});
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',kick);
    }
    function interact(on) {
        if (api.interact) api.interact(on);
        else muciPostStatus(on?'inside':'outside');
    }
    function syncDetails() {
        const id=state.coat;
        const stripe=$('stripeOn'), outline=$('outlineBlack');
        stripe.checked=!!muciCoatStripe(id);
        outline.checked=muciCoatOutline(id);
        const animal=models.find(m=>m.variants.some(v=>v.id===id));
        const coat=animal.variants.find(v=>v.id===id);
        const status=on=>on?'开启':'关闭';
        $('summaryPet').title=$('summaryPet').textContent=coat.title+animal.name;
        $('summaryMark').textContent=$('mark').querySelector('[aria-pressed=true]').textContent;
        $('summaryAvoid').textContent='文字避让'+status(state.avoidText);
        $('summaryAudio').textContent='音效'+(state.audio && state.volume===0?'静音':status(state.audio));
        $('summaryFollow').textContent=state.chase?'追随':'贴近光标';
        $('summaryStripe').textContent='条纹'+status(stripe.checked);
        $('summaryOutline').textContent='描边'+status(outline.checked);
        const actions={click:'点击',drag:'拖动',scroll:'滚动',shake:'摇晃',purr:'轻抚',rest:'休息',meow:'音量变化'};
        const active=Object.keys(actions).filter(key=>!state.off.includes(key));
        $('summaryActions').textContent='互动 '+active.length+'/'+Object.keys(actions).length;
        $('summaryActions').title=active.length ? '已开启：'+active.map(key=>actions[key]).join('、') : '互动已关闭';
    }
    function card(parent,name) {
        const b=document.createElement('button');
        b.append(document.createElement('canvas'),name);
        parent.append(b);
        return b;
    }
    function showCards() {
        Array.from($('groups').children).forEach((b,i)=>b.setAttribute('aria-pressed',i===group));
        $('pets').replaceChildren();
        hovering=null;
        cards=sets()[group].map(key=>{
            const button=card($('pets'),models.find(m=>species(m.variants[0].id)===key).name);
            button.onclick=()=>save({coat:wears(key)});
            button.onpointerenter=()=>{hovering=key;kick()};
            button.onpointerleave=()=>{hovering=null;paint(button,wears(key),'sit',0)};
            button.setAttribute('aria-pressed',key===selected);
            return {button,key};
        });
        paintPets();
    }
    function paintPets() {
        // Measure after every sibling has joined the row. A partially built
        // row gives each early canvas a wider bitmap than its final box.
        if (!showSide) return;
        for (const {button,key} of cards) paint(button,wears(key),'sit',0);
    }
    function configure(settings,animals,notify=edit=>muciPostStatus('edit '+JSON.stringify(edit))) {
        const before=state;
        if (Number.isSafeInteger(settings.rangeRevision)) {
            const revision=settings.rangeRevision;
            if(revision<acceptedRevision)return;
            acceptedRevision=revision;
            sentRevision=Math.max(sentRevision,revision);
            if(sentRanges.size){
                settings={...settings};
                for (const [key,edit] of sentRanges) {
                    if (edit.revision<=revision) sentRanges.delete(key);
                    else settings[key]=edit.value;
                }
            }
        }
        models=animals;
        state=settings;
        if(!before) mount();
        save=notify;
        const changed=selected!==species(state.coat);
        selected=species(state.coat);
        if(changed) group=sets().findIndex(list=>list.includes(selected));
        CatRig.coat=state.coat;
        CatClips.animal=selected;
        muciSettings({...state,audio:false});
        if (!sizing) {
            $('size').value=state.size;
            showSize(state.size);
        }
        if (changed) $('variant').replaceChildren(...variants(selected).map(v=>new Option(v.title,v.id)));
        if (before?.coat!==state.coat) $('variant').value=state.coat;
        for (const b of $('mark').children) b.setAttribute('aria-pressed',b.value===state.mark);
        for (const key of ['audio','avoidText']) $(key).checked=state[key];

        syncDetails();
        syncExtra();
        if (before && before.coat===state.coat && before.paused===state.paused &&
            before.reduced===state.reduced && before.off.join()===state.off.join() &&
            before.outlineBlack===state.outlineBlack && JSON.stringify(before.stripes)===JSON.stringify(state.stripes)) {
            kick();
            return;
        }
        if (!cards.length || changed) showCards();
        else {
            for (const {button,key} of cards) button.setAttribute('aria-pressed',key===selected);
            paintPets();
        }
        paintMoves();
        kick();
    }
    function drawCard(target,pose,opts,d) {
        return (window.muciDrawCoverage || CatRig.draw)(target,pose,opts,d);
    }
    function fit(cv) {
        const w=cv.clientWidth,h=cv.clientHeight,d=Math.min(devicePixelRatio,2);
        const width=Math.round(w*d),height=Math.round(h*d);
        if (cv.width!==width || cv.height!==height) { cv.width=width;cv.height=height }
        const g=cv.getContext('2d');
        g.setTransform(d,0,0,d,0,0);
        g.clearRect(0,0,w,h);
        return {w,h,g,d};
    }
    function pose(coat,name,phase) {
        const old=CatClips.animal, angle=-Math.PI/4;
        CatClips.animal=species(coat);
        try {
            const p=C()[name].pose(phase,angle);
            p.root.yaw+=angle;
            return p;
        } finally { CatClips.animal=old }
    }
    function paint(button,coat,name,phase) {
        const {w,h,g,d}=fit(button.firstChild);
        if(!w || !h) return;
        const size=Math.min(w/145,h/(name==='meow'?169:131));
        drawCard(g,pose(coat,name,phase),{coat,x:w*.495,y:h*(CatNoun(species(coat))==='spider'?.73:.82),scale:size,shadow:false},d);
    }
    function select(index) {
        if (suspended) return;
        if (api.select) api.select(index);
        else muciPostStatus('select '+index);
    }
    // A visible selected action can reuse the native stage bitmap. The
    // canvas remains the fallback until native presentation is confirmed.
    let shared=false, requested=-1, mirrored=-1, geometry='';
    api.shareStage = enabled=>{
        shared=enabled;
        syncTile();
    };
    api.usingStage = id=>{
        if (id!==requested || id<0 || !buttons || id!==clock.action) return;
        mirrored=id;
        const cv=clipButton(id).firstChild;
        cv.getContext('2d').clearRect(0,0,cv.width,cv.height);
        kick();
    };
    function syncTile(){
        if(!shared && requested<0)return;
        let next=-1, box='';
        const index=slot(clock.action);
        if(shared && clock.playing && !suspended && !document.hidden && buttons && selected &&
           index>=first && index<first+count){
            const cv=buttons[index].firstChild, b=cv.getBoundingClientRect(), track=$('moves').getBoundingClientRect();
            if (b.width>8 && b.height>8 && b.left>=track.left-1 && b.right<=track.right+1) {
                const frame=muciGalleryFrame(CatClips.names[clock.action],selected,cv.clientWidth-2,cv.clientHeight-2);
                next=clock.action;
                box=[next,b.left,b.top,b.width,b.height,1+frame.center,frame.scale].join(' ');
            }
        }
        if(geometry===box)return;
        const prior=mirrored;
        requested=next;
        geometry=box;
        if(requested!==mirrored)mirrored=-1;
        muciPostStatus('tile '+(box||'off'));
        if(prior>=0 && prior!==requested && !suspended && buttons && selected){
            paintMove(prior,muciGalleryPose(prior,clock,position(performance.now())));
        }
        kick();
    }
    function playback(next) {
        const prev=clock;
        clock=next;
        if(state)$('direction').value=String(clock.direction);
        origin=performance.now();
        const active=slot(clock.action);
        if(buttons && active>=0 && prev.action!==clock.action && (active<first || active>=first+count))
            pageTo(Math.floor(active/count)*count,false);
        if (!state) return;
        syncTile();
        const t=position(performance.now());
        // A scrub or speed change only affects the selected pose.
        // Direction changes still invalidate every card. Play All samples
        // the visible strip, and pageTo refreshes the incoming strip.
        if (prev.direction!==clock.direction || prev.joints!==clock.joints ||
           (prev.action<0 && clock.action>=0 && (prev.playing || prev.elapsed!==0))) {
            paintMoves();
        } else {
            if (prev.action>=0 && prev.action!==clock.action) {
                clipButton(prev.action).setAttribute('aria-pressed',false);
                paintMove(prev.action,muciGalleryPose(prev.action,clock,t));
            }
            if(clock.action>=0){
                if(prev.action!==clock.action) clipButton(clock.action).setAttribute('aria-pressed',true);
                paintMove(clock.action,muciGalleryPose(clock.action,clock,t));
            } else paintWindow();
        }
        kick();
    }
    function paintWindow(){
        if(!buttons || !selected || !state || suspended)return;
        const t=position(performance.now());
        for(let slot=first;slot<Math.min(first+count,buttons.length);slot++){
            const i=order[slot];
            paintMove(i,muciGalleryPose(i,clock,t));
        }
    }
    const position=now=>clock.elapsed+(clock.playing?Math.max(0,now-origin)*clock.rate/1000:0);
    function paintMove(index,pose) {
        if (index===mirrored) return;
        const {w,h,g,d}=fit(clipButton(index).firstChild);
        if(!w||!h)return;
        const frame=muciGalleryFrame(CatClips.names[index],selected,w-2,h-2);
        const y=1+frame.center, scale=frame.scale;
        drawCard(g,pose,{coat:state.coat,x:w/2,y,scale,shadow:true},d);
    }
    function paintMoves() {
        if (!state || !buttons || !selected) return;
        syncTile();
        const t=position(performance.now());
        buttons.forEach((b,slot)=>{
            const i=order[slot];
            b.setAttribute('aria-pressed',i===clock.action);
            if (slot>=first && slot<first+count) paintMove(i,muciGalleryPose(i,clock,t));
        });
    }
    function suspend(value) {
        suspended=!!value;
        syncTile();
        if(suspended){
            if(hovering) paintPets();
            hovering=null;
            sound.set(false);
        }
        kick();
    }
    function kick() {
        clearTimeout(timeout);
        if (suspended || document.hidden || !state) {
            if(raf) cancelAnimationFrame(raf);
            raf=null;
        } else if(!raf && ((clock.playing && mirrored<0) || hovering&&showSide&&!calm())) raf=requestAnimationFrame(draw);
    }
    function draw(now) {
        raf=null;
        if(clock.playing && mirrored<0) {
            const t=position(now);
            for(let slot=first;slot<first+count;slot++){
                const i=order[slot];
                if(clock.action<0 || i===clock.action)paintMove(i,muciGalleryPose(i,clock,t));
            }
        }
        if(hovering && showSide && !calm()){
            const card=cards.find(c=>c.key===hovering);
            if(card)paint(card.button,wears(hovering),'sit',(now/4000)%1);
        }
        if(clock.playing && mirrored<0)kick();
        else if(hovering && !calm()) timeout=setTimeout(kick,40);
    }
})();
