(()=>{
 let state,overControls=false;
 function apply(){
   if(state)desktopOptions(overControls?{...state,mark:'system',replaceArrow:false}:state);
 }
 catHost.receive(m=>{
   if('displayHz' in m)window.catDisplay.set(m.displayHz);
   if(m.stop){window.muciBusy(false);muciStop();if(!m.state)sound.set(false)}
   // stopCat clears the old viewport. Install the target dimensions after
   // that reset and before the host's first pointer sample starts the RAF.
   if(m.viewport)window.muciExpectedViewport=m.viewport;
   if('controls' in m){
     overControls=m.controls;
     document.documentElement.style.visibility=overControls?'hidden':'';
     apply();
   }
   if(m.state){
     state=m.state; window.muciScale=state.scale;
     apply();
   }
   if(m.input&&!overControls){
     const [x,y,a,dx,dy]=m.input;
     input(x,y,state.coat,state.scale,a,dx,dy);
   }
   if('textCursor' in m)window.muciText(m.textCursor);
   if('busy' in m)window.muciBusy(m.busy);
   if('toy' in m)pinBall(m.toy);
   if('voice' in m)window.muciMeow(m.voice,m.preview===true);
 });
 // desktop.js and desktopUI.js update bounds on the next animation frame.
 // Re-pinning here would discard the ball's position and velocity.
 catHost.send('ready');
})();
