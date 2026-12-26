#include "input.h"
#include <assert.h>
#include <stdio.h>
int main(){
 assert(inputChecks());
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
