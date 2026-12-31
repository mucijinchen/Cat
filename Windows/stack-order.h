#pragma once
// The window manager can report a focus change, then promote the peer
// later. A previous repair must never suppress the first response to a
// new peer. Back off only if that same peer keeps reasserting itself.
template<class Handle> struct StackOrder {
 using Time=unsigned long long;
 Handle lastAbove{},lastFocus{},rival{};
 Time nextScan{},burstStart{},lastRepair{};
 bool focusPinned=false;
 unsigned burst=0;
 bool scan(Handle above,Handle focus,bool pinned,Time now,bool notified){
  const bool changed=above!=lastAbove||focus!=lastFocus||focusPinned!=pinned;
  if(!changed&&!notified&&now<nextScan)return false;
  lastAbove=above;lastFocus=focus;focusPinned=pinned;
  nextScan=now+50; // fallback for an unchanged chain of hidden shell windows
  return true;
 }
 bool repair(Handle peer,Time now,unsigned hz=0){
  if(rival!=peer||now-burstStart>=250){
   rival=peer;burstStart=now;burst=0;
  }
  nextScan=0; // verify the result on the next tick, even if a call failed
  // A foreground window can be promoted once per display interval
  // while it is being moved. These aren't necessarily a feedback loop.
  // Allow a short run of distinct refreshes after the three free repairs.
  // Sub-frame reassertions still have to wait, and sustained contention
  // eventually uses the original 50 ms ceiling, even on fast monitors.
  const unsigned rate=hz>1?hz:60;
  const Time interval=rate>=1000?1:(1000+rate-1)/rate;
  const Time hold=burst>=8||interval>50?50:interval;
  if(burst>=3 && now-lastRepair<hold)return false;
  lastRepair=now;++burst;
  return true;
 }
};
