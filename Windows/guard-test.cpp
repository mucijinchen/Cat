// Isolated runner only. The simulated hang is in this disposable test process.
#include <windows.h>
#include <wtsapi32.h>
#include <stdio.h>
#include <stdlib.h>
#include "guard.h"
static int clicks,releases,dragMoves;
static DWORD catPid;
static HANDLE catProcess;
static HWND overlay,panel;
constexpr UINT trayMessage=WM_APP+1;
static LRESULT CALLBACK target(HWND h,UINT msg,WPARAM w,LPARAM l){
 if(msg==WM_LBUTTONDOWN)++clicks;
 if(msg==WM_LBUTTONUP)++releases;
 if(msg==WM_MOUSEMOVE&&(w&MK_LBUTTON))++dragMoves;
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
static bool bindCat(const char* pid,bool stalled){
 char* end=nullptr;
 catPid=strtoul(pid,&end,10);
 if(!catPid||*end)return false;
 catProcess=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,catPid);
 if(!catProcess)return false;
 WCHAR expected[MAX_PATH],actual[MAX_PATH];DWORD n=ARRAYSIZE(actual);
 DWORD count=GetFullPathNameW(stalled?L"unpacked\\Cat\\StallTest.exe":L"unpacked\\Cat\\Cat.exe",ARRAYSIZE(expected),expected,nullptr);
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
// Simulate the startup gap in an isolated process, without a live Cat instance.
static DWORD WINAPI awaitStop(void*){
 return stopCat();
}
static int startupGap(){
 HANDLE mutex=CreateMutexW(nullptr,FALSE,desktopClass);
 if(!mutex||GetLastError()==ERROR_ALREADY_EXISTS)return 30;
 HANDLE quit=CreateThread(nullptr,0,awaitStop,nullptr,0,nullptr);
 if(!quit||WaitForSingleObject(quit,200)!=WAIT_TIMEOUT)return 31;
 HANDLE event=CreateEventW(nullptr,TRUE,FALSE,stopName);
 if(!event||GetLastError()==ERROR_ALREADY_EXISTS||WaitForSingleObject(event,3000)!=WAIT_OBJECT_0)return 32;
 CloseHandle(event);CloseHandle(mutex);
 DWORD code=1;
 if(WaitForSingleObject(quit,3000)!=WAIT_OBJECT_0||!GetExitCodeThread(quit,&code)||code)return 33;
 CloseHandle(quit);
 puts("PASS quit during startup waited for delayed stop event");
 return 0;
}
// Explorer can still own foreground activation after the real icon test.
// Acquire focus on the isolated target before simulating the notification
// area. Never inject a focus click into the shell, Cat or an unknown HWND.
static bool focusTarget(HWND h){
 SetForegroundWindow(h);
 if(waitFor([h]{return GetForegroundWindow()==h;},120))return true;
 puts("Foreground remains with the shell or another window, checking our isolated target");
 POINT p{80,80};
 if(!ClientToScreen(h,&p)||!SetWindowPos(h,HWND_TOP,0,0,0,0,SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOSIZE))return false;
 pump(40);
 if(WindowFromPoint(p)!=h||!SetCursorPos(p.x,p.y))return false;
 pump(50);
 POINT actual{};
 if(!GetCursorPos(&actual)||actual.x!=p.x||actual.y!=p.y||GetCapture()||WindowFromPoint(p)!=h)return false;
 INPUT pair[2]{};
 pair[0].type=pair[1].type=INPUT_MOUSE;
 pair[0].mi.dwFlags=MOUSEEVENTF_LEFTDOWN;pair[1].mi.dwFlags=MOUSEEVENTF_LEFTUP;
 if(SendInput(2,pair,sizeof(INPUT))!=2)return false;
 pump(80);
 return GetForegroundWindow()==h&&clicks==releases;
}
static bool openEarly(HWND h){
 // Deliver a tray click as soon as the real host window exists, even if
 // WebView2 has not created either controller yet.
 if(!waitFor([]{
  overlay=FindWindowW(desktopClass,desktopTitle);
  return catThread(overlay)!=0;
 },10000)){puts("No startup overlay for this process");return false;}
 if(!postTray(h,WM_LBUTTONUP)){puts("Could not post early tray click");return false;}
 if(!waitFor([]{
  panel=FindWindowW(desktopClass,L"Cat");
  return catThread(panel)&&IsWindowVisible(panel)&&GetWindow(panel,GW_CHILD);
 },25000)){puts("Panel or WebView did not appear after the tray request");return false;}
 pump(900);
 if(!PostMessageW(panel,WM_CLOSE,0,0))return false;
 if(!waitFor([]{return catThread(panel)&&!IsWindowVisible(panel)&&passive();}))return false;
 puts("PASS early tray request created the panel and its WebView child");
 return true;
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
static bool dragTarget(HWND h){
 POINT from{88,112},to{238,148};
 ClientToScreen(h,&from);ClientToScreen(h,&to);
 if(!safeTarget(h,from)||!safeTarget(h,to)||!SetCursorPos(from.x,from.y))return false;
 pump(60);
 if(!safeTarget(h,from))return false;
 const int expected=clicks+1,prior=dragMoves;
 INPUT event{};event.type=INPUT_MOUSE;event.mi.dwFlags=MOUSEEVENTF_LEFTDOWN;
 if(SendInput(1,&event,sizeof(INPUT))!=1)return false;
 pump(60);
 const bool moved=safeTarget(h,to)&&SetCursorPos(to.x,to.y);
 pump(60);
 event.mi.dwFlags=MOUSEEVENTF_LEFTUP;
 if(SendInput(1,&event,sizeof(INPUT))!=1)return false;
 pump(60);
 return moved&&clicks==expected&&releases==expected&&dragMoves>prior&&safeTarget(h,to);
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
 const bool stalled=argc==3&&!lstrcmpA(argv[2],"stall");
 if((argc!=2&&!stalled)||!GetEnvironmentVariableW(L"GITHUB_ACTIONS",ci,ARRAYSIZE(ci))||lstrcmpiW(ci,L"true"))return 2;
 if(!lstrcmpA(argv[1],"startup"))return startupGap();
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
 if(!bindCat(argv[1],stalled))return 7;
 ShowWindow(h,SW_SHOW);
 if(!focusTarget(h)){puts("Test target could not get initial focus");return 37;}
 if(stalled){
  if(!waitFor([]{
   overlay=FindWindowW(desktopClass,desktopTitle);
   return passive()&&GetPropW(overlay,L"Cat.Test.Stalled");
  },20000))return 34;
  if(int error=clickBatch(h,"while the WebView2 host UI thread is blocked"))return error;
  pump(3150);
  if(int error=clickBatch(h,"after five seconds of host unresponsiveness"))return error;
  DWORD code=0;
  if(WaitForSingleObject(catProcess,8000)!=WAIT_OBJECT_0||!GetExitCodeProcess(catProcess,&code)||code!=23)return 35;
  printf("PASS %d clicks through a stalled WebView2 host and watchdog shutdown\n",clicks);
  CloseHandle(catProcess);DestroyWindow(h);return 0;
 }
 if(!openEarly(h))return 9;
 SetForegroundWindow(h);pump(300);
 const auto start=GetTickCount64();
 if(int error=clickBatch(h,"at startup"))return error;
 if(!dragTarget(h))return 36;
 printf("PASS mouse down, drag and release through Cat\n");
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
 if(!postTray(h,WM_RBUTTONUP)||!waitFor([]{return menuState(true);}))return 21;
 if(!transition(WM_WTSSESSION_CHANGE,WTS_SESSION_LOCK,false)||
    !waitFor([]{return menuState(false);})||
    !transition(WM_WTSSESSION_CHANGE,WTS_SESSION_UNLOCK,true))return 17;
 SetForegroundWindow(h);pump(300);
 if(int error=clickBatch(h,"after locking with an open tray menu and unlocking"))return error;
 if(!transition(WM_POWERBROADCAST,PBT_APMSUSPEND,false)||
    !transition(WM_POWERBROADCAST,PBT_APMRESUMEAUTOMATIC,true))return 18;
 if(int error=clickBatch(h,"after simulated suspend/resume"))return error;
 if(!transition(WM_WTSSESSION_CHANGE,WTS_SESSION_LOCK,false)||
    !transition(WM_POWERBROADCAST,PBT_APMSUSPEND,false)||
    !transition(WM_POWERBROADCAST,PBT_APMRESUMEAUTOMATIC,false)||
    !transition(WM_WTSSESSION_CHANGE,WTS_SESSION_UNLOCK,true))return 19;
 if(int error=clickBatch(h,"after resume while locked, then unlock"))return error;
 DWORD baseline=0,handles=0;
 if(!GetProcessHandleCount(catProcess,&baseline))return 22;
 for(int round=0;round<12;round++){
  if(!cyclePanel(h))return 15;
  SetForegroundWindow(h);pump(300);
  if(int error=clickBatch(h,"after repeated panel open/close"))return error;
  pump(6000);
  if(!passive()||GetForegroundWindow()!=h)return 20;
 }
 if(!GetProcessHandleCount(catProcess,&handles))return 22;
 printf("Host handles before and after 12 additional panel cycles: %lu, %lu\n",baseline,handles);
 for(int round=0;round<10;round++){
  pump(7500);
  if(int error=clickBatch(h,"sustained operation"))return error;
 }
 while(GetTickCount64()-start<300000){pump(250);if(!passive()||GetForegroundWindow()!=h)return 20;}
 if(int error=clickBatch(h,"after 300+ s of operation"))return error;
 if(!postTray(h,WM_RBUTTONUP)||!waitFor([]{return menuState(true);}))return 23;
 printf("PASS %d real clicks through Cat in %llu ms. Tray menu open for independent quit.\n",clicks,GetTickCount64()-start);
 CloseHandle(catProcess);
 DestroyWindow(h);return 0;
}
