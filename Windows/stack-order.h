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
 bool repair(Handle peer,Time now){
  if(rival!=peer||now-burstStart>=250){
   rival=peer;burstStart=now;burst=0;
  }
  nextScan=0; // verify the result on the next tick, even if a call failed
  if(burst>=3 && now-lastRepair<50)return false;
  lastRepair=now;++burst;
  return true;
 }
};
