// Shared interactive dashboard. It owns a separate renderer, never the
// desktop controller. Imported data is parsed and whitelisted before IPC.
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
    function colour(text) {
        if (typeof text !== 'string') return null;
        const hex = text.trim().replace(/^#/,'').toLowerCase();
        if (/^[0-9a-f]{6}$/.test(hex)) return '#'+hex;
        if (/^[0-9a-f]{3}$/.test(hex)) return '#'+hex.replace(/./g,'$&$&');
        const rgb = text.trim().replace(/^rgb\((.*)\)$/i,'$1').trim().split(/(?:\s*,\s*|\s+)/);
        if (rgb.length!==3 || !rgb.every(v=>/^\d{1,3}$/.test(v) && Number(v)<256)) return null;
        return '#'+rgb.map(v=>Number(v).toString(16).padStart(2,'0')).join('');
    }
    function migrate(text) {
        if (typeof text!=='string' || text.length>32768) return null;
        let s;
        try { s=JSON.parse(text); } catch { return null; }
        if (typeof s?.coat!=='string' || !Object.hasOwn(CatRig.COATS,s.coat)) return null;
        const edit = {coat:s.coat};
        if (Number.isFinite(s.size)) edit.size = Math.max(30, Math.min(105,75*s.size));
        if (s.mark==='dot' || s.mark==='paw') edit.mark=s.mark;
        if (typeof s.sound==='boolean') edit.audio=s.sound;
        if (Array.isArray(s.off)) edit.off=['click','drag','scroll','shake','purr','rest','meow'].filter(k=>s.off.includes(k));
        edit.last={};
        for (const [pet,list] of Object.entries(CatColours)) {
            if (list.includes(s.last?.[pet])) edit.last[pet]=s.last[pet];
        }
        edit.last[CatRig.COATS[s.coat].animal || 'cat']=s.coat;
        edit.ink={};
        for (const key of ['dot','paw']) {
            const c=s.ink?.[key];
            if (c===null || colour(c)) edit.ink[key]=colour(c);
        }
        edit.stripes={};
        for (const id of CatColours.cat) {
            const v=s.stripes?.[id];
            if (typeof v?.on==='boolean') edit.stripes[id]={on:v.on,ink:colour(v.ink)};
        }
        // Pause is session-only. Arrow replacement requires explicit consent.
        return edit;
    }
    const api = window.muciClassic = {colour,migrate,configure,suspend,imported,picked};
    const $ = id=>document.getElementById(id);
    let state, models, save, group, buttons, selected, hovering, aim, pickTarget;
    let suspended=false, raf, timeout, previousTime, active=-1, queue=[], clip, stillTimer;
    let prior, shown, blend=1, gaze=[0,0,0], resting=1, scale=0, cards=[];
    const C=()=>CatClips.clips;
    const sets=()=>Object.values(CatGroups);
    const species=id=>CatRig.COATS[id].animal || 'cat';
    const variants=key=>models.find(row=>species(row.variants[0].id)===key).variants;
    const wears=key=>selected===key ? state.coat : state.last[key] || variants(key)[0].id;
    const enabled=i=>demos[i][1].filter(([, ,key])=>!key || !state.off.includes(key));
    const calm=()=>state.reduced || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const limit=(v,min=-1,max=1)=>Math.max(min,Math.min(max,v));
    function mount() {
        const style=document.createElement('style');
        style.textContent=[
          ':root{font:13px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color-scheme:light dark;--fg:#25251f;--muted:#64645c;--bg:#f3f3ef;--card:#fff;--line:#deded6;--accent:#eaac35}',
          '@media(prefers-color-scheme:dark){:root{--fg:#f6f5ed;--muted:#bcbdb3;--bg:#242523;--card:#333533;--line:#50524f}}',
          '*{box-sizing:border-box}body{color:var(--fg)}#classic{display:grid;grid-template-columns:minmax(340px,1fr) minmax(296px,36%);padding:12px;height:100vh;gap:16px;background:var(--bg);border-radius:16px;overflow:auto}',
          '#stage{display:grid;grid-template-rows:auto 1fr auto;min-width:0;min-height:300px;padding:6px}h2{font-size:19px;margin:3px 0 6px}p{margin:4px 0 9px;color:var(--muted);line-height:1.55}',
          '#floor{position:relative;min-height:150px;cursor:pointer}canvas{position:static;display:block;width:100%;height:60px}#hero{position:absolute;inset:0;width:100%;height:100%}',
          '#side{overflow:auto;background:var(--card);border-radius:12px;padding:14px}#side>div,#moves{display:flex;gap:6px;align-items:center;margin:7px 0}#moves{display:grid;grid-template-columns:repeat(6,1fr)}',
          'button,input,select,textarea{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px;min-width:0;accent-color:var(--accent)}button{cursor:pointer;flex:1}button:hover{border-color:var(--accent)}button:disabled{opacity:.42;cursor:default}button[aria-pressed=true]{background:#ffebbd;color:#4e3718;border-color:var(--accent)}',
          '#moves button,#pets button{font-size:12px;padding:2px 0 8px}#pets canvas{height:69px}#side label{display:flex;align-items:center;gap:6px;margin:6px 0}#side select,#size,#code{flex:1}input[aria-invalid=true]{border-color:#da4b39}#wheel{width:40px;height:30px;padding:2px}',
          'hr{border:none;border-bottom:1px solid var(--line);margin:12px 0}summary{cursor:pointer}textarea{width:100%;resize:vertical;margin:6px 0}#status{color:var(--muted);min-height:18px;margin-top:7px}#chip{width:14px;height:14px;border-radius:50%;border:1px solid var(--line)}',
          '@media(max-width:745px){#classic{padding:4px;gap:5px;grid-template-columns:minmax(280px,1fr) 270px}#moves{grid-template-columns:repeat(3,1fr)}#moves canvas{height:37px}#side{padding:9px}}'
        ].join('\n');
        document.head.append(style);
        const root=document.createElement('main');
        root.id='classic';
        root.innerHTML=[
          '<section id="stage"><div><h2>经典试玩</h2><p>移动指针和它对视，点一下地面让它伸爪。把指针停在动作上即可预览。</p></div>',
          '<div id="floor"><div id="place"></div></div><div id="moves"></div></section>',
          '<section id="side"><b>选择宠物</b><div id="groups"></div><div id="pets"></div>',
          '<label>外观<select id="variant"></select></label><label>大小<input type="range" id="size" min="30" max="105" step=".75"><output id="amount"></output></label>',
          '<hr><label>点击位置<select id="mark"><option value="system">仅系统指针</option><option value="paw">爪印</option><option value="dot">圆点</option></select></label>',
          '<label><input type="checkbox" id="replaceArrow">用标记替换普通箭头</label><label><input type="checkbox" id="avoidText">经过文字光标时让开</label>',
          '<label><input type="checkbox" id="audio">启用音效</label><hr>',
          '<div><span id="chip"></span><select id="target" aria-label="调色对象"><option value="paw">爪印</option><option value="dot">圆点</option><option value="stripe">条纹</option></select><button id="match">随毛色</button></div>',
          '<div><input type="color" id="wheel" aria-label="色板"><input id="code" placeholder="#18c 或 28, 127, 196" aria-label="颜色代码" maxlength="32"><button id="apply">应用</button><button id="drop">吸管</button></div>',
          '<hr><button id="preset">原版默认</button><p>黑猫、48、爪印替换箭头、文字避让、音效关。保留你的自定义配色和互动设置。</p>',
          '<details><summary>导入 Cat Cursor 偏好</summary><p>粘贴原版 cat-cursor 的 JSON。只更新外观、大小、音效和动作开关。</p>',
          '<button id="read">读取本机原版偏好</button><textarea id="prefs" rows="3" maxlength="32768" placeholder="粘贴 JSON" aria-label="旧偏好"></textarea><button id="load">确认导入</button></details><div id="status" role="status"></div></section>'
        ].join('');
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
        root.onpointermove=e=>{
            const rect=canvas.getBoundingClientRect();
            aim=[e.clientX-rect.left,e.clientY-rect.top];
            if (!calm()) kick();
        };
        root.onpointerleave=()=>{aim=null; if(!pickTarget) interact(false)};
        root.onpointerenter=()=>interact(true);
        window.addEventListener('blur',()=>{ if(!pickTarget) interact(false) });
        window.addEventListener('focus',()=>{if(root.matches(':hover'))interact(true)});
        $('variant').onchange=e=>save({coat:e.target.value});
        $('size').oninput=e=>{ $('amount').value=Math.round(+e.target.value/48*100)+'%' };
        $('size').onchange=e=>save({size:+e.target.value});
        for (const key of ['audio','avoidText','replaceArrow']) $(key).onchange=e=>save({[key]:e.target.checked});
        $('mark').onchange=e=>{
            if (e.target.value!=='system') $('target').value=e.target.value;
            save({mark:e.target.value});
        };
        $('preset').onclick=()=>save({coat:'black',size:48,mark:'paw',audio:false,replaceArrow:true,avoidText:true,busyCursor:true});
        $('target').onchange=syncColour;
        $('match').onclick=()=>setColour(destination(),null);
        $('wheel').onchange=e=>setColour(destination(),e.target.value);
        $('code').oninput=e=>e.target.setAttribute('aria-invalid',!colour(e.target.value));
        $('code').onkeydown=e=>{if(e.key==='Enter') $('apply').click()};
        $('apply').onclick=()=>{
            const c=colour($('code').value);
            if (c) setColour(destination(),c);
            else $('status').textContent='请输入三位或六位色值，或 0 到 255 的 RGB 三个分量。';
        };
        $('drop').hidden=!!api.interact&&!window.EyeDropper;
        $('drop').onclick=async()=>{
            if(pickTarget) return;
            pickTarget=destination();
            if (!api.interact) return muciPostStatus('eyedropper');
            interact(true);
            try { picked((await new EyeDropper().open()).sRGBHex) }
            catch { picked(null) }
        };
        $('read').hidden=!!api.interact;
        $('read').onclick=()=>muciPostStatus('import');
        $('load').onclick=()=>{
            const edit=migrate($('prefs').value);
            if (!edit) return imported(null,true);
            save(edit);
            $('prefs').value='';
            $('status').textContent='已应用旧偏好。';
        };
        new ResizeObserver(()=>{if(state){redraw();kick()}}).observe(canvas);
        document.addEventListener('visibilitychange',kick);
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',()=>{play(-1);kick()});
    }
    function interact(on) {
        if (api.interact) api.interact(on);
        else muciPostStatus(on?'inside':'outside');
    }
    function destination() { return {key:$('target').value,id:state.coat} }
    function setColour({key,id},ink) {
        if(key==='stripe') save({stripes:{[id]:{on:true,ink}}});
        else save({ink:{[key]:ink}});
        $('status').textContent='';
    }
    function syncColour() {
        const {key,id}=destination();
        const value=key==='stripe' ? state.stripes[id]?.ink || CatRig.COATS[id].tabby : state.ink[key] || PawPrints.match(id);
        $('wheel').value=$('code').value=colour(value) || '#2b2b2e';
        $('chip').style.background=$('code').value;
        $('code').removeAttribute('aria-invalid');
    }
    function picked(c) {
        if (pickTarget && colour(c)) setColour(pickTarget,colour(c));
        pickTarget=null;
        if (!$('classic').matches(':hover') || !document.hasFocus()) interact(false);
    }
    function imported(text,pasted=false) {
        const ok=migrate(text);
        if(ok) $('prefs').value=text;
        $('status').textContent=ok?'已读取，确认导入后才会应用。':pasted?'偏好无效，未更改任何设置。':'未找到可导入的原版偏好，可粘贴 JSON。';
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
            paint(button,wears(key),'sit',0);
            return {button,key};
        });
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
        $('size').value=state.size;
        $('amount').value=Math.round(state.size/48*100)+'%';
        $('variant').replaceChildren(...variants(selected).map(v=>new Option(v.title,v.id)));
        $('variant').value=state.coat;
        $('mark').value=state.mark;
        for (const key of ['audio','avoidText','replaceArrow']) $(key).checked=state[key];
        $('replaceArrow').disabled=state.mark==='system';
        $('target').options[2].disabled=selected!=='cat';
        if (before?.mark!==state.mark || (selected!=='cat' && $('target').value==='stripe'))
            $('target').value=state.mark==='dot'?'dot':'paw';
        if (!before || before.coat!==state.coat || before.mark!==state.mark ||
            JSON.stringify([before.ink,before.stripes])!==JSON.stringify([state.ink,state.stripes])) syncColour();
        redraw();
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
    function redraw() {
        showCards();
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
        if (suspended || document.hidden || !state || !clip) {
            if(raf) cancelAnimationFrame(raf);
            raf=null;
        } else if(!raf) raf=requestAnimationFrame(draw);
    }
    function draw(now) {
        raf=null;
        const dt=limit((now-(previousTime||now))/1000,0,.05), still=calm();
        previousTime=now;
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
        const desired=Math.min(h/165,w/220,5)*(.7+.3*(state.size-30)/75)*CatRig.ANIMALS[selected].scale;
        scale=!scale || still ? desired : scale+(desired-scale)*(1-Math.exp(-dt/.08));
        const x=w/2,y=h/2+30*scale, sn=Math.sin(CatRig.ELEVATION);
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
        g.beginPath();g.ellipse(x,y,88*scale,88*scale*sn,0,0,7);g.fill();
        if(!state.paused && state.mark!=='system'){
            const reach=C().pawLeft.reach, unit=scale*Math.SQRT1_2;
            const press=clip.name==='pawLeft'?Math.max(0,1-Math.abs(phase-.5)/.2):0;
            window.muciPaintMark(g,state.coat,state.mark,state.ink[state.mark],
                x+(reach.x-reach.z)*unit,y+(reach.x+reach.z)*unit*sn,26*scale,press);
        }
        const shift=15*resting*scale*Math.SQRT1_2;
        CatRig.draw(g,p,{x:x+shift,y:y-shift*sn,scale,view:[0,0,w,h]});
        if(still) return;
        for (const {button,key} of cards) if(key===selected || key===hovering)
            paint(button,wears(key),'sit',(now/4000)%1);
        const moving=gaze.some((v,i)=>Math.abs(v-target[i])>.01);
        if(active>=0 || moving || blend<1 || Math.abs(scale-desired)>.002) kick();
        else timeout=setTimeout(kick,state.paused || !document.hasFocus()?55:25);
    }
})();
