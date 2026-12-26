// A suspended WebView2 AudioContext can still render the decoded recording
// offline. The nested scene relays packets through its current studio frame.
(()=>{
 const main=window===window.top;
 if(main?!window.chrome?.webview:!window.parent)return;
 function send(packet){
   try{
     if(main)chrome.webview.postMessage(packet);
     else parent.postMessage({route:location.search,pcm:packet},'*');
   }catch{} // The old WebView can disappear while offline rendering completes.
 }
 const seq=[0,0];
 window.catPCM={
  stop(i){seq[i]++;send('pcm:'+i+':')},
  start(buffer,rate,gain,range){
   const i=Number(!!range),id=++seq[i];
   // A device reset can reject startRendering or throw before it returns.
   // Keep a usable stop handle in either case and never stop a newer clip.
   const stop=()=>{if(seq[i]===id)window.catPCM.stop(i)};
   try{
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
    }).catch(stop);
   }catch{stop()}
   return {stop};
  }
 };
})();
