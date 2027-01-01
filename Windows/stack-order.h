#pragma once
// Verify live order promptly. If no new frame has been composed by the
// next interval, refresh the existing visual once from the normal timer.
// A failed window-opacity update gets a single retry instead.
struct VisualRepair {
 using Time=unsigned long long;
 Time due=0,expires=0;
 // Zero awaits verification, positive is a verification timestamp
 // in QPC ticks and -1 means the opacity update failed.
 long long verifiedAt=0;
 // Extra composition only across the next two display intervals.
 // Clamp a broken or missing mode rather than run a long animation.
 static double coverage(unsigned hz){
  const unsigned rate=hz<30?60:(hz>1000?1000:hz);
  return 2.0/rate;
 }
 static unsigned period(unsigned hz){
  unsigned interval=hz>1?1000/hz:16;
  if(interval<2)interval=2;
  if(interval>33)interval=33;
  return interval;
 }
 void arm(Time now,unsigned hz){
  const auto interval=period(hz);
  if(verifiedAt||!due||now>expires)due=now+interval/2;
  verifiedAt=0;
  expires=now+interval*2+12;
 }
 // The normal pump checks integer milliseconds rounded down. Wait
 // a full period after the actual verification, even when the first
 // tick hit the end of a millisecond. This never paces input or drawing.
 static unsigned probeDelay(unsigned hz){
  const auto rate=hz>1?hz:60;
  return 2+999/rate;
 }
 void observe(Time now,unsigned hz,long long stamp){
  if(!stamp)return;
  verifiedAt=stamp;
  const auto interval=period(hz);
  due=now+probeDelay(hz);
  expires=due+interval+12;
 }
 static bool behind(long long checked,long long lastFrame){
  // An unavailable clock is not evidence of a delayed frame.
  return checked>0 && lastFrame>0 && lastFrame<checked;
 }
 bool ready(Time now,bool verified){
  if(due&&now>expires)cancel();
  return due && ((verified && !verifiedAt) || now>=due);
 }
 bool take(Time now,bool verified=false){
  if(!ready(now,verified))return false;
  cancel();
  return true;
 }
 void cancel(){due=expires=0;verifiedAt=0;}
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
 // A reorder can be observed before either the rank or pinned bit.
 // This only requests a second read. The live scan still decides whether
 // the peer is visible, eligible and actually above the host.
 static bool confirm(Handle above,Handle focus,bool pinned,bool reorder,bool verifying){
  if(verifying||!focus)return false;
  return pinned ? above!=focus : reorder;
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
