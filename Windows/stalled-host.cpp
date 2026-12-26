// Separate CI executable. Use the live composition window, WebView2 and
// watchdog, but block this test process's UI thread after its first show.
// The installed Cat.exe has no stall switch or test message.
#include <windows.h>
#define wWinMain startTestHost
#include "cat.cpp"
#undef wWinMain

static void CALLBACK stallWhenVisible(HWND,UINT,UINT_PTR timer,DWORD){
 if(!desk.ready||!active||!IsWindowVisible(desk.h))return;
 KillTimer(nullptr,timer);
 if(!SetPropW(desk.h,L"Cat.Test.Stalled",reinterpret_cast<HANDLE>(1))){
  PostQuitMessage(2);return;
 }
 Sleep(20000);
 PostQuitMessage(3);
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE previous,LPWSTR,int showMode){
 WCHAR ci[8]{};
 if(!GetEnvironmentVariableW(L"GITHUB_ACTIONS",ci,ARRAYSIZE(ci))||lstrcmpiW(ci,L"true"))return 2;
 if(!SetTimer(nullptr,0,100,stallWhenVisible))return 1;
 WCHAR trayOnly[]=L"--tray";
 return startTestHost(instance,previous,trayOnly,showMode);
}
