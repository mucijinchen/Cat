#pragma once
// HWND updates and redirected surface updates may be sampled on different
// presents. The posted rank check can publish as soon as the overlay is
// clear. The existing timer is a fallback if the message is coalesced or
// lost. Never consume a publication while a competing window is in front.
struct VisualRepair {
 using Time=unsigned long long;
 Time due=0,expires=0;
 // Zero is a new promotion. A positive timestamp marks an accepted
 // commit and -1 means that the first submission failed. No repeating
 // repaint loop: the next probe consumes the timestamp exactly once.
 long long submission=0;
 static unsigned period(unsigned hz){
  unsigned interval=hz>1?1000/hz:16;
  if(interval<2)interval=2;
  if(interval>33)interval=33;
  return interval;
 }
 void arm(Time now,unsigned hz){
  const auto interval=period(hz);
  if(submission||!due||now>expires)due=now+interval/2;
  submission=0;
  expires=now+interval*2+12;
 }
 void observe(Time now,unsigned hz,long long stamp){
  if(!stamp)return;
  submission=stamp;
  const auto interval=period(hz);
  due=now+interval;
  expires=due+interval+12;
 }
 static bool needsRetry(long long sent,long long lastFrame){
  // An unavailable clock is not evidence of a delayed frame.
  return sent<0 || (lastFrame>0 && lastFrame<sent);
 }
 bool ready(Time now,bool verified){
  if(due&&now>expires)cancel();
  return due && ((verified && !submission) || now>=due);
 }
 bool take(Time now,bool verified=false){
  if(!ready(now,verified))return false;
  cancel();
  return true;
 }
 void cancel(){due=expires=0;submission=0;}
};

// The window manager can report a focus change, then promote the peer
// later. A previous repair must never suppress the first response to a
// new peer. Back off only if that same peer keeps reasserting itself.
template<class Handle> struct StackOrder {
 using Time=unsigned long long;
 Handle lastAbove{},lastFocus{},rival{};
 Time nextScan{},burstStart{},lastRepair{};
 bool focusPinned=false,released=false;
 unsigned burst=0;
 bool scan(Handle above,Handle focus,bool pinned,Time now,bool notified){
  const bool changed=above!=lastAbove||focus!=lastFocus||focusPinned!=pinned;
  if(!changed&&!notified&&now<nextScan)return false;
  // A real return to the normal band separates two promotions.
  // Keep the guard when the same topmost peer only changes its rank.
  if(focus==rival && !pinned)released=true;
  lastAbove=above;lastFocus=focus;focusPinned=pinned;
  nextScan=now+50; // fallback for an unchanged chain of hidden shell windows
  return true;
 }
 bool repair(Handle peer,Time now,unsigned hz=0){
  const unsigned rate=hz>1?hz:60;
  // QPC samples are truncated to milliseconds. Consecutive 60 Hz
  // intervals may read 16 or 17, and 64 Hz intervals 15 or 16.
  const Time interval=rate>=1000?1:1000/rate;
  if(rival!=peer||now-burstStart>=250||(released&&now-lastRepair>=interval)){
   rival=peer;burstStart=now;burst=0;
  }
  nextScan=0; // verify the result on the next tick, even if a call failed
  // A foreground window can be promoted once per display interval
  // while it is being moved. These aren't necessarily a feedback loop.
  // Allow a short run of distinct refreshes after the three free repairs.
  // Sub-frame reassertions still have to wait, and sustained contention
  // eventually uses the original 50 ms ceiling, even on fast monitors.
  const Time hold=burst>=8||interval>50?50:interval;
  if(burst>=3 && now-lastRepair<hold)return false;
  // Consume a release only when this request is actually admitted.
  released=false;
  lastRepair=now;++burst;
  return true;
 }
};
