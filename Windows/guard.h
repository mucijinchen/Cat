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
int stopCat(){
 HANDLE event=OpenEventW(EVENT_MODIFY_STATE,FALSE,stopName);
 if(!event)return GetLastError()==ERROR_FILE_NOT_FOUND?0:1;
 bool sent=SetEvent(event);CloseHandle(event);
 return sent?0:1;
}
