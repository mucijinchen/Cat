#pragma once
#include <stdint.h>

// A raw button-up can be lost across input desktops. Reconcile Cat's own
// gesture only after the physical button has remained up for several ticks.
struct LeftButton {
 bool down=false;
 uint64_t lastDown=0;
 void set(bool pressed,uint64_t now){down=pressed;lastDown=now;}
 bool missingUp(bool physical,uint64_t now){
  if(!down)return false;
  if(physical)lastDown=now;
  return now-lastDown>=64;
 }
};

// Mirror Sources/Sound.swift VolumeGate. Always advance the baseline, including
// suppressed readings and device startup. -1 means no change to announce.
struct VolumeGate {
 static constexpr int animationOnly=2;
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
  if(!changed||now<ready)return -1;
  // Mute may arrive just after a level change. Never reserve the next audible slot.
  if(silent)return before?-1:animationOnly;
  if(signalled&&now-last<760&&!before)return -1;
  signalled=true;last=now;return loud;
 }
};

// The desktop has one passive input path. Windows wheel-up is positive,
// while the controller and the playground use positive for down.
inline int wheelPixels(int delta,bool horizontal){return horizontal?delta:-delta;}
inline bool inputChecks(){
 VolumeGate g;
 if(g.update(.5f,false,0)!=-1||g.update(.55f,false,10)!=1||g.update(.52f,false,100)!=-1)return false;
 if(g.update(.52f,true,800)!=VolumeGate::animationOnly||g.last!=10||g.update(.52f,false,830)!=1)return false;
 if(g.update(0,false,840)!=VolumeGate::animationOnly||g.last!=830||g.update(0,true,850)!=-1)return false;
 if(g.update(.41f,false,870)!=1)return false;
 g.reset(900,true);
 if(g.update(.3f,false,905)!=-1||g.update(.9f,false,1299)!=-1||g.update(.6f,false,1350)!=0)return false;
 return wheelPixels(120,false)==-120&&wheelPixels(-1,false)==1&&wheelPixels(1,true)==1;
}
