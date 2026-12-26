#include "input.h"
#include <assert.h>
#include <stdio.h>
int main(){
 assert(inputChecks());
 int flips=0,last=0;
 for(int i=0;i<144;i++){
  int d=wheelPixels((i/18)%2?-1:1,false);
  if(last*d<0)flips++;
  last=d;
 }
 assert(flips==7);
 puts("Passive input, wheel direction, seven reversals and volume checks passed");
}
