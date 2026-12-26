#include "input.h"
#include <assert.h>
#include <stdio.h>
int main(){
 assert(inputChecks());
 for(int mode=0;mode<4;mode++){
   WheelPairs pairs;
   int count=0,changes=0,last=0;
   for(int n=0;n<144;n++){
    int delta=n/18%2?-1:1;
    for(int j=0;j<(mode<2?1:2);j++){
     bool hook=mode<2?mode:((j+mode)%2);
     if(!pairs.accept(0xffffff80u+n*5+j,delta,false,hook))continue;
     int px=WheelPairs::pixels(delta,false);
     if(last*px<0)changes++;
     last=px;count++;
    }
   }
   assert(count==144&&changes==7);
 }
 puts("Input tests passed for wheel-only, raw-only, both orders, 32-bit timer wrap, 7 reversals and volume transitions");
}
