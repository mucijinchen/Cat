#include "input.h"
#include "recovery.h"
#include <assert.h>
#include <stdio.h>
int main(){
 assert(inputChecks());
 PageRecovery view;
 assert(!view.begin(1));
 assert(view.queue(100,false)==350);
 assert(!view.queue(200,false)&&view.begin(450)&&!view.recreate);
 assert(view.queue(1000,false)==1500&&view.begin(2500)&&view.recreate);
 view.recreate=false;
 assert(!view.queue(3000,false)&&view.pending&&!view.begin(3001));
 assert(view.begin(3010,true)&&view.recreate&&view.attempts==1);
 view.recreate=false;
 assert(view.queue(63010,false)==350);
 assert(!view.queue(63020,true)&&view.begin(63360)&&view.recreate);
 assert(!view.begin(64000));
 assert(TrayRetry!=ProbeTimeout&&TrayRetry!=RetryView&&TrayRetry!=ReadyTimeout&&
        ProbeTimeout!=RetryView&&ProbeTimeout!=ReadyTimeout&&RetryView!=ReadyTimeout);
 puts("PASS isolated timer IDs, bounded page recovery, process escalation, manual retry and budget reset");
 LeftButton button;
 assert(!button.missingUp(false,100));
 button.set(true,120);
 assert(!button.missingUp(false,125));
 assert(!button.missingUp(true,120000));
 assert(!button.missingUp(false,120063));
 assert(button.missingUp(false,120064));
 button.set(false,120064);
 assert(!button.missingUp(false,500000));
 int flips=0,last=0;
 for(int i=0;i<144;i++){
  int d=wheelPixels((i/18)%2?-1:1,false);
  if(last*d<0)flips++;
  last=d;
 }
 assert(flips==7);
 puts("Passive input, wheel direction, seven reversals and volume checks passed");
}
