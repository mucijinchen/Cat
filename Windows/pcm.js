// Fallback for a suspended WebView2 AudioContext. Reuse the decoded recording,
// render mono PCM off the animation thread, and keep looping in WinMM.
(()=>{
 if(!window.chrome?.webview)return;
 const send=s=>window===window.top?chrome.webview.postMessage(s):parent.postMessage({pcm:s},'*');
 const seq=[0,0];
 window.catPCM={
  stop(i){seq[i]++;send('pcm:'+i+':')},
  start(buffer,rate,gain,range){
   const i=Number(!!range),id=++seq[i];
   const [offset,seconds]=range||[0,buffer.duration];
   const context=new OfflineAudioContext(1,Math.ceil(24000*seconds/rate),24000);
   const src=context.createBufferSource(),node=context.createGain();
   src.buffer=buffer;src.playbackRate.value=rate;node.gain.value=gain;
   src.connect(node).connect(context.destination);src.start(0,offset,seconds);
   context.startRendering().then(rendered=>{
    if(seq[i]!==id)return;
    const input=rendered.getChannelData(0),pcm=new Int16Array(input.length);
    for(let j=0;j<pcm.length;j++)pcm[j]=Math.round(Math.max(-1,Math.min(1,input[j]))*32767);
    const b=new Uint8Array(pcm.buffer);
    let text='';
    for(let j=0;j<b.length;j+=8192)text+=String.fromCharCode(...b.subarray(j,j+8192));
    send('pcm:'+i+':'+btoa(text));
   }).catch(e=>console.error(e));
   return {stop(){if(seq[i]===id)window.catPCM.stop(i)}};
  }
 };
})();
