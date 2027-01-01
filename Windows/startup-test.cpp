#include "startup.h"
#include "recovery.h"
#include <assert.h>
#include <stdio.h>
using E=LoginEntry;
using S=LoginState;
struct FakeRegistry {
 E current,old;
 bool fail=false;
 int writes=0;
 E read(const wchar_t* name){return name==loginName?current:old;}
 bool removeOwned(const wchar_t* name){
  assert(read(name)==E::Ours);
  if(fail)return false;
  ++writes;
  (name==loginName?current:old)=E::Missing;
  return true;
 }
 bool create(){
  assert(current==E::Missing);
  if(fail)return false;
  ++writes;current=E::Ours;
  return true;
 }
};
int main(){
 bool errors[]={false,true};
 for(bool failFirst:errors){
  BootPhase p;
  assert(p.start(100)&&p.due==9100);
  if(failFirst)assert(!p.complete(false,120)&&p.due==470);
  assert(p.start(p.due)&&!p.start(22000));
  assert(p.complete(true,12000)&&!p.complete(true,12001));
  assert(!p.start(40000)&&p.done);
 }
 BootPhase loader;
 assert(loader.start(24));
 assert(loader.controllerWait(24,true,false)==5000);
 assert(loader.controllerWait(274,true,false)==4750);
 assert(loader.controllerWait(276,true,false)==4712);
 assert(loader.controllerWait(412,true,false)==2128);
 assert(loader.controllerWait(523,true,false)==19);
 assert(loader.controllerWait(524,true,false)==1);
 assert(loader.controllerWait(526,true,false)==1);
 assert(loader.controllerWait(921,true,false)==1);
 assert(loader.controllerWait(1023,true,false)==1);
 assert(loader.controllerWait(1024,true,false)==1);
 assert(loader.controllerWait(1488,true,false)==1);
 // Slow first-run trace: controller and first-paint work need their
 // own time even when creating the environment took over half a second.
 assert(loader.controllerWait(536,true,false)==1);
 for(unsigned ms=0;ms<=15000;ms++){
  auto wait=loader.controllerWait(24+ms,true,false);
  assert(wait>=1&&wait<=5000);
  assert(ms<500||wait==1);
  if(ms<500)assert(ms+wait==5000-(ms>250?(ms-250)*18:0));
  assert(loader.controllerWait(24+ms,false,false)==9000);
  assert(loader.controllerWait(24+ms,true,true)>=9000);
 }
 assert(loader.controllerWait(3024,true,true)==12000);
 assert(loader.controllerWait(7210,true,true)==9000);
 assert(loader.controllerWait(3044,true,false)==1);
 assert(loader.controllerWait(1488,false,false)==9000);
 assert(loader.controllerWait(9024,false,true)==9000);
 BootPhase slow;
 assert(slow.start(0)&&slow.start(9000)&&!slow.complete(false,9050));
 assert(slow.remaining(1200,6000)==4800&&slow.remaining(6000,6000)==1&&slow.remaining(9500,6000)==1);
 assert(slow.outstanding==1&&slow.due==18000&&slow.complete(true,9100));
 puts("PASS bounded startup retry, initial failure and late controller result");
 FakeRegistry r{E::Missing,E::Foreign};
 assert(startup(r,1)==S::On&&r.old==E::Foreign&&r.writes==1);
 assert(startup(r,0)==S::Off&&r.old==E::Foreign&&r.writes==2);
 r={E::Foreign,E::Missing};
 assert(startup(r,1)==S::Conflict&&startup(r,0)==S::Conflict&&!r.writes);
 r={E::Missing,E::Ours};
 assert(startup(r,1)==S::On&&!r.writes);
 assert(startup(r,0)==S::Off&&r.writes==1);
 r={E::Ours,E::Ours};
 assert(startup(r,0)==S::Off&&r.writes==2);
 r={E::Missing,E::AnotherCat};
 assert(startup(r,1)==S::OtherFolder&&startup(r,0)==S::OtherFolder&&!r.writes);
 r={E::AnotherCat,E::Ours};
 assert(startup(r,0)==S::OtherFolder&&r.current==E::AnotherCat&&r.writes==1);
 r={E::Error,E::Missing};
 assert(startup(r,1)==S::Failed&&!r.writes);
 r={E::Missing,E::Missing,true};
 assert(startup(r,1)==S::Failed&&!r.writes);
 r.current=E::Ours;
 assert(startup(r,0)==S::Failed&&r.current==E::Ours);
 puts("PASS scoped login startup, legacy command, other copies, collisions and errors");
}
