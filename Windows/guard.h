#pragma once
// No WebView, audio, synchronous window calls or input hooks on this thread.
// The stop event belongs to Cat in the current logon session only.
constexpr WCHAR stopName[]=L"Local\\mucijinchen.Cat.Stop.v1";
constexpr UINT pulseMessage=WM_APP+18;
HANDLE stopSignal;
HWND guardWindow;
volatile LONG pumpSequence;
DWORD WINAPI guardMain(void*){
 LONG previous=0;
 unsigned missed=0;
 while(WaitForSingleObject(stopSignal,500)==WAIT_TIMEOUT){
  LONG now=InterlockedCompareExchange(&pumpSequence,0,0);
  missed=now==previous?missed+1:0;previous=now;
  if(missed>=16)break;
  PostMessageW(guardWindow,pulseMessage,0,0);
 }
 // Close normally first. If even shutdown is stuck in a driver, only end
 // this Cat process. Never enumerate or terminate processes by image name.
 PostMessageW(guardWindow,WM_CLOSE,0,0);
 Sleep(3000);
 TerminateProcess(GetCurrentProcess(),23);
 return 0;
}
bool startGuard(HWND h){
 guardWindow=h;
 stopSignal=CreateEventW(nullptr,TRUE,FALSE,stopName);
 if(!stopSignal)return false;
 HANDLE worker=CreateThread(nullptr,0,guardMain,nullptr,0,nullptr);
 if(!worker)return false;
 CloseHandle(worker);
 return true;
}
constexpr WCHAR desktopClass[]=L"Cat.Win32.Desktop";
constexpr WCHAR desktopTitle[]=L"Cat Overlay";
// The singleton is established before the overlay and the stop event.
// Allow a concurrent launch to finish initialization, but never keep the
// singleton alive ourselves while sleeping or report a timeout as success.
bool instanceStarting(){
 HANDLE mutex=OpenMutexW(SYNCHRONIZE,FALSE,desktopClass);
 if(!mutex)return GetLastError()!=ERROR_FILE_NOT_FOUND;
 CloseHandle(mutex);
 return true;
}
HWND waitForDesktop(bool quitting){
 const auto until=GetTickCount64()+2500;
 for(;;){
  HWND window=FindWindowW(desktopClass,desktopTitle);
  if(window||!instanceStarting()||GetTickCount64()>=until)return window;
  if(quitting){
   HANDLE event=OpenEventW(EVENT_MODIFY_STATE,FALSE,stopName);
   if(event){CloseHandle(event);return nullptr;}
  }
  Sleep(25);
 }
}
HANDLE runningCat(HWND window,WCHAR (&path)[MAX_PATH]){
 DWORD pid=0,n=MAX_PATH;
 if(!window||!GetWindowThreadProcessId(window,&pid)||!pid)return nullptr;
 HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
 if(!process)return nullptr;
 if(QueryFullProcessImageNameW(process,0,path,&n))return process;
 CloseHandle(process);return nullptr;
}
int stopCat(){
 HWND window=waitForDesktop(true);
 WCHAR path[MAX_PATH]{};
 HANDLE process=runningCat(window,path);
 HANDLE event=OpenEventW(EVENT_MODIFY_STATE,FALSE,stopName);
 bool ok=false;
 if(event){
  ok=SetEvent(event)!=FALSE;
  CloseHandle(event);
 }else if(GetLastError()==ERROR_FILE_NOT_FOUND){
  // Older Cat builds have no stop event. Ask only the verified Cat overlay
  // to close. A hung legacy process must never be reported as stopped.
  int n=lstrlenW(path);
  if(!window)ok=!instanceStarting();
  else if(process&&n>=8&&!lstrcmpiW(path+n-8,L"\\Cat.exe")&&
          WaitForSingleObject(process,0)==WAIT_TIMEOUT&&window==FindWindowW(desktopClass,desktopTitle))
   ok=PostMessageW(window,WM_CLOSE,0,0)!=FALSE;
 }
 if(process){
  if(ok)ok=WaitForSingleObject(process,5500)==WAIT_OBJECT_0;
  CloseHandle(process);
 }else if(ok){
  auto until=GetTickCount64()+5500;
  while(instanceStarting()){
   if(GetTickCount64()>=until)return 1;
   Sleep(25);
  }
 }
 return ok?0:1;
}
