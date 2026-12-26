// Isolated runner only. The simulated hang is in this disposable test process.
#include <windows.h>
#include <wtsapi32.h>
#include <stdio.h>
#include <stdlib.h>
#include "guard.h"
static int clicks,releases;
static DWORD catPid;
static HANDLE catProcess;
static HWND overlay,panel;
constexpr UINT trayMessage=WM_APP+1;
static LRESULT CALLBACK target(HWND h,UINT msg,WPARAM w,LPARAM l){
 if(msg==WM_LBUTTONDOWN)++clicks;
 if(msg==WM_LBUTTONUP)++releases;
 return DefWindowProcW(h,msg,w,l);
}
static void pump(int ms){
 auto until=GetTickCount64()+ms;
 do{
  MSG m;
  while(PeekMessageW(&m,nullptr,0,0,PM_REMOVE)){TranslateMessage(&m);DispatchMessageW(&m);}
  Sleep(5);
 }while(GetTickCount64()<until);
}
template<class Check> static bool waitFor(Check check,int limit=4000){
 auto until=GetTickCount64()+limit;
 do{
  if(check())return true;
  pump(25);
 }while(GetTickCount64()<until);
 return check();
}
// Match the PID passed by the workflow and the unpacked executable, never
// guess from a window title or send messages to some other running Cat.
static bool bindCat(const char* pid){
 char* end=nullptr;
 catPid=strtoul(pid,&end,10);
 if(!catPid||*end)return false;
 catProcess=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,catPid);
 if(!catProcess)return false;
 WCHAR expected[MAX_PATH],actual[MAX_PATH];DWORD n=ARRAYSIZE(actual);
 DWORD count=GetFullPathNameW(L"unpacked\\Cat\\Cat.exe",ARRAYSIZE(expected),expected,nullptr);
 return count&&count<ARRAYSIZE(expected)&&QueryFullProcessImageNameW(catProcess,0,actual,&n)&&!lstrcmpiW(expected,actual);
}
static DWORD catThread(HWND h){
 if(!h||WaitForSingleObject(catProcess,0)!=WAIT_TIMEOUT)return 0;
 DWORD pid=0,tid=GetWindowThreadProcessId(h,&pid);
 return pid==catPid?tid:0;
}
static bool passive(){
 constexpr DWORD mask=WS_EX_TOPMOST|WS_EX_TRANSPARENT|WS_EX_NOACTIVATE|WS_EX_LAYERED;
 return catThread(overlay)&&IsWindowVisible(overlay)&&!IsWindowEnabled(overlay)&&
        (GetWindowLongPtrW(overlay,GWL_EXSTYLE)&mask)==mask;
}
static bool menuState(bool open){
 GUITHREADINFO info{sizeof(info)};
 auto tid=catThread(overlay);
 if(!tid||!GetGUIThreadInfo(tid,&info))return false;
 const bool tracking=(info.flags&(GUI_INMENUMODE|GUI_POPUPMENUMODE))!=0;
 return open?tracking&&catThread(info.hwndMenuOwner)==tid:!tracking&&!info.hwndCapture;
}
static bool postTray(HWND target,LPARAM button){
 return GetForegroundWindow()==target&&catThread(overlay)&&AllowSetForegroundWindow(catPid)&&
        PostMessageW(overlay,trayMessage,1,button);
}
static bool cyclePanel(HWND target){
 if(!postTray(target,WM_LBUTTONUP)||!waitFor([]{return catThread(panel)&&IsWindowVisible(panel);}))return false;
 pump(1500);
 if(!catThread(panel)||!PostMessageW(panel,WM_CLOSE,0,0))return false;
 return waitFor([]{return catThread(panel)&&!IsWindowVisible(panel)&&passive();});
}
static bool cancelTray(HWND target){
 if(!postTray(target,WM_RBUTTONUP)||!waitFor([]{return menuState(true);}))return false;
 DWORD_PTR ignored;
 return catThread(panel)&&SendMessageTimeoutW(panel,WM_CANCELMODE,0,0,SMTO_ABORTIFHUNG,2000,&ignored)&&
        waitFor([]{return menuState(false)&&passive();});
}
// Deliver notifications to this Cat only, without locking/suspending Windows.
static bool transition(UINT msg,WPARAM event,bool visible){
 DWORD_PTR ignored;
 if(!catThread(overlay)||!SendMessageTimeoutW(overlay,msg,event,0,SMTO_ABORTIFHUNG,2000,&ignored))return false;
 auto expected=[visible]{return visible?passive():catThread(overlay)&&!IsWindowVisible(overlay);};
 if(!waitFor(expected))return false;
 // Catch delayed show requests arriving from the renderer after a state change.
 for(int i=0;i<20;i++){pump(25);if(!expected())return false;}
 return true;
}
static bool safeTarget(HWND h,POINT p){
 return GetForegroundWindow()==h&&WindowFromPoint(p)==h&&GetCapture()==nullptr&&menuState(false);
}
static int clickBatch(HWND h,const char* stage){
 printf("Checking click-through %s\n",stage);fflush(stdout);
 if(!waitFor(passive))return 8;
 for(int i=0;i<20;i++){
  POINT p={55+(i%8)*35,75+(i%5)*24};ClientToScreen(h,&p);
  RECT r;
  if(!passive()||!GetWindowRect(overlay,&r)||!PtInRect(&r,p))return 10;
  if(!safeTarget(h,p)||!SetCursorPos(p.x,p.y))return 11;
  pump(40);
  POINT current;
  if(!GetCursorPos(&current)||current.x!=p.x||current.y!=p.y||!safeTarget(h,p))return 12;
  INPUT events[2]{};events[0].type=events[1].type=INPUT_MOUSE;
  events[0].mi.dwFlags=MOUSEEVENTF_LEFTDOWN;
  events[1].mi.dwFlags=MOUSEEVENTF_LEFTUP;
  const int expected=clicks+1;
  if(SendInput(2,events,sizeof(INPUT))!=2)return 13;
  pump(70);
  if(clicks!=expected||releases!=expected||!safeTarget(h,p)){
   printf("Expected %d clicks, received %d down and %d up\n",expected,clicks,releases);return 14;
  }
 }
 return 0;
}
int main(int argc,char** argv){
 WCHAR ci[8]{};
 if(argc!=2||!GetEnvironmentVariableW(L"GITHUB_ACTIONS",ci,ARRAYSIZE(ci))||lstrcmpiW(ci,L"true"))return 2;
 SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
 WNDCLASSW c{};c.lpfnWndProc=target;c.hInstance=GetModuleHandleW(nullptr);
 c.lpszClassName=L"Cat.Isolated.ClickTarget";c.hbrBackground=(HBRUSH)(COLOR_WINDOW+1);
 if(!RegisterClassW(&c))return 3;
 HWND h=CreateWindowW(c.lpszClassName,L"Cat click check",WS_OVERLAPPEDWINDOW,30,30,460,350,nullptr,nullptr,c.hInstance,nullptr);
 if(!h)return 4;
 if(!lstrcmpA(argv[1],"hang")){
  if(!startGuard(h))return 5;
  // No message pump: the watchdog must end this process with code 23.
  Sleep(20000);return 6;
 }
 if(!bindCat(argv[1]))return 7;
 ShowWindow(h,SW_SHOW);SetForegroundWindow(h);pump(300);
 if(!waitFor([]{
  overlay=FindWindowW(L"Cat.Win32.Desktop",L"Cat Overlay");
  panel=FindWindowW(L"Cat.Win32.Desktop",L"Cat");
  return passive()&&catThread(panel)==catThread(overlay)&&!IsWindowVisible(panel);
 },20000))return 9;
 const auto start=GetTickCount64();
 if(int error=clickBatch(h,"at startup"))return error;
 pump(15000);
 if(int error=clickBatch(h,"after 15 s idle"))return error;
 for(int round=0;round<2;round++){
  if(!cyclePanel(h))return 15;
  SetForegroundWindow(h);pump(300);
  if(int error=clickBatch(h,"after panel open/close"))return error;
 }
 if(!cancelTray(h))return 16;
 SetForegroundWindow(h);pump(300);
 if(int error=clickBatch(h,"after tray menu cancellation"))return error;
 if(!transition(WM_WTSSESSION_CHANGE,WTS_SESSION_LOCK,false)||
    !transition(WM_WTSSESSION_CHANGE,WTS_SESSION_UNLOCK,true))return 17;
 if(int error=clickBatch(h,"after simulated lock/unlock"))return error;
 if(!transition(WM_POWERBROADCAST,PBT_APMSUSPEND,false)||
    !transition(WM_POWERBROADCAST,PBT_APMRESUMEAUTOMATIC,true))return 18;
 if(int error=clickBatch(h,"after simulated suspend/resume"))return error;
 if(!transition(WM_WTSSESSION_CHANGE,WTS_SESSION_LOCK,false)||
    !transition(WM_POWERBROADCAST,PBT_APMSUSPEND,false)||
    !transition(WM_POWERBROADCAST,PBT_APMRESUMEAUTOMATIC,false)||
    !transition(WM_WTSSESSION_CHANGE,WTS_SESSION_UNLOCK,true))return 19;
 if(int error=clickBatch(h,"after resume while locked, then unlock"))return error;
 while(GetTickCount64()-start<65000){pump(250);if(!passive()||GetForegroundWindow()!=h)return 20;}
 if(int error=clickBatch(h,"after 65+ s of operation"))return error;
 printf("PASS %d real clicks through Cat in %llu ms. Ready for independent quit.\n",clicks,GetTickCount64()-start);
 CloseHandle(catProcess);
 DestroyWindow(h);return 0;
}
