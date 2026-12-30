#include "refresh.h"
#include "stack-order.h"
#include <stdio.h>
int main(){
 StackOrder<int> z;
 // A pinned peer can change while focus and the first hidden neighbor stay fixed.
 if(!z.scan(9,1,false,10,false)||z.scan(9,1,false,11,false))return 10;
 if(!z.scan(9,1,true,12,false)||!z.scan(9,1,true,13,true))return 11;
 if(!z.repair(1,13)||!z.scan(9,1,true,14,false))return 12;
 // Rapid reassertions by the same rival back off. A new rival is immediate.
 if(!z.repair(1,15)||!z.repair(1,17)||z.repair(1,19)||!z.repair(2,20))return 13;
 if(!z.scan(9,1,true,21,false)||z.scan(9,1,true,22,false)||!z.scan(9,1,true,71,false))return 14;
 if(!z.scan(9,3,true,72,false)||!z.scan(4,3,true,73,false))return 15;
 puts("PASS late promotion, reorder notification, foreground change, fallback and per-window contention");
 RefreshMode desk,studio;
 unsigned rates[]={0,1,50,60,75,90,120,144,165,240,360,480,500,60,0};
 for(auto speed:rates){
  studio.update(144);desk.update(speed);
  if(studio.hz!=144||desk.hz!=(speed>1?speed:0))return 1;
  long long freq=10000000, n=0, last=0;
  for(long long t=0;t<=freq;t+=1000)if(desk.due(t-last,freq)){last=t;n++;}
  if(n<speed||n<220||n>static_cast<long long>(desk.sampleRate()))return 2;
  studio.update(60);
  if(desk.hz!=(speed>1?speed:0)||studio.hz!=60)return 3;
 }
 puts("PASS independent display switches, unknown modes, RAWINPUT timing through 500 Hz (simulated)");
}
