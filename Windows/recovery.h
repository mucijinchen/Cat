#pragma once
#include <stdint.h>

// Timer numbers are per HWND. Keep Explorer recovery and WebView probes
// independent of page reloads, even when all four are pending.
enum ViewTimer : unsigned {
 TrayRetry=7, ProbeTimeout=8, RetryView=9, ReadyTimeout=10, FirstPose=11, BootDeadline=12, PoseDeadline=13
};
struct PageRecovery {
 bool pending=false,recreate=false;
 unsigned attempts=0;
 uint64_t start=0;
 // Another failure of a scheduled page may require a stronger repair,
 // but cannot move an existing timer or grant extra attempts.
 unsigned queue(uint64_t now,bool hard){
  recreate|=hard;
  if(pending)return 0;
  if(!attempts||now-start>=60000){start=now;attempts=0;}
  pending=true;
  return attempts>=2?0:(attempts?1500:350);
 }
 bool begin(uint64_t now,bool manual=false){
  if(!pending)return false;
  if(manual){start=now;attempts=0;recreate=true;}
  if(attempts>=2)return false;
  if(attempts++)recreate=true;
  pending=false;
  return true;
 }
};

// The page watchdog starts at Navigate. Also bound both asynchronous
// operations *before* Navigate. A slow original may still win the race.
// Never discard its success, install two controllers or start a retry loop.
struct BootPhase {
 unsigned requested=0,outstanding=0;
 uint64_t due=0,first=0;
 bool done=false;
 unsigned remaining(uint64_t now,unsigned budget)const{
  const auto spent=now-first;
  return spent<budget?budget-unsigned(spent):1;
 }
 // A slow loader is a signal that the browser may also start slowly.
 // Make room for an independent attempt on a pristine profile only.
 // The absolute cutoff for either controller stays at least 15 seconds.
 unsigned controllerWait(uint64_t now,bool independent,bool retry)const{
  if(!independent)return 9000;
  if(retry){
   const auto left=remaining(now,15000);
   return left>9000?left:9000;
  }
  // A cold spare alone can take 6.5 s to acquire a controller,
  // plus navigation and first paint. For a slow fresh profile ramp
  // its start from 5 s to 1 s, measured from the original request.
  // Never cancel the original, even when the loader ate that budget.
  const auto elapsed=now-first;
  const unsigned discount=elapsed<=250?0:elapsed>=500?4000:unsigned(elapsed-250)*16;
  return remaining(now,5000-discount);
 }
 bool start(uint64_t now,unsigned wait=9000){
  if(done||requested>=2)return false;
  if(!requested)first=now;
  ++requested;++outstanding;due=now+wait;
  return true;
 }
 bool complete(bool success,uint64_t now){
  if(done||!outstanding)return false;
  --outstanding;
  if(success){done=true;return true;}
  if(!outstanding)due=now+350;
  return false;
 }
};
