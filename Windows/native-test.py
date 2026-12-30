"""Exercise the real Win32 sampling and WebView message handlers with silent fixtures."""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent
source = (root / 'cat.cpp').read_text(encoding='utf-8')
driver = (root / 'pcm-test.cpp').read_text(encoding='utf-8')


def section(first, following):
    start = source.index(first)
    return source[start:source.index(following, start)]


# Reuse the existing fake WinMM driver, leaving the two actual WebViews out.
code = driver[:driver.index('int main()')] + r'''
#include <limits.h>
#include "input.h"
#define lstrcmpW wcscmp
#define ARRAYSIZE(a) (sizeof(a)/sizeof(*(a)))
using UINT=unsigned;
using HMONITOR=int*;
struct POINT{long x,y;};
struct RECT{long left,top,right,bottom;};
struct MONITORINFO{size_t size;RECT rcMonitor{};};
constexpr int HWND_TOPMOST=1,SWP_NOACTIVATE=2,MONITOR_DEFAULTTONEAREST=3;
struct Controller{void NotifyParentWindowPositionChanged(){}} controller;
struct View {
 int h=1,sends=0;
 bool ready=true;
 Controller* controller=&::controller;
 bool markerVisible=false;
 void send(PCWSTR packet){
  ++sends;
  if(!wcscmp(packet,L"{\"cursorHidden\":true}"))markerVisible=true;
  if(!wcscmp(packet,L"{\"cursorHidden\":false}"))markerVisible=false;
 }
 void bounds(){}
 void visible(bool){}
}desk,ui;
bool locked,testing,paused,active=true,enabled=true,opened=true;
int id[2],moves,foreground=1,dpi=96;
bool valid=true,positioned=true,minimized=false;
POINT previous={LONG_MIN,LONG_MIN},cursor{40,60};
RECT screen={0,0,1440,900};
LeftButton leftButton;
HMONITOR monitor;
bool displayDirty;
RECT actualBounds{};
bool EqualRect(const RECT* a,const RECT* b){
 return a->left==b->left&&a->top==b->top&&a->right==b->right&&a->bottom==b->bottom;
}
bool GetWindowRect(int,RECT* r){*r=actualBounds;return true;}
bool GetCursorPos(POINT* p){*p=cursor;return true;}
HMONITOR MonitorFromPoint(POINT p,int){return id+(p.x<0);}
bool GetMonitorInfoW(HMONITOR,MONITORINFO* m){m->rcMonitor=screen;return valid;}
bool SetWindowPos(int,int,long x,long y,long w,long h,int){
 ++moves;if(positioned)actualBounds={x,y,x+w,y+h};return positioned;
}
UINT GetDpiForWindow(int){return dpi;}
double x,y,viewWidth,viewHeight,viewDPI;
bool cursorBusy,insideStudio;
void sampleBusy();
void StringCchPrintfW(wchar_t* buf,int,PCWSTR,double w,double h,double ratio){
 buf[0]='x';buf[1]=0;viewWidth=w;viewHeight=h;viewDPI=ratio;
}
int changed;
void StringCchPrintfW(wchar_t* buf,int,PCWSTR,double a,double b,PCWSTR,int,int,int fresh,PCWSTR viewport){
 if((bool)viewport[0]!=(bool)fresh)abort();
 buf[0]=0;x=a;y=b;changed=fresh;
}
constexpr int SW_HIDE=0,SW_SHOWNOACTIVATE=1;
void ShowWindow(int,int){}
void PostQuitMessage(int){}
bool passive(){return true;}
POINT lastHotspot;int regionChanges;
bool leavePointerOpen(POINT p,const RECT& r){
 lastHotspot={p.x-r.left,p.y-r.top};regionChanges++;return true;
}
void sample(PCWSTR=L"",int=0,int=0);
bool IsIconic(int){return minimized;}
int GetForegroundWindow(){return foreground;}
WaveChannel channels[2];
bool owner[2];
// Exercise the production cursor sampler with a fake system cursor and
// Magnification library. This never changes the developer's cursor.
#define WINAPI
using BOOL=int;
using HMODULE=void*;
constexpr int TRUE=1,FALSE=0,LOAD_LIBRARY_SEARCH_SYSTEM32=1,CURSOR_SHOWING=1;
constexpr int IDC_ARROW=1,IDC_WAIT=2,IDC_APPSTARTING=3,IDC_IBEAM=4;
struct CURSORINFO{size_t cbSize;int flags,hCursor;};
bool menuOpen,dialogOpen,denyHide,osHidden;
int shape=IDC_ARROW;
bool GetCursorInfo(CURSORINFO* i){i->flags=osHidden?0:CURSOR_SHOWING;i->hCursor=shape;return true;}
int LoadCursorW(void*,int id){return id;}
bool IsWindowVisible(int){return true;}
HMODULE LoadLibraryExW(PCWSTR,void*,int){return nullptr;}
void* GetProcAddress(HMODULE,const char*){return nullptr;}
void FreeLibrary(HMODULE){}
BOOL showCursor(BOOL show){
 if(!show&&denyHide)return FALSE;
 osHidden=!show;return TRUE;
}
''' + section('struct CursorLease {','void wheel(int d,bool horizontal)') + r'''
''' + section('void inside(bool value){','WPARAM pendingInfo;') + \
    section('void sample(PCWSTR action,int dx,int dy){', '// Inspect only the shared Windows') + \
    section('void setActive(bool on){', 'void sessionChanged()') + r'''
void packet(bool main,PCWSTR s){
''' + section(' if(!wcsncmp(s,L"pcm:"', ' if(testing&&main&&!wcsncmp(s,L"probe:"') + \
    section('if(!wcsncmp(s,L"inside:"', 'else if(!wcsncmp(s,L"login:"') + r'''
}
#define EXPECT(c) do{if(!(c)){printf("FAIL %s line %d: %s\n",__func__,__LINE__,#c);return 1;}}while(0)
int displays(){
 auto poll=[](){sample(L"",0,0);};
 poll();EXPECT(desk.sends==1&&x==40&&y==60&&changed);
 EXPECT(lastHotspot.x==cursor.x-screen.left&&lastHotspot.y==cursor.y-screen.top);
 poll();EXPECT(regionChanges==1);
 cursor={-1140,30};screen={-1440,-120,-1440,780};dpi=144;
 poll();EXPECT(moves==1&&desk.sends==1);
 screen.right=0;screen.bottom=screen.top;
 poll();EXPECT(moves==1&&desk.sends==1);
 screen.bottom=780;valid=false;
 poll();EXPECT(desk.sends==1);
 valid=true;positioned=false;
 poll();EXPECT(moves==2&&desk.sends==1);
 positioned=true;dpi=0;
 poll();EXPECT(desk.sends==1);
 dpi=144;poll();
 EXPECT(desk.sends==2&&x==200&&y==100&&changed);
 EXPECT(viewWidth==960&&viewHeight==600&&viewDPI==1.5);
 poll();EXPECT(desk.sends==2);
 EXPECT(lastHotspot.x==cursor.x-screen.left&&lastHotspot.y==cursor.y-screen.top);
 const int stationaryRegions=regionChanges;
 sample(L"left",0,0);EXPECT(leftButton.down&&!changed&&stationaryRegions==regionChanges);
 int before=moves,count=desk.sends;
 for(int i=0;i<200;i++){displayDirty=true;poll();}
 EXPECT(!displayDirty&&moves==before&&desk.sends==count&&leftButton.down);
 // Retry placement if Windows displaced the panel, without resetting Cat.
 ++actualBounds.top;positioned=false;displayDirty=true;poll();
 EXPECT(displayDirty&&leftButton.down&&moves==before+1);
 positioned=true;poll();
 EXPECT(!displayDirty&&leftButton.down&&desk.sends==count&&moves==before+2);
 // No lost release at the same coordinate during a broadcast.
 displayDirty=true;sample(L"up",0,0);
 EXPECT(!leftButton.down&&!changed&&desk.sends==count+1);
 sample(L"left",0,0);EXPECT(leftButton.down);
 // WM_DPICHANGED invalidates the old scale even on the same monitor.
 displayDirty=true;dpi=120;poll();
 EXPECT(changed&&!leftButton.down&&x==240&&y==120);
 EXPECT(viewWidth==1152&&viewHeight==720&&viewDPI==1.25);
 sample(L"left",0,0);EXPECT(leftButton.down);
 displayDirty=true;screen.top-=100;poll();
 EXPECT(changed&&!leftButton.down&&viewHeight==800&&y==200);
 before=desk.sends;displayDirty=true;valid=false;poll();
 EXPECT(displayDirty&&desk.sends==before);
 valid=true;dpi=0;poll();EXPECT(displayDirty&&desk.sends==before);
 dpi=120;poll();EXPECT(!displayDirty&&desk.sends==before);
 puts("PASS repeated display notifications retain the pet, grip and sound, retry displaced windows and preserve releases");
 puts("PASS stationary cross-monitor recovery after invalid size, query, positioning and DPI");
 return 0;
}
int audio(){
 for(int i=0;i<2;i++){
  PCWSTR play=i?L"pcm:1:AA":L"pcm:0:AA",stop=i?L"pcm:1:":L"pcm:0:";
  packet(true,play);EXPECT(playing&&owner[i]);
  // The desktop may still be waiting to process the panel entry.
  packet(false,L"inside:true");EXPECT(!playing);
  packet(true,play);EXPECT(!playing);
  packet(false,play);EXPECT(playing&&!owner[i]);
  packet(true,stop);EXPECT(playing);
  minimized=true;panelVisibility();minimized=false;
  EXPECT(!playing&&!handles&&!buffers);
  packet(false,play);EXPECT(!playing);
  foreground=0;packet(false,L"inside:true");packet(false,play);EXPECT(!playing);
  foreground=1;packet(false,L"inside:true");packet(false,play);EXPECT(playing);
  packet(false,L"inside:false");EXPECT(!playing);
  packet(true,play);packet(false,stop);EXPECT(playing&&owner[i]);
  packet(true,stop);EXPECT(!playing&&!handles&&!buffers);
 }
 puts("PASS WinMM voice and loop handoff, inactive panel and delayed packets");
 return 0;
}
int cursors(){
 now=100;
 arrow.deadline=now+600;
 sampleBusy();EXPECT(!osHidden&&!desk.markerVisible); // API unavailable
 arrow.show=showCursor;
 denyHide=true;sampleBusy();EXPECT(!osHidden&&!desk.markerVisible);
 denyHide=false;
 for(int n=0;n<4;n++){
  arrow.deadline=now+600;
  shape=IDC_ARROW;sampleBusy();EXPECT(osHidden&&desk.markerVisible);
  sampleBusy();EXPECT(osHidden&&desk.markerVisible);
  shape=IDC_IBEAM;sampleBusy();EXPECT(!osHidden&&!desk.markerVisible&&cursorText);
  shape=IDC_WAIT;sampleBusy();EXPECT(!osHidden&&!desk.markerVisible&&cursorBusy);
  shape=IDC_ARROW;sampleBusy();EXPECT(osHidden&&desk.markerVisible);
  paused=true;sampleBusy();EXPECT(!osHidden&&!desk.markerVisible);
  paused=false;sampleBusy();EXPECT(osHidden&&desk.markerVisible);
  now+=600;sampleBusy();EXPECT(!osHidden&&!desk.markerVisible);
 }
 arrow.deadline=now+600;sampleBusy();arrow.stop();
 EXPECT(!osHidden&&!desk.markerVisible);
 desk.sends=0;now=0;
 puts("PASS cursor hide acknowledgement, failure, text, busy, pause, timeout and exit");
 return 0;
}
int main(){int c=cursors(),a=displays(),b=audio();return a||b||c;}
'''
with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp) / 'native.cpp'
    src.write_text(code, encoding='utf-8')
    exe = src.with_suffix('.exe' if os.name == 'nt' else '')
    # A Mac developer may export ZIG for the Windows cross-build.
    # This fixture runs on the host and needs its native SDK and linker.
    zig = os.environ.get('ZIG') if sys.platform != 'darwin' else None
    cc = [zig, 'cc'] if zig else [os.environ.get('CXX', 'c++')]
    subprocess.run([*cc, '-std=c++17', '-fno-exceptions', '-fno-rtti', '-I', root, src, '-o', exe], check=True)
    subprocess.run([exe], check=True)

    # Only on an isolated GitHub-hosted Windows desktop. Do not change the
    # cursor on a developer's computer or on a shared self-hosted runner.
    if os.name == 'nt' and os.environ.get('GITHUB_ACTIONS') == 'true' and \
            os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted':
        native = r'''
#include <windows.h>
#include <stdio.h>
struct View {
 bool marker=false;
 int sent=0;
 void send(PCWSTR s){
  ++sent;
  marker=!lstrcmpW(s,L"{\"cursorHidden\":true}");
 }
}desk;
''' + section('struct CursorLease {', 'bool cursorText=false;') + r'''
int main(){
 bool ok=true;
 for(int i=0;i<3&&ok;++i){
  arrow.deadline=GetTickCount64()+600;
  arrow.update(true);
  ok=arrow.hidden && desk.marker;
  arrow.release();
  ok=ok && !arrow.hidden && !desk.marker;
 }
 arrow.stop();
 printf("%s Win32 Magnification cursor hide/restore, %d visibility acknowledgements\n",
        ok?"PASS":"FAIL",desk.sent);
 return ok&&desk.sent==6 ? 0 : 1;
}
'''
        src = Path(tmp) / 'cursor.cpp'
        src.write_text(native, encoding='utf-8')
        exe = src.with_suffix('.exe')
        subprocess.run([*cc, '-std=c++17', '-fno-exceptions', '-fno-rtti', src, '-o', exe], check=True)
        subprocess.run([exe], check=True, timeout=15)
