// Shared interactive dashboard. It owns a separate renderer, never the
// desktop controller. Only the stage responds to pointer tracking.
(() => {
    'use strict';
    const api = window.muciClassic = {configure,suspend,layout,playback,rewind:()=>pageTo(0,false)};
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
    let showSide=true, panelWidth=300, closeUp=false;
    function applyLayout(root) {
        root.style.setProperty('--panel',panelWidth+'px');
        root.dataset.side=String(showSide);
    }
    function layout(side,width,focus=false) {
        if (side===showSide && width===panelWidth && focus===closeUp) return;
        showSide=side; panelWidth=width; closeUp=focus;
        if (!state) return;
        const root=$('classic');
        applyLayout(root);
        hovering=null;
        if (showSide) paintPets();
        paintMoves();
        if (!root.matches(':hover')) interact(false);
        kick();
    }
    // Scroll one page at a time, with a shared end stop for wheel, keyboard
    // and arrow input. A trackpad's inertial tail stays on the chosen page.
    // Visual order matches CatAction.railOrder without changing clip IDs.
    const order=[1,10,15,11,6,14,0,2,3,4,5,7,8,9,12,13];
    let first=0,count=4,step=0;
    function pageTo(start,smooth=true) {
        const track=$('moves');
        first=Math.max(0,Math.min(buttons.length-count,start));
        track.scrollTo({left:first*step,behavior:smooth&&!calm()?'smooth':'instant'});
        const dots=$('pages'),pages=Math.ceil(buttons.length/count);
        if(dots.childElementCount!==pages){
            dots.replaceChildren();
            for(let page=0;page<pages;page++){
                const b=document.createElement('button');
                b.setAttribute('aria-label','第 '+(page+1)+' 组动作');
                b.onclick=()=>pageTo(page*count);
                dots.append(b);
            }
        }
        const at=first===buttons.length-count?pages-1:Math.floor(first/count);
        [...dots.children].forEach((b,i)=>b.setAttribute('aria-pressed',i===at));
        $('prevMoves').disabled=first===0;
        $('nextMoves').disabled=first+count>=buttons.length;
    }
    function fitRail() {
        const rail=$('rail'),track=$('moves');
        count=rail.clientWidth>=560?6:4;
        step=(track.clientWidth+8)/count;
        track.style.setProperty('--tile',(step-8)+'px');
        const pos=order.indexOf(clock.action);
        if(pos>=0 && (pos<first || pos>=first+count))first=Math.floor(pos/count)*count;
        pageTo(first,false);
        paintMoves();
    }
    function turn(forward) {
        pageTo(forward ? first+count : Math.floor((first-1)/count)*count);
    }
    function navigation() {
        const rail=$('rail'),track=$('moves');
        $('prevMoves').onclick=()=>turn(false);
        $('nextMoves').onclick=()=>turn(true);
        let travel=0, last=-Infinity, advanced=false;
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
            const current=order.indexOf(buttons.indexOf(e.target));
            if(current<0)return;
            const dest={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:buttons.length-1}[e.key];
            if(!Number.isInteger(dest))return;
            e.preventDefault();
            buttons[order[dest]]?.focus({preventScroll:true});
        };
        track.onfocusin=e=>{
            const i=order.indexOf(buttons.indexOf(e.target));
            if(i>=0 && (i<first || i>=first+count))pageTo(Math.floor(i/count)*count,false);
        };
        fitRail();
    }
    // The range and its readout have independent fixed tracks. Keep
    // asynchronous settings replies from moving the thumb mid-drag.
    let sizing=false, sizeFrame, pendingSize;
    function showSize(size) {
        const label=Math.round(size*100/48)+'%';
        $('amount').textContent=$('summarySize').textContent=label;
        $('size').setAttribute('aria-valuetext',label);
        if (api.interact) $('size').style.setProperty('--progress',((size-30)*100/75)+'%');
    }
    function commitSize() {
        sizeFrame=null;
        if (pendingSize == null) return;
        const size=pendingSize;
        pendingSize=null;
        save({size});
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
          [data-side=false] #side{display:none}
          /* The live playground sits above the empty first row on both hosts. */
          #stage{display:grid;grid-template-rows:minmax(0,1fr) 94px;min-width:0;min-height:0;gap:12px}
          #rail{display:grid;grid-template-columns:26px minmax(0,1fr) 26px;align-items:center;gap:8px}
          #rail>.nav{display:grid;place-content:center;padding:0;width:26px;height:40px;border-radius:8px}
          #rail>.nav:disabled{background:transparent;opacity:.32}
          #rail>.nav svg{width:16px;height:16px;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;fill:none}
          canvas{position:static;display:block;width:100%;height:60px}
          #moves{display:flex;gap:8px;overflow:hidden;min-width:0;overscroll-behavior:contain}
          #moves button{flex:0 0 var(--tile,20%);min-width:0;white-space:nowrap;line-height:18px;transition:background-color .1s,border-color .1s}
          #moves button:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
          #moves button[aria-pressed=true]{color:var(--ink);box-shadow:inset 0 0 0 .5px var(--accent)}
          #moves canvas{height:64px}
          #side{overflow:auto;display:flex;flex-direction:column;gap:10px;min-width:0;overscroll-behavior:contain;overflow-anchor:none}
          #side article{border:1px solid var(--line);border-radius:15px;padding:12px 14px;display:grid;gap:9px;flex:none;background:var(--card);grid-template-columns:minmax(0,1fr)}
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
          #moves button,#pets button{color:var(--fg);font-size:12px;padding:1px 0 6px;border-radius:10px;height:auto;background:var(--card);border-color:var(--line)}
          #moves button:is(:hover,[aria-pressed=true]),#pets button:is(:hover,[aria-pressed=true]){background:var(--on);border-color:var(--accent)}
          #pets canvas{height:54px}input[type=checkbox]{width:16px;height:16px;flex:none;cursor:pointer}
          .checks :disabled{cursor:default}
          #summary{border-top:1px solid var(--line);padding-top:7px;font-size:11.5px;color:var(--muted);display:grid;
            grid-template-columns:minmax(0,1fr) 28% 30%;line-height:17px;white-space:nowrap;font-variant-numeric:tabular-nums}
          #summary span:nth-child(3n+2){text-align:center}#summary span:nth-child(3n){text-align:right}
          #summary span:nth-child(-n+3){color:var(--fg);font-weight:500}
          #preset{height:27px}
          #side article{flex-grow:1;align-content:space-between}
          #side article:first-child{max-height:310px}
          #side article:nth-child(2){max-height:140px}
          #side article:last-child{max-height:210px}
          @media(min-height:596px){#side{gap:12px}#side article{gap:10px;padding:14px}#pets canvas{height:61px}}
          @media(max-height:554px){#side{gap:8px}#side article{padding:10px 12px;gap:7px}#pets canvas{height:47px}#summary{padding-top:5px}}
          @media(max-height:504px){#side article{padding:8px 12px;gap:6px}#pets canvas{height:40px}#summary{line-height:16px}}
          #stage{grid-template-rows:minmax(0,1fr) 96px 14px;gap:6px}
          #moves button,#moves button:is(:hover,[aria-pressed=true]){background:transparent;border-color:transparent;box-shadow:none;font-weight:550}
          #moves button:is(:hover,[aria-pressed=true]){color:var(--ink)}
          #rail{padding:0 9px;grid-template-columns:34px minmax(0,1fr) 34px}
          #rail>.nav,#rail>.nav:disabled{width:32px;height:32px;border:1px solid var(--line);border-radius:50%;background:var(--card);color:var(--fg);box-shadow:0 1px 5px #00000009}
          #rail>.nav:enabled:hover{color:var(--ink)}
          #pages{display:flex;justify-content:center}
          #pages button{background:none;border:0;width:22px;height:14px;display:grid;place-content:center}
          #pages button:before{content:"";width:5px;height:5px;background:var(--muted);opacity:.45;border-radius:4px}
          #pages button[aria-pressed=true]:before{background:var(--accent);width:14px;opacity:1}
          #side{padding-right:3px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
          #side>*{flex:none}
          #side article,#side article:first-child,#side article:nth-child(2),#side article:last-child{flex:none;max-height:none}
          #side #directory{width:100%;background:var(--on);color:var(--ink);height:33px;font-weight:600;padding:3px 10px;position:sticky;top:0;z-index:3;box-shadow:0 0 0 5px var(--bg)}
        `;
        document.head.append(style);
        const root=document.createElement('main');
        root.id='classic';
        root.innerHTML=[
          '<section id="stage" aria-label="动作图鉴"><div aria-hidden="true"></div>',
          '<div id="rail" title="双指左右滑动或滚动鼠标滚轮翻看动作">',
          '<button class="nav" id="prevMoves" aria-label="上一组动作"><svg viewBox="0 0 20 20"><path d="M12 4l-6 6 6 6"/></svg></button>',
          '<div id="moves" role="group" aria-label="全部动作"></div>',
          '<button class="nav" id="nextMoves" aria-label="下一组动作"><svg viewBox="0 0 20 20"><path d="M8 4l6 6-6 6"/></svg></button></div><div id="pages" aria-label="动作分页"></div></section>',
          '<section id="side" aria-label="宠物设置"><select id="directory" aria-label="设置目录"><option value="petOptions">设置目录　 ·　 选择宠物</option><option value="cursorOptions">光标与音效</option><option value="sceneOptions">画面与播放</option><option value="section-follow">跟随方式</option><option value="section-mark">标记与避让</option><option value="section-rest">休息与动作</option><option value="section-reactions">互动开关</option><option value="section-desk">桌面与启动</option><option value="section-check">关于 Cat</option><option value="summary">当前设置</option></select><article id="petOptions">',
          '<h2><svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="5" cy="10" rx="2.1" ry="3"/><ellipse cx="10" cy="5.4" rx="2" ry="3"/><ellipse cx="16" cy="5.8" rx="2" ry="3"/><ellipse cx="20" cy="11.3" rx="2" ry="3"/><path d="M5 18q0-2 3-4l2-3c1-1.7 4-1.7 5 0l2 3c5 4 1 9-3 7q-2-1-4 0c-2 1-5 0-5-3Z"/></svg>选择宠物</h2>',
          '<div id="groups" role="group" aria-label="宠物类别"></div><div id="pets"></div>',
          '<label class="setting">毛色<span class="menu"><select id="variant"></select></span></label>',
          '<div class="setting"><label for="size">宠物大小</label><div class="size"><input type="range" id="size" min="30" max="105" step=".5"><button id="amount" title="恢复到 100%" aria-label="将宠物大小恢复到 100%"></button></div></div></article>',
          '<article><h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2v17l5-5 4.2 8 2.7-1.4-4.2-8L19 12Z" fill="currentColor"/></svg>光标标记</h2>',
          '<div id="mark" class="segmented" role="group" aria-label="光标标记"><button value="system">仅系统指针</button><button value="paw">爪印</button><button value="dot">圆点</button></div>',
          '<div class="checks"><label><input type="checkbox" id="avoidText">输入文字时让开</label>',
          '<label><input type="checkbox" id="audio">启用音效</label></div></article>',
          '<article><h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5h3m4 0h13M2 12h11m4 0h5M2 19h5m4 0h11"/><circle cx="7" cy="5" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="19" r="2"/></svg>外观细节</h2>',
          '<div class="checks"><label title="为当前毛色显示条纹"><input type="checkbox" id="stripeOn">显示条纹</label>',
          '<label title="为当前毛色显示轮廓线"><input type="checkbox" id="outlineBlack">显示描边</label></div>',
          '<small id="summary" role="group" aria-label="当前设置">',
          '<span id="summaryPet"></span><span id="summarySize"></span><span id="summaryMark"></span>',
          '<span id="summaryAvoid"></span><span id="summaryAudio"></span><span id="summaryFollow"></span>',
          '<span id="summaryStripe"></span><span id="summaryOutline"></span><span id="summaryActions"></span></small>',
          '<button id="preset" title="恢复黑色短毛猫、100% 大小和爪印，开启文字避让，关闭音效。保留配色和互动设置。">恢复默认</button></article></section>'
        ].join('');
        const blocks=root.querySelectorAll('#side article');
        blocks[0].append(blocks[2].querySelector('.checks'));
        blocks[1].id='cursorOptions';
        blocks[1].querySelector('h2').lastChild.textContent='光标与音效';
        const sound=document.createElement('div'),extra=document.createElement('div');
        sound.id='soundSlot';extra.id='advanced';
        blocks[1].append(sound);
        blocks[2].before(extra);
        blocks[2].querySelector('h2').lastChild.textContent='当前设置';
        applyLayout(root);
        if(api.interact)root.classList.add('windows');
        document.body.append(root);
        ballCanvas.remove();
        canvas.remove();
        buttons=state.actions.map((name,i)=>{
            const button=card($('moves'),name);
            button.onclick=()=>select(i);
            return button;
        });
        $('moves').replaceChildren(...order.map(id=>buttons[id]));
        ['猫','狗','蜘蛛','小宠'].forEach((name,i)=>{
            const button=document.createElement('button');
            button.textContent=name;
            button.onclick=()=>{group=i; showCards();};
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
        $('amount').onclick=()=>save({size:48});
        for (const key of ['audio','avoidText']) $(key).onchange=e=>save({[key]:e.target.checked});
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
            showCards();
            save({coat:'black',size:48,mark:'paw',audio:false,avoidText:true,busyCursor:true});
        };
        const resize=new ResizeObserver(()=>{if(state){paintPets();fitRail();kick()}});
        for (const area of [$('pets'),$('rail')]) resize.observe(area);
        document.addEventListener('visibilitychange',kick);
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
        $('summaryPet').textContent=coat.title+animal.name;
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
    function fit(cv) {
        const w=cv.clientWidth,h=cv.clientHeight,d=devicePixelRatio;
        const width=Math.round(w*d),height=Math.round(h*d);
        if (cv.width!==width || cv.height!==height) { cv.width=width;cv.height=height }
        const g=cv.getContext('2d');
        g.setTransform(d,0,0,d,0,0);
        g.clearRect(0,0,w,h);
        return {w,h,g};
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
        const {w,h,g}=fit(button.firstChild);
        if(!w || !h) return;
        const size=Math.min(w/130,h/(name==='meow'?169:119));
        muciDrawCoverage(g,pose(coat,name,phase),{coat,x:w*.54,y:h*(CatNoun(species(coat))==='spider'?.73:.82),scale:size,shadow:false},devicePixelRatio);
    }
    function select(index) {
        if (suspended) return;
        if (api.select) api.select(index);
        else muciPostStatus('select '+index);
    }
    function playback(next) {
        clock=next;
        origin=performance.now();
        const pos=order.indexOf(clock.action);
        if(buttons && pos>=0 && (pos<first || pos>=first+count))pageTo(Math.floor(pos/count)*count);
        if (!state) return;
        paintMoves();
        kick();
    }
    const position=now=>clock.elapsed+(clock.playing?Math.max(0,now-origin)*clock.rate/1000:0);
    function paintMove(index,pose) {
        const {w,h,g}=fit(buttons[index].firstChild);
        if(!w||!h)return;
        const frame=muciGalleryFrame(CatClips.names[index],selected,w-2,h-2);
        let y=1+frame.center, scale=frame.scale;
        if (index===clock.action) {
            // Highlight only the playing action with a flat floor.
            y=h*.71;
            scale*=Math.min(1,(y-1)/frame.center,(h-y-1)/(h-2-frame.center));
            const radius=Math.min(w*.36,h*.48);
            g.fillStyle='#efb646';
            g.beginPath();
            g.ellipse(w/2,y,radius,radius*.36,0,0,Math.PI*2);
            g.fill();
        }
        muciDrawCoverage(g,pose,{coat:state.coat,x:w/2,y,scale,shadow:false},devicePixelRatio);
    }
    function paintMoves() {
        if (!state || !buttons || !selected) return;
        const t=position(performance.now());
        buttons.forEach((b,i)=>{
            b.setAttribute('aria-pressed',i===clock.action);
            paintMove(i,muciGalleryPose(i,clock,t));
        });
    }
    function suspend(value) { suspended=!!value;kick() }
    function kick() {
        clearTimeout(timeout);
        if (suspended || document.hidden || !state) {
            if(raf) cancelAnimationFrame(raf);
            raf=null;
        } else if(!raf && (clock.playing || hovering&&showSide&&!calm())) raf=requestAnimationFrame(draw);
    }
    function draw(now) {
        raf=null;
        if(clock.playing) {
            const t=position(now);
            for(let j=first;j<first+count;j++){
                const i=order[j];
                if(clock.action<0 || i===clock.action)paintMove(i,muciGalleryPose(i,clock,t));
            }
        }
        if(hovering && showSide && !calm()){
            const card=cards.find(c=>c.key===hovering);
            if(card)paint(card.button,wears(hovering),'sit',(now/4000)%1);
        }
        if(clock.playing)kick();
        else if(hovering && !calm()) timeout=setTimeout(kick,40);
    }
})();
