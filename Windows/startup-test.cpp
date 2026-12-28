#include "startup.h"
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
