// Hosted CI only. Read positions from the Explorer desktop's own folder
// view. No assumptions about icon ordering, grid spacing or file suffixes.
#include <windows.h>
#include <shlobj.h>
#include <exdisp.h>
#include <shlguid.h>
#include <stdio.h>
#define CHECK(call) do { HRESULT hr=(call); if(FAILED(hr)){fprintf(stderr,"Shell failure at %d: %lx\n",__LINE__,hr);return 1;} } while(0)
int wmain(int argc,wchar_t** argv){
 wchar_t ci[32]{};
 if(argc!=2||!GetEnvironmentVariableW(L"RUNNER_ENVIRONMENT",ci,32)||lstrcmpW(ci,L"github-hosted"))return 2;
 CHECK(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
 IShellWindows* windows=nullptr;
 CHECK(CoCreateInstance(CLSID_ShellWindows,nullptr,CLSCTX_ALL,IID_PPV_ARGS(&windows)));
 VARIANT loc{},root{};loc.vt=VT_I4;loc.lVal=CSIDL_DESKTOP;
 long hwnd=0;IDispatch* desktop=nullptr;
 CHECK(windows->FindWindowSW(&loc,&root,SWC_DESKTOP,&hwnd,SWFO_NEEDDISPATCH,&desktop));
 if(!desktop)return 3;
 IServiceProvider* services=nullptr;
 CHECK(desktop->QueryInterface(IID_PPV_ARGS(&services)));
 IShellBrowser* browser=nullptr;
 CHECK(services->QueryService(SID_STopLevelBrowser,IID_PPV_ARGS(&browser)));
 IShellView* shell=nullptr;
 CHECK(browser->QueryActiveShellView(&shell));
 IFolderView* view=nullptr;
 CHECK(shell->QueryInterface(IID_PPV_ARGS(&view)));
 int n=0;CHECK(view->ItemCount(SVGIO_ALLVIEW,&n));
 POINT grid{};CHECK(view->GetSpacing(&grid));
 int focus=-1;view->GetFocusedItem(&focus);
 for(int i=0;i<n;i++){
  PITEMID_CHILD item=nullptr;CHECK(view->Item(i,&item));
  PWSTR text=nullptr;
  if(SUCCEEDED(SHGetNameFromIDList(item,SIGDN_NORMALDISPLAY,&text))){
   WCHAR full[100];swprintf_s(full,L"%.80s.txt",argv[1]);
   const bool match=!lstrcmpW(text,argv[1])||!lstrcmpW(text,full);
   CoTaskMemFree(text);
   if(match){
    POINT pos{};CHECK(view->GetItemPosition(item,&pos));
    int selected=0;CHECK(view->ItemCount(SVGIO_SELECTION,&selected));
    printf("%ld %ld %d\n",pos.x+grid.x/2,pos.y+grid.y/3,selected==1&&focus==i);
    CoTaskMemFree(item);break;
   }
  }
  CoTaskMemFree(item);
 }
 view->Release();shell->Release();browser->Release();services->Release();
 desktop->Release();windows->Release();CoUninitialize();return 0;
}
