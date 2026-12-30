"""Compile Cat's actual endpoint logic against silent, deterministic device stubs."""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE = (ROOT / 'cat.cpp').read_text(encoding='utf-8')
# Preserve unbind(), volume(), and their real state, including the retry timer.
start = SOURCE.index('VolumeGate gate;')
end = SOURCE.index('\nbool leavePointerOpen(', start)
STUBS = r'''
#include "input.h"
#include <assert.h>
#include <stdio.h>
#include <wchar.h>
#define SUCCEEDED(x) ((x)>=0)
#define FAILED(x) ((x)<0)
#undef __uuidof
#define __uuidof(x) 0
#define lstrcmpW(a,b) wcscmp(a,b)
using ULONGLONG=uint64_t;
using LPWSTR=wchar_t*;
using BOOL=int;
constexpr int FALSE=0, CLSCTX_ALL=0, eRender=0, eMultimedia=0;
static uint64_t clockMs;
ULONGLONG GetTickCount64(){return clockMs;}
bool testing,locked,paused,enabled=true;
void hardware(){}
void CoTaskMemFree(LPWSTR){}
int listener;
struct {
 int count=0,last=-1;
 void send(const wchar_t* value){
  ++count;
  last=!wcscmp(value,L"{\"voice\":1}")?1:!wcscmp(value,L"{\"voice\":0}")?0:!wcscmp(value,L"{\"voice\":-1}")?VolumeGate::animationOnly:-1;
  assert(last!=-1);
 }
} desk;
struct Endpoint {
 float level=.5f;
 bool muted=false,notifications=true;
 int reads=0;
 int GetMasterVolumeLevelScalar(float* f){*f=level;reads++;return 0;}
 int GetMute(BOOL* b){*b=muted;return 0;}
 int RegisterControlChangeNotify(int*){return notifications?0:-1;}
 void UnregisterControlChangeNotify(int*){}
 void Release(){}
} endpoint,*output;
wchar_t speaker[]=L"speaker",usb[]=L"usb";
struct IMMDevice{
 LPWSTR id=speaker;
 int GetId(LPWSTR* out){*out=id;return 0;}
 int Activate(int,int,void*,void** out){*out=&endpoint;return 0;}
 void Release(){}
} device;
struct Enumerator{
 int GetDefaultAudioEndpoint(int,int,IMMDevice**d){*d=&device;return 0;}
} enumerator,*devices=&enumerator;
'''
CHECKS = r'''
void readAfter(unsigned ms,bool notification=false){clockMs+=ms;volume(notification);}
int main(){
 volume();
 assert(subscribed&&gate.valid&&desk.count==0);
 const int reads=endpoint.reads;
 readAfter(50);
 assert(endpoint.reads==reads);
 for(int i=0;i<101;i++){
  // A paused app can resume well inside the 1 s endpoint discovery interval.
  // Changes while inactive must not trigger a sound or invert its direction.
  readAfter(1100);
  paused=i%2==0;locked=!paused;
  endpoint.level=i%2?.9f:.1f;
  readAfter(50);
  assert(!gate.valid&&desk.count==i);
  paused=locked=false;
  readAfter(50);
  assert(gate.valid&&gate.level==endpoint.level&&desk.count==i);
  endpoint.level=.5f;
  readAfter(125,true);
  assert(desk.count==i+1&&desk.last==(i%2==0));
 }
 // A late callback for the old device is a new baseline, never a meow.
 device.id=usb;
 endpoint.level=.95f;
 readAfter(100,true);
 assert(desk.count==101&&subscribed);
 endpoint.level=.4f;
 readAfter(449,true);
 assert(desk.count==101);
 endpoint.level=.6f;
 readAfter(1,true);
 assert(desk.count==102&&desk.last==1);
 // Devices without notifications must still be sampled by the periodic timer.
 device.id=speaker;
 endpoint.notifications=false;
 readAfter(1100);
 assert(!subscribed&&desk.count==102);
 endpoint.level=.3f;
 readAfter(450);
 assert(desk.count==103&&desk.last==0);
 endpoint.muted=true;readAfter(800);
 assert(desk.count==104&&desk.last==VolumeGate::animationOnly);
 endpoint.muted=false;readAfter(30);
 assert(desk.count==105&&desk.last==1);
 // Disabling Cat's audio still allows silent reactions. The native flags
 // handler refreshes the baseline both ways to discard an old device event.
 const int count=desk.count;
 for(int i=0;i<101;i++){
  enabled=false;gate.reset(clockMs,false);volume(true);
  endpoint.level=.25f;readAfter(50,true);
  assert(desk.count==count+i*2+1&&desk.last==VolumeGate::animationOnly);
  endpoint.level=.9f;
  enabled=true;gate.reset(clockMs,false);volume(true);
  assert(desk.count==count+i*2+1&&gate.level==.9f);
  endpoint.level=.45f;readAfter(100,true);
  assert(desk.count==count+i*2+2&&desk.last==0);
 }
 unbind();
 puts("PASS 101 resume cycles, 101 silent/re-enable cycles, output switch, polling, mute and unmute");
}
'''

with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp) / 'volume.cpp'
    out = src.with_suffix('.exe' if os.name == 'nt' else '')
    src.write_text(STUBS + SOURCE[start:end] + CHECKS, encoding='utf-8')
    # A Mac developer may export ZIG for the Windows cross-build.
    # This fixture runs on the host and needs its native SDK and linker.
    zig = os.environ.get('ZIG') if sys.platform != 'darwin' else None
    cc = [zig, 'cc'] if zig else [os.environ.get('CXX', 'c++')]
    subprocess.run([*cc, '-std=c++17', '-fno-rtti', '-fno-exceptions', '-I', ROOT, src, '-o', out], check=True)
    subprocess.run([out], check=True)
