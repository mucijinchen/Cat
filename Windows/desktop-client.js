(()=>{
 let state,ball=false;
 addEventListener('error',()=>catHost.send('renderFailed'));
 catHost.receive(m=>{
   if(m.stop){muciStop();if(!m.state)sound.set(false)}
   if(m.state){
     state=m.state; window.muciScale=state.scale;
     desktopOptions(state);
   }
   if(m.input){
     const [x,y,a,dx,dy]=m.input;
     input(x,y,state.coat,state.scale,a,dx,dy);
   }
   if('toy' in m){ball=m.toy;pinBall(ball)}
   if('voice' in m)cat?.meow(m.voice);
 });
 addEventListener('resize',()=>{cat?.setBounds(innerWidth,innerHeight);if(ball)pinBall(true)});
 catHost.send('ready');
})();
