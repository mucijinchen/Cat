#include "refresh.h"
#include "stack-order.h"
#include <stdio.h>
int main(){
 VisualRepair pending;
 const unsigned testedHz[]={60,64,120,144,240,360};
 for(auto hz:testedHz){
  const auto span=VisualRepair::coverage(hz);
  if(span*hz<1.9999||span*hz>2.0001||
     VisualRepair::coverage(0)!=VisualRepair::coverage(60)||
     VisualRepair::coverage(100000)!=.002)return 49;
  if(pending.take(999))return 30;
  pending.arm(1000,hz);
  if(pending.take(1000))return 31;
  pending.arm(1001,hz);
  if(!pending.take(1010)||pending.take(1015))return 32;
  pending.arm(1020,hz);pending.cancel();
  if(pending.take(1030))return 33;
  pending.arm(1040,hz);
  if(pending.take(1100))return 34;
  // A posted verification can check opacity on the very same
  // tick. A later timer must never repeat the same check twice.
  pending.arm(1200,hz);
  if(pending.ready(1200,false)||!pending.ready(1200,true))return 35;
  if(!pending.take(1200,true)||pending.take(1210))return 36;
  // An obstructed verification only queries readiness. Another
  // promotion coalesces with it. Losing the post keeps timer fallback.
  pending.arm(1300,hz);
  if(!pending.ready(1300,true))return 37;
  pending.arm(1301,hz);
  if(!pending.ready(1309,false)||!pending.take(1310)||pending.take(1310,true))return 38;
  pending.arm(1400,hz);pending.cancel();
  if(pending.take(1400,true))return 39;
  pending.arm(1500,hz);
  if(pending.ready(1600,true)||pending.take(1600))return 40;
  const auto step=VisualRepair::probeDelay(hz);
  // No false late-frame report for any fractional starting millisecond.
  if((step-1)*hz<1000||(step-2)*hz>=1000)return 46;
  pending.observe(2000,hz,155);
  if(pending.take(2000+step-1,true)||!pending.take(2000+step)||
     pending.take(2001+step)||pending.verifiedAt)return 41;
  pending.observe(2040,hz,200);
  pending.arm(2041,hz);
  if(pending.verifiedAt||!pending.take(2041,true))return 42;
  pending.observe(2100,hz,-1);pending.cancel();
  if(pending.take(2120)||pending.verifiedAt)return 43;
  pending.observe(2200,hz,206);
  if(pending.take(2300,true)||pending.verifiedAt)return 44;
  if(VisualRepair::behind(-1,0)||!VisualRepair::behind(155,154)||
     VisualRepair::behind(155,155)||VisualRepair::behind(155,159)||
     VisualRepair::behind(155,0))return 45;
 }
 puts("PASS bounded composition repair, reentry, screen change and expiry");
 StackOrder<int> z;
 if(!z.confirm(0,1,false,true,false)||!z.confirm(9,1,false,true,false)||
    !z.confirm(9,1,true,false,false)||z.confirm(0,1,false,false,false)||
    z.confirm(0,0,false,true,false)||z.confirm(1,1,true,true,false)||
    z.confirm(9,1,false,true,true)||z.confirm(9,1,true,true,true))return 47;
 puts("PASS one-shot confirmation of an early desktop reorder before a foreground promotion");
 // A pinned peer can change while focus and the first hidden neighbor stay fixed.
 if(!z.scan(9,1,false,10,false)||z.scan(9,1,false,11,false))return 10;
 if(!z.scan(9,1,true,12,false)||!z.scan(9,1,true,13,true))return 11;
 if(!z.repair(1,13)||!z.scan(9,1,true,14,false))return 12;
 // Rapid reassertions by the same rival back off. A new rival is immediate.
 if(!z.repair(1,15)||!z.repair(1,17)||z.repair(1,19)||!z.repair(2,20))return 13;
 if(!z.scan(9,1,true,21,false)||z.scan(9,1,true,22,false)||!z.scan(9,1,true,71,false))return 14;
 if(!z.scan(9,3,true,72,false)||!z.scan(4,3,true,73,false))return 15;
 puts("PASS late promotion, reorder notification, foreground change, fallback and per-window contention");
 RefreshMode desk,studio;
 unsigned rates[]={0,1,50,60,64,75,90,120,144,165,240,360,480,500,60,0};
 for(auto speed:rates){
  // The previous 50 ms guard delayed the fourth normal promotion at
  // 60, 64 and 120 Hz. Keep the bounded guard for a real feedback loop.
  StackOrder<int> shortRun;
  auto frame=(1000+(speed>1?speed:60)-1)/(speed>1?speed:60);
  for(unsigned i=0;i<6;i++){
   if(!shortRun.repair(1,1000+i*frame,speed))return 16;
   if(i>=2&&shortRun.repair(1,1000+i*frame+1,speed))return 17;
  }
  if(!shortRun.repair(2,1000+5*frame+1,speed))return 18;
  StackOrder<int> quantized;
  for(unsigned i=0;i<8;i++){
   auto t=2000+1000*i/(speed>1?speed:60);
   if(!quantized.repair(1,t,speed))return 22;
  }
  StackOrder<int> separate;
  for(unsigned i=0;i<14;i++){
   auto t=5000+1000*i/(speed>1?speed:60);
   separate.scan(9,1,false,t-1,true);
   separate.scan(1,1,true,t,true);
   if(!separate.repair(1,t,speed))return 23;
  }
  // If a peer goes back to the ordinary band and pins itself very
  // quickly, a rejected early notification must not consume the release.
  StackOrder<int> resumed;
  for(unsigned i=0;i<8;i++)if(!resumed.repair(1,1000+i*frame,speed))return 24;
  const auto base=1000+7*frame;
  resumed.scan(9,1,false,base+1,true);
  resumed.scan(1,1,true,base+1,true);
  if(resumed.repair(1,base+1,speed))return 25;
  if(!resumed.repair(1,base+frame,speed))return 26;
  StackOrder<int> fight;
  for(unsigned i=0;i<8;i++)if(!fight.repair(1,1000+i*frame,speed))return 19;
  if(fight.repair(1,1000+8*frame,speed))return 20;
  if(!fight.repair(1,1000+7*frame+50,speed))return 21;
  studio.update(144);desk.update(speed);
  if(studio.hz!=144||desk.hz!=(speed>1?speed:0))return 1;
  long long freq=10000000, n=0, last=0;
  for(long long t=0;t<=freq;t+=1000)if(desk.due(t-last,freq)){last=t;n++;}
  if(n<speed||n<220||n>static_cast<long long>(desk.sampleRate()))return 2;
  studio.update(60);
  if(desk.hz!=(speed>1?speed:0)||studio.hz!=60)return 3;
 }
 puts("PASS independent display switches, unknown modes, RAWINPUT timing through 500 Hz (simulated)");
}
