#include "refresh.h"
#include <cstdio>
int main(){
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
 std::puts("PASS independent display switches, unknown modes, RAWINPUT timing through 500 Hz (simulated)");
}
