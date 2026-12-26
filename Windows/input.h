#pragma once
#include <stdint.h>

// Mirror Sources/Sound.swift VolumeGate. Always advance the baseline, including
// suppressed readings and device startup. -1 means no change to announce.
struct VolumeGate {
 float level=0;
 bool muted=false,valid=false,signalled=false;
 uint64_t ready=0,last=0;
 void reset(uint64_t now,bool switching){
  valid=signalled=false;ready=now+(switching?450:0);
 }
 int update(float v,bool mute,uint64_t now){
  bool before=muted||level==0,silent=mute||v==0;
  bool changed=valid&&(mute!=muted||v-level>.0001f||level-v>.0001f||(level==0)!=(v==0));
  int loud=!silent&&v>=level;
  level=v;muted=mute;valid=true;
  if(!changed||now<ready||(signalled&&now-last<760&&!(before&&!silent)))return -1;
  signalled=true;last=now;return loud;
 }
};

// Match at most one copy from the other Windows input path. Never collapse
// two packets from one device, even if their timestamps have the same tick.
struct WheelPairs {
 struct Item { uint32_t time; int delta; bool horizontal,hook; };
 Item events[32]{};
 unsigned next=0;
 bool accept(uint32_t time,int delta,bool horizontal,bool hook){
  if(!delta)return false;
  for(auto& e:events){
   int32_t dt=(int32_t)(time-e.time);
   if(e.delta==delta&&e.horizontal==horizontal&&e.hook!=hook&&dt>=-16&&dt<=16){
    e.delta=0;return false;
   }
  }
  events[next++%32]={time,delta,horizontal,hook};
  return true;
 }
 static int pixels(int delta,bool horizontal){return horizontal?delta:-delta;}
};
inline bool inputChecks(){
 VolumeGate g;
 if(g.update(.5f,false,0)!=-1||g.update(.55f,false,10)!=1||g.update(.52f,false,100)!=-1)return false;
 if(g.update(.52f,true,800)!=0||g.update(.52f,false,830)!=1)return false;
 g.reset(900,true);
 if(g.update(.3f,false,905)!=-1||g.update(.9f,false,1299)!=-1||g.update(.6f,false,1350)!=0)return false;
 WheelPairs w;
 return w.accept(1,1,false,true)&&!w.accept(2,1,false,false)&&w.accept(2,1,false,true)
  &&w.accept(2,-1,false,true)&&w.accept(2,-1,true,false)&&!w.accept(3,-1,false,false)
  &&w.accept(50,-1,false,false)&&w.pixels(120,false)==-120&&w.pixels(-1,false)==1&&w.pixels(1,true)==1;
}
