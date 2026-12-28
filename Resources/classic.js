// Shared interactive dashboard. It owns a separate renderer, never the
// desktop controller. Only the stage responds to pointer tracking.
(() => {
    'use strict';
    const demos = [
        ['移动', [['walk',4]], .3],
        ['点击', [['pawLeft',1,'click']], .27],
        ['滚动', [['roll',3,'scroll']], .86],
        ['摇晃', [['purr360',1,'purr'],['spinFall',1,'shake']], .74],
        ['休息', [['lieDown',1,'rest'],['sleep',1,'rest'],['wake',1,'rest']], .4],
        ['音量键', [['meow',1,'meow']], .4]
    ];
    const api = window.muciClassic = {configure,suspend,layout};
    const $ = id=>document.getElementById(id);
    let state, models, save, group, buttons, selected, hovering, aim;
    let suspended=false, raf, timeout, previousTime, active=-1, queue=[], clip, stillTimer;
    let prior, shown, blend=1, gaze=[0,0,0], resting=1, scale=0, lastWidth=0, lastHeight=0, cards=[];
    const C=()=>CatClips.clips;
    const sets=()=>Object.values(CatGroups);
    const species=id=>CatRig.COATS[id].animal || 'cat';
    const variants=key=>models.find(row=>species(row.variants[0].id)===key).variants;
    const wears=key=>selected===key ? state.coat : state.last[key] || variants(key)[0].id;
    const enabled=i=>demos[i][1].filter(([, ,key])=>!key || !state.off.includes(key));
    const calm=()=>state.reduced || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const limit=(v,min=-1,max=1)=>Math.max(min,Math.min(max,v));
    let closeUp=false, showSide=true, panelWidth=300;
    function applyLayout(root) {
        root.style.setProperty('--panel',panelWidth+'px');
        root.dataset.focus=String(closeUp);
        root.dataset.side=String(showSide);
        root.inert=!closeUp && !showSide;
    }
    function layout(focus,side,width) {
        if (focus===closeUp && side===showSide && width===panelWidth) return;
        closeUp=focus; showSide=side; panelWidth=width;
        if (!state) return;
        const root=$('classic');
        applyLayout(root);
        aim=hovering=null; gaze=[0,0,0]; previousTime=0;
        if (!closeUp) play(-1);
        if (showSide) paintPets();
        if (closeUp) paintMoves();
        if (root.inert || !root.matches(':hover')) interact(false);
        kick();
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
          #classic[data-focus=false],#classic[data-side=false]{grid-template-columns:minmax(0,1fr)}
          [data-focus=false] #stage,[data-side=false] #side{display:none}
          #stage{display:grid;grid-template-rows:1fr auto;min-width:0;padding:12px;border-radius:16px;background:var(--bg);border:1px solid var(--line)}
          #floor{position:relative;min-height:0;cursor:pointer}
          canvas{position:static;display:block;width:100%;height:60px}#hero{position:absolute;inset:0;width:100%;height:100%}
          #moves{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}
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
        `;
        document.head.append(style);
        const root=document.createElement('main');
        root.id='classic';
        root.innerHTML=[
          '<section id="stage" aria-label="宠物特写">',
          '<div id="floor"><div id="place"></div></div><div id="moves"></div></section>',
          '<section id="side" aria-label="宠物设置"><article>',
          '<h2><svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="5" cy="10" rx="2.1" ry="3"/><ellipse cx="10" cy="5.4" rx="2" ry="3"/><ellipse cx="16" cy="5.8" rx="2" ry="3"/><ellipse cx="20" cy="11.3" rx="2" ry="3"/><path d="M5 18q0-2 3-4l2-3c1-1.7 4-1.7 5 0l2 3c5 4 1 9-3 7q-2-1-4 0c-2 1-5 0-5-3Z"/></svg>选择宠物</h2>',
          '<div id="groups" role="group" aria-label="宠物类别"></div><div id="pets"></div>',
          '<label class="setting">毛色<span class="menu"><select id="variant"></select></span></label>',
          '<div class="setting"><label for="size">宠物大小</label><div class="size"><input type="range" id="size" min="30" max="105" step=".5"><button id="amount" title="恢复到 100%" aria-label="将宠物大小恢复到 100%"></button></div></div></article>',
          '<article><h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2v17l5-5 4.2 8 2.7-1.4-4.2-8L19 12Z" fill="currentColor"/></svg>光标标记</h2>',
          '<div id="mark" class="segmented" role="group" aria-label="光标标记"><button value="system">仅系统指针</button><button value="paw">爪印</button><button value="dot">圆点</button></div>',
          '<div class="checks"><label><input type="checkbox" id="avoidText">输入文字时让开</label>',
          '<label><input type="checkbox" id="audio">启用音效</label></div></article>',
          '<article><h2><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5h3m4 0h13M2 12h11m4 0h5M2 19h5m4 0h11"/><circle cx="7" cy="5" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="19" r="2"/></svg>外观细节</h2>',
          '<div class="checks"><label title="为当前短毛猫的毛色显示条纹"><input type="checkbox" id="stripeOn">显示条纹</label>',
          '<label title="为黑色短毛猫显示浅色描边"><input type="checkbox" id="outlineBlack">显示描边</label></div>',
          '<small id="summary" role="group" aria-label="当前设置">',
          '<span id="summaryPet"></span><span id="summarySize"></span><span id="summaryMark"></span>',
          '<span id="summaryAvoid"></span><span id="summaryAudio"></span><span id="summaryFollow"></span>',
          '<span id="summaryStripe"></span><span id="summaryOutline"></span><span id="summaryActions"></span></small>',
          '<button id="preset" title="恢复黑色短毛猫、100% 大小和爪印，开启文字避让，关闭音效。保留配色和互动设置。">恢复默认</button></article></section>'
        ].join('');
        applyLayout(root);
        if(api.interact)root.classList.add('windows');
        document.body.append(root);
        ballCanvas.remove();
        canvas.id='hero';
        $('place').replaceWith(canvas);
        buttons=demos.map(([name],i)=>{
            const button=card($('moves'),name);
            button.onpointerenter=()=>{if(active!==i) play(i)};
            button.onclick=()=>play(i);
            return button;
        });
        ['猫','狗','蜘蛛','小宠'].forEach((name,i)=>{
            const button=document.createElement('button');
            button.textContent=name;
            button.onclick=()=>{group=i; showCards();};
            $('groups').append(button);
        });
        $('floor').onpointerdown=()=>play(1);
        $('floor').onpointermove=e=>{
            const rect=canvas.getBoundingClientRect();
            aim=[e.clientX-rect.left,e.clientY-rect.top];
            if (!calm()) kick();
        };
        $('floor').onpointerleave=()=>{aim=null;gaze=[0,0,0];kick()};
        root.onpointerleave=()=>{aim=null; interact(false)};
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
            if (selected!=='cat') return;
            const id=state.coat;
            save({stripes:{[id]:{on:e.target.checked}}});
        };
        $('outlineBlack').onchange=e=>{
            if (state.coat==='black') save({outlineBlack:e.target.checked});
        };
        $('preset').onclick=()=>{
            // Also return the browser to the matching group if the coat
            // is already black and the host has no changes to echo back.
            group=sets().findIndex(list=>list.includes('cat'));
            showCards();
            save({coat:'black',size:48,mark:'paw',audio:false,avoidText:true,busyCursor:true});
        };
        const resize=new ResizeObserver(()=>{if(state){paintPets();paintMoves();kick()}});
        for (const area of [canvas,$('pets'),$('moves')]) resize.observe(area);
        document.addEventListener('visibilitychange',kick);
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',()=>{play(-1);kick()});
    }
    function interact(on) {
        if (api.interact) api.interact(on);
        else muciPostStatus(on?'inside':'outside');
    }
    function syncDetails() {
        const id=state.coat, short=selected==='cat', black=id==='black';
        const stripe=$('stripeOn'), outline=$('outlineBlack');
        stripe.disabled=!short;
        stripe.checked=short && !!CatRig.COATS[id].stripe;
        outline.disabled=!black;
        outline.checked=black && state.outlineBlack;
        const animal=models.find(m=>m.variants.some(v=>v.id===id));
        const coat=animal.variants.find(v=>v.id===id);
        const status=(on,available=true)=>available ? (on?'开启':'关闭') : '不适用';
        $('summaryPet').textContent=coat.title+animal.name;
        $('summaryMark').textContent=$('mark').querySelector('[aria-pressed=true]').textContent;
        $('summaryAvoid').textContent='文字避让'+status(state.avoidText);
        $('summaryAudio').textContent='音效'+(state.audio && state.volume===0?'静音':status(state.audio));
        $('summaryFollow').textContent=state.chase?'追随':'贴近光标';
        $('summaryStripe').textContent='条纹'+status(stripe.checked,short);
        $('summaryOutline').textContent='描边'+status(outline.checked,black);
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
        if(!before) mount();
        models=animals;
        state=settings;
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
        if (changed) { shown=prior=null;scale=0 }
        if (changed || state.paused!==before?.paused || state.reduced!==before?.reduced ||
            state.off.join()!==before?.off.join()) play(-1);
        kick();
    }
    function fit(cv) {
        const w=cv.clientWidth,h=cv.clientHeight,d=Math.min(devicePixelRatio,2);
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
        CatRig.draw(g,pose(coat,name,phase),{coat,x:w*.54,y:h*(CatNoun(species(coat))==='spider'?.73:.82),scale:size,shadow:false});
    }
    function paintMoves() {
        if (!closeUp) return;
        buttons.forEach((b,i)=>{
            const options=enabled(i);
            b.disabled=!options.length;
            const name=(options.at(-1) || demos[i][1].at(-1))[0];
            paint(b,state.coat,name,demos[i][2]);
        });
    }
    function advance() {
        prior=shown;blend=0;
        if(!queue.length) active=-1;
        const idle=state.paused?'sleep':state.off.includes('rest')?'idle':'sit';
        const [name,repeats]=queue.shift() || [idle,Infinity];
        clip={name,repeats,t:0};
        buttons.forEach((b,i)=>b.setAttribute('aria-pressed',i===active));
    }
    function play(index) {
        const steps=index<0 ? [] : enabled(index);
        if(index>=0 && !steps.length) return;
        clearTimeout(stillTimer);
        queue=steps;active=index;
        if(index>=0 && state.paused && !state.off.includes('rest')) queue.push(['lieDown',1]);
        advance();
        if(calm() && index>=0) stillTimer=setTimeout(()=>play(-1),1800);
        kick();
    }
    function suspend(value) { suspended=!!value;kick() }
    function kick() {
        clearTimeout(timeout);
        if (suspended || document.hidden || !state || !clip || (!closeUp && (!hovering || !showSide))) {
            if(raf) cancelAnimationFrame(raf);
            raf=null;
        } else if(!raf) raf=requestAnimationFrame(draw);
    }
    function draw(now) {
        raf=null;
        const dt=limit((now-(previousTime||now))/1000,0,.05), still=calm();
        previousTime=now;
        if (!closeUp) {
            if (hovering && showSide && !still) {
                const card=cards.find(c=>c.key===hovering);
                if (card) paint(card.button,wears(hovering),'sit',(now/4000)%1);
                timeout=setTimeout(kick,40);
            }
            return;
        }
        const {w,h,g}=fit(canvas);
        if(!w || !h) return;
        if (!still) {
            clip.t+=dt/C()[clip.name].duration;
            if(clip.t>=clip.repeats) advance();
        }
        const phase=still ? (active<0?.1:demos[active][2]) :
            C()[clip.name].loop ? clip.t%1 : Math.min(1,clip.t);
        let p=pose(state.coat,clip.name,phase);
        blend=still?1:Math.min(1,blend+dt/.2);
        if(prior && blend<1) p=CatPose.lerp(prior,p,blend*blend*(3-2*blend));
        shown=structuredClone(p);
        const fitScale=Math.min(h/165,w/220,5);
        const desired=fitScale*(.7+.3*(state.size-30)/75)*CatRig.ANIMALS[selected].scale;
        const resized=lastWidth!==w || lastHeight!==h;
        scale=!scale || still || resized ? desired : scale+(desired-scale)*(1-Math.exp(-dt/.08));
        lastWidth=w; lastHeight=h;
        // Place the stage once at the default 100% scale. Size changes
        // affect the illustration, never the floor or the gaze origin.
        const base=fitScale*(.7+.3*(48-30)/75);
        const x=w/2,y=h/2+30*base, sn=Math.sin(CatRig.ELEVATION);
        const target=aim && !still ? [limit((aim[0]-x)/320),limit((aim[1]-y+62*scale)/260),1] : [0,0,0];
        const factor=1-Math.exp(-dt/.1);
        gaze=gaze.map((v,i)=>v+(target[i]-v)*factor);
        const atRest=active<0 && clip.name!=='sleep';
        resting+=((atRest?1:0)-resting)*factor;
        const k=resting*gaze[2];
        p.head.yaw+=k*limit(gaze[0]*.95+Math.PI*3/16,-.35,1.1);
        p.head.pitch+=k*gaze[1]*.22;
        p.eyes.lookX+=k*gaze[0]*.8;
        p.eyes.lookY-=k*gaze[1]*.6;
        g.fillStyle=state.paused?'#b9bab6':'#efb646';
        g.beginPath();g.ellipse(x,y,88*base,88*base*sn,0,0,7);g.fill();
        // Rig and tap target share a fixed origin. Neither gaze nor a
        // transition between poses should move the stage underneath them.
        const unit=scale*Math.SQRT1_2, ox=x+15*base*Math.SQRT1_2, oy=y-15*base*Math.SQRT1_2*sn;
        if(!state.paused && state.mark!=='system'){
            const {reach,hit}=C().pawLeft;
            const press=clip.name==='pawLeft'?Math.max(0,1-Math.abs(phase-hit)/.2):0;
            window.muciPaintMark(g,state.coat,state.mark,state.ink[state.mark],
                ox+(reach.x-reach.z)*unit,oy+(reach.x+reach.z)*unit*sn,26*scale,press);
        }
        CatRig.draw(g,p,{x:ox,y:oy,scale,view:[0,0,w,h]});
        if(still) return;
        for (const {button,key} of cards) if(showSide && (key===selected || key===hovering))
            paint(button,wears(key),'sit',(now/4000)%1);
        const moving=gaze.some((v,i)=>Math.abs(v-target[i])>.01);
        if(active>=0 || moving || blend<1 || Math.abs(scale-desired)>.002) kick();
        else timeout=setTimeout(kick,state.paused || !document.hasFocus()?55:25);
    }
})();
