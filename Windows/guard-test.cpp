// Isolated runner only. The simulated hang is in this disposable test process.
#include <windows.h>
#include <stdio.h>
#include "guard.h"
static int clicks;
static LRESULT CALLBACK target(HWND h,UINT msg,WPARAM w,LPARAM l){
 if(msg==WM_LBUTTONDOWN)++clicks;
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
int main(int argc,char**){
 if(!GetEnvironmentVariableW(L"GITHUB_ACTIONS",nullptr,0))return 2;
 WNDCLASSW c{};c.lpfnWndProc=target;c.hInstance=GetModuleHandleW(nullptr);
 c.lpszClassName=L"Cat.Isolated.ClickTarget";c.hbrBackground=(HBRUSH)(COLOR_WINDOW+1);
 if(!RegisterClassW(&c))return 3;
 HWND h=CreateWindowW(c.lpszClassName,L"Cat click check",WS_OVERLAPPEDWINDOW,30,30,460,350,nullptr,nullptr,c.hInstance,nullptr);
 if(!h)return 4;
 if(argc>1){
  if(!startGuard(h))return 5;
  // No message pump: the watchdog must end this process with code 23.
  Sleep(20000);return 6;
 }
 ShowWindow(h,SW_SHOW);SetForegroundWindow(h);pump(300);
 HWND overlay=nullptr;
 for(int i=0;i<200;i++){
  overlay=FindWindowW(L"Cat.Win32.Desktop",L"Cat Overlay");
  if(overlay&&IsWindowVisible(overlay))break;
  pump(100);
 }
 if(!overlay||!IsWindowVisible(overlay))return 7;
 if(IsWindowEnabled(overlay))return 8;
 const DWORD mask=WS_EX_TOPMOST|WS_EX_TRANSPARENT|WS_EX_NOACTIVATE|WS_EX_LAYERED;
 if((GetWindowLongPtrW(overlay,GWL_EXSTYLE)&mask)!=mask)return 9;
 for(int i=0;i<120;i++){
  POINT p={55+(i%8)*35,75+(i%5)*24};ClientToScreen(h,&p);
  RECT r;GetWindowRect(overlay,&r);
  if(!IsWindowVisible(overlay)||!PtInRect(&r,p))return 10;
  if(!SetCursorPos(p.x,p.y))return 11;
  pump(40);
  if(WindowFromPoint(p)!=h||GetForegroundWindow()!=h)return 12;
  INPUT events[2]{};events[0].type=events[1].type=INPUT_MOUSE;
  events[0].mi.dwFlags=MOUSEEVENTF_LEFTDOWN;
  events[1].mi.dwFlags=MOUSEEVENTF_LEFTUP;
  if(SendInput(2,events,sizeof(INPUT))!=2)return 13;
  pump(70);
  if(clicks!=i+1){printf("Missing click %d, received %d\n",i+1,clicks);return 14;}
  if(i==59)pump(15000);
 }
 printf("PASS 120 real clicks through live Cat overlay before/after idle; foreground stayed on target\n");
 DestroyWindow(h);return 0;
}
