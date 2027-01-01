#include <windows.h>
#include <psapi.h>
#include <dcomp.h>
#include <dwmapi.h>
#include <endpointvolume.h>
#include <mmdeviceapi.h>
#include <WebView2.h>
#include <ids.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <wtsapi32.h>
#include <strsafe.h>
#include "pets.h"
#include "runtime-files.h"
#include "input.h"
#include "refresh.h"
#include "stack-order.h"
#include "startup.h"
#include "guard.h"
#include "recovery.h"
#include "first-pet.h"
#include "pcm.h"
WaveChannel channels[2];
bool owner[2];

constexpr UINT TRAY=WM_APP+1,OPEN=TRAY+1,INFO=OPEN+1,SHOW_SAVE_ERROR=INFO+1;
constexpr wchar_t site[]=L"https://cat.internal/";
struct View{
 HWND h{};
 ICoreWebView2Controller* controller{};
 ICoreWebView2* web{};
 bool ready=false,loading=false,probing=false;
 HMONITOR display{};
 RefreshMode rate;
 PageRecovery recovery;
 void responsive(){
  if(probing){KillTimer(h,ProbeTimeout);probing=false;}
 }
 void send(PCWSTR json){if(ready&&web)web->PostWebMessageAsJson(json);}
 void visible(bool on){
  if(!controller)return;
  controller->put_IsVisible(on);
  ICoreWebView2_19* ext=nullptr;
  if(web&&SUCCEEDED(web->QueryInterface(IID_PPV_ARGS(&ext)))){
   ext->put_MemoryUsageTargetLevel(on?COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL:COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
   ext->Release();
  }
 }
 void bounds(){if(controller){RECT r;GetClientRect(h,&r);controller->put_Bounds(r);}}
 void close(){
  responsive();ready=false;
  KillTimer(h,RetryView);KillTimer(h,ReadyTimeout);
  auto oldController=controller;auto oldWeb=web;
  controller=nullptr;web=nullptr;
  if(oldController){oldController->Close();oldController->Release();}
  if(oldWeb)oldWeb->Release();
 }
} desk,ui;
ICoreWebView2Environment* env;
IDCompositionDevice* comp;
IDCompositionTarget* target;
IDCompositionVisual* root;
IMMDeviceEnumerator* devices;
IAudioEndpointVolume* output;
NOTIFYICONDATAW tray{};
UINT taskbar;
WCHAR path[MAX_PATH],exe[MAX_PATH],data[MAX_PATH],page[32]=L"play";
bool testDeskDone;
bool pendingTab,testing,openPending,mouseOK,active,paused,toy,locked,opened,enabled=true;
bool sessionLocked,suspended,trayPresent;
bool menuOpen,dialogOpen,insideStudio,cursorBusy,saveNotice;
void inside(bool value){
 if(value==insideStudio)return;
 insideStudio=value;
 // Revoke the previous surface even if its stop packet arrives late.
 for(int i=0;i<2;i++)if(owner[i]==insideStudio)channels[i].stop();
 desk.send(value?L"{\"inside\":true}":L"{\"inside\":false}");
}
void deactivateStudio(){
 desk.send(L"{\"controls\":false}");
 ui.send(L"{\"cancel\":true,\"deactivate\":true}");
 for(int i=0;i<2;i++)if(!owner[i])channels[i].stop();
 inside(false);
}
WPARAM pendingInfo;
LeftButton leftButton;
int coat;
HMONITOR monitor;
bool displayDirty;
POINT previous={LONG_MIN,LONG_MIN};
void show(PCWSTR tab);
void updateIcon(bool add);
void sample(PCWSTR action=L"",int dx=0,int dy=0);
// Opt-in cold-start diagnostics. Publish only elapsed milliseconds on our
// own HWND, never paths, settings or input. No I/O or per-frame polling.
struct StartupTrace {
 PCWSTR keys[20]{};
 unsigned used{};
 LARGE_INTEGER start{},freq{};
 void begin(){
  WCHAR value[2]{};
  if(GetEnvironmentVariableW(L"CAT_STARTUP_TIMINGS",value,2)==1&&value[0]==L'1'){
   QueryPerformanceFrequency(&freq);QueryPerformanceCounter(&start);
  }
 }
 void mark(PCWSTR key){
  if(!freq.QuadPart||used>=ARRAYSIZE(keys)||GetPropW(desk.h,key))return;
  LARGE_INTEGER now;QueryPerformanceCounter(&now);
  if(SetPropW(desk.h,key,reinterpret_cast<HANDLE>(1+(now.QuadPart-start.QuadPart)*1000/freq.QuadPart)))keys[used++]=key;
 }
 void clear(){
  while(used)RemovePropW(desk.h,keys[--used]);
 }
} launch;
FirstPet firstPet;
void finishFirstPose(){
 KillTimer(desk.h,FirstPose);
 KillTimer(desk.h,PoseDeadline);
 if(firstPet.window)launch.mark(L"Cat.Start.handoff");
 firstPet.finish();
}
void report(PCWSTR text){
 if(!testing)return;
 FILE* f=_wfopen(L"selfcheck.txt",L"a");
 if(f){fprintf(f,"%ls\n",text);fclose(f);}
}
// Query each HWND separately. Moving the studio does not move the desktop
// pet. Cache the monitor on ordinary moves, refresh even on same-DPI mode
// switches and always resend to a newly created WebView.
void refreshDisplay(View& v,bool force=false){
 if(!v.ready||!v.h)return;
 HMONITOR m=MonitorFromWindow(v.h,MONITOR_DEFAULTTONEAREST);
 if(!force&&m==v.display&&m)return;
 MONITORINFOEXW info{};info.cbSize=sizeof(info);
 DEVMODEW mode{};mode.dmSize=sizeof(mode);
 const bool ok=m&&GetMonitorInfoW(m,&info)&&EnumDisplaySettingsW(info.szDevice,ENUM_CURRENT_SETTINGS,&mode);
 v.display=ok?m:nullptr;
 v.rate.update(ok?mode.dmDisplayFrequency:0);
 wchar_t line[100];
 if(testing){
  StringCchPrintfW(line,100,L"refresh %s hz=%u api=%s",&v==&desk?L"desktop":L"studio",v.rate.hz,ok?L"current":L"unknown");
  report(line);
 }
 StringCchPrintfW(line,100,L"{\"displayHz\":%u}",v.rate.hz);
 v.send(line);
}
// Count private committed bytes, not shared DLL pages or unrelated Edge processes.
SIZE_T privateBytes(DWORD pid){
 HANDLE proc=OpenProcess(PROCESS_QUERY_INFORMATION|PROCESS_VM_READ,FALSE,pid);
 if(!proc)return 0;
 PROCESS_MEMORY_COUNTERS_EX pm{};
 GetProcessMemoryInfo(proc,(PROCESS_MEMORY_COUNTERS*)&pm,sizeof(pm));
 CloseHandle(proc);return pm.PrivateUsage;
}
void recordMemory(PCWSTR stage){
 ICoreWebView2Environment8* ext=nullptr;
 if(FAILED(env->QueryInterface(IID_PPV_ARGS(&ext))))return;
 ICoreWebView2ProcessInfoCollection* list=nullptr;
 if(SUCCEEDED(ext->GetProcessInfos(&list))){
  UINT32 n=0,measured=0;list->get_Count(&n);
  auto host=privateBytes(GetCurrentProcessId()),total=host;
  for(UINT32 i=0;i<n;i++){
   ICoreWebView2ProcessInfo* process=nullptr;
   if(FAILED(list->GetValueAtIndex(i,&process)))continue;
   INT32 id=0;process->get_ProcessId(&id);process->Release();
   auto bytes=privateBytes(id);
   if(bytes){total+=bytes;measured++;}
  }
  wchar_t buf[200];
  StringCchPrintfW(buf,200,L"%s private commit KiB: native %llu total %llu (%u/%u WebView2 processes)",stage,host/1024,total/1024,measured,n);
  report(buf);list->Release();
 }
 ext->Release();
}
void fail(PCWSTR text,HRESULT hr){
 wchar_t buf[512];StringCchPrintfW(buf,512,L"%s (0x%08X)",text,(unsigned)hr);
 if(testing)report(L"FAIL WebView2 or Windows initialization");
 else MessageBoxW(nullptr,buf,L"Cat",MB_ICONERROR);
 PostQuitMessage(1);
}
#define CHECK(expr) do{HRESULT result_=(expr);if(FAILED(result_)){fail(L"Cat 无法初始化 WebView2 或桌面合成",result_);return result_;}}while(0)
// All callbacks have process lifetime and execute on the STA window thread.
template<class I,class A,class B> struct Handler final:I {
 using Fn=HRESULT(*)(A,B);
 Fn fn;
 Handler(Fn f):fn(f){}
 HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** out) override{
  if(!out)return E_POINTER;
  *out=nullptr;
  if(id!=IID_IUnknown&&id!=__uuidof(I))return E_NOINTERFACE;
  *out=static_cast<I*>(this);AddRef();return S_OK;
 }
 ULONG STDMETHODCALLTYPE AddRef()override{return 2;}
 ULONG STDMETHODCALLTYPE Release()override{return 1;}
 HRESULT STDMETHODCALLTYPE Invoke(A a,B b)override{return fn(a,b);}
};
struct LoginRegistry {
 static constexpr auto key=L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
 wchar_t cmd[MAX_PATH+32]{};
 LoginRegistry(){StringCchPrintfW(cmd,ARRAYSIZE(cmd),L"\"%s\" --tray",exe);}
 LoginEntry read(PCWSTR name){
  wchar_t value[MAX_PATH+32]{};DWORD bytes=sizeof(value);
  const auto result=RegGetValueW(HKEY_CURRENT_USER,key,name,RRF_RT_REG_SZ|RRF_NOEXPAND,nullptr,value,&bytes);
  if(result==ERROR_FILE_NOT_FOUND)return LoginEntry::Missing;
  if(result==ERROR_MORE_DATA||result==ERROR_UNSUPPORTED_TYPE)return LoginEntry::Foreign;
  if(result!=ERROR_SUCCESS)return LoginEntry::Error;
  const size_t n=lstrlenW(value);
  if(bytes!=(n+1)*sizeof(wchar_t))return LoginEntry::Foreign;
  if(!lstrcmpiW(value,cmd))return LoginEntry::Ours;
  constexpr wchar_t suffix[]=L"\\Cat.exe\" --tray";
  const size_t tail=ARRAYSIZE(suffix)-1;
  return value[0]==L'"'&&n>tail&&!lstrcmpiW(value+n-tail,suffix)?LoginEntry::AnotherCat:LoginEntry::Foreign;
 }
 bool removeOwned(PCWSTR name){
  return read(name)==LoginEntry::Ours&&RegDeleteKeyValueW(HKEY_CURRENT_USER,key,name)==ERROR_SUCCESS;
 }
 bool create(){
  return read(loginName)==LoginEntry::Missing&&RegSetKeyValueW(HKEY_CURRENT_USER,key,loginName,REG_SZ,cmd,
    (lstrlenW(cmd)+1)*sizeof(wchar_t))==ERROR_SUCCESS;
 }
};
void hardware(int edit=-1){
 wchar_t m[512];
 LoginRegistry registry;
 const auto result=testing?LoginState::Off:startup(registry,edit);
 const auto login=result==LoginState::Failed&&edit>=0?startup(registry):result;
 StringCchPrintfW(m,ARRAYSIZE(m),L"{\"hardware\":{\"test\":%s,\"mouse\":%s,\"volumeOK\":%s,\"login\":%s,\"oldLogin\":%s,\"loginConflict\":%s,\"loginFailed\":%s,\"locked\":%s,"
   L"\"resume\":{\"paused\":%s,\"toy\":%s,\"locked\":%s,\"inside\":%s}}}",
   testing?L"true":L"false",mouseOK?L"true":L"false",output?L"true":L"false",login==LoginState::On?L"true":L"false",
   login==LoginState::OtherFolder?L"true":L"false",login==LoginState::Conflict?L"true":L"false",
   result==LoginState::Failed?L"true":L"false",locked?L"true":L"false",
   paused?L"true":L"false",toy?L"true":L"false",locked?L"true":L"false",insideStudio?L"true":L"false");
 desk.send(m);
}
constexpr UINT VOL_CHANGED=WM_APP+10;
struct EndpointListener final:IAudioEndpointVolumeCallback {
 HWND window=nullptr;
 HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** out)override{
  if(!out)return E_POINTER;
  *out=nullptr;
  if(id!=IID_IUnknown&&id!=__uuidof(IAudioEndpointVolumeCallback))return E_NOINTERFACE;
  *out=static_cast<IAudioEndpointVolumeCallback*>(this);AddRef();return S_OK;
 }
 ULONG STDMETHODCALLTYPE AddRef()override{return 2;}
 ULONG STDMETHODCALLTYPE Release()override{return 1;}
 HRESULT STDMETHODCALLTYPE OnNotify(AUDIO_VOLUME_NOTIFICATION_DATA*)override{
  PostMessageW(window,VOL_CHANGED,0,0);return S_OK;
 }
} listener;
// Visual hosting can leave a second, monitor-sized HWND behind ordinary
// apps and in front of Explorer. It is a sibling, not a child of desk.h,
// so it does not inherit the overlay's hit-test policy. Restrict the fix
// to this WebView's browser process, unowned composition surface and bounds.
// Do not touch the interactive controller, popup menus or other browsers.
struct DesktopSurface {
 UINT32 browser=0;
 HWND known=nullptr;
 bool safe=true;
 RECT bounds{};
 bool matches(HWND h) const {
  DWORD pid=0;
  if(!h||!GetWindowThreadProcessId(h,&pid)||pid!=browser||GetWindow(h,GW_OWNER))return false;
  constexpr LONG_PTR flags=WS_EX_LAYERED|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_NOREDIRECTIONBITMAP;
  if((GetWindowLongPtrW(h,GWL_EXSTYLE)&flags)!=flags||!(GetWindowLongPtrW(h,GWL_STYLE)&WS_POPUP))return false;
  WCHAR name[64];RECT r{};
  return GetClassNameW(h,name,ARRAYSIZE(name))&&!lstrcmpW(name,L"Chrome_WidgetWin_1")&&
         GetWindowRect(h,&r)&&EqualRect(&r,&bounds);
 }
 static BOOL CALLBACK visit(HWND h,LPARAM arg){
  auto& surface=*reinterpret_cast<DesktopSurface*>(arg);
  if(!surface.matches(h))return TRUE;
  surface.known=h;
  const auto style=GetWindowLongPtrW(h,GWL_EXSTYLE);
  if(!(style&WS_EX_TRANSPARENT)){
   SetWindowLongPtrW(h,GWL_EXSTYLE,style|WS_EX_TRANSPARENT);
   if(!(GetWindowLongPtrW(h,GWL_EXSTYLE)&WS_EX_TRANSPARENT)&&surface.matches(h))surface.safe=false;
  }
  return TRUE;
 }
 void check(bool fullScan=false){
  if(!desk.web||!browser||!GetWindowRect(desk.h,&bounds))return;
  safe=true;
  if(fullScan||!matches(known)){
   known=nullptr;
   EnumWindows(visit,reinterpret_cast<LPARAM>(this));
  }else visit(known,reinterpret_cast<LPARAM>(this));
  if(!safe){
   // Never leave a failed input shield over the desktop.
   active=false;ShowWindow(desk.h,SW_HIDE);desk.visible(false);PostQuitMessage(1);
  }
 }
} desktopSurface;
VolumeGate gate;
LPWSTR endpointID;
bool subscribed,pendingVolume,boundOnce;
void unbind(){
 if(output){
  if(subscribed)output->UnregisterControlChangeNotify(&listener);
  output->Release();output=nullptr;
 }
 subscribed=false;
 CoTaskMemFree(endpointID);endpointID=nullptr;
}
void volume(bool notification=false){
 static ULONGLONG retry;
 const auto now=GetTickCount64();
 // The animation can still react when Cat's sound switch is off.
 if(!devices||testing||locked||paused){gate.valid=false;return;}
 // Also check the default endpoint on every notification. A delayed callback
 // from an old output cannot apply its scalar to the new output.
 if(notification||now>=retry){
  retry=now+1000;
  IMMDevice* dev=nullptr;LPWSTR id=nullptr;
  bool had=output;
  if(SUCCEEDED(devices->GetDefaultAudioEndpoint(eRender,eMultimedia,&dev)))dev->GetId(&id);
  if(!id||!endpointID||lstrcmpW(id,endpointID)){
   unbind();
   gate.reset(now,boundOnce);
   if(id&&SUCCEEDED(dev->Activate(__uuidof(IAudioEndpointVolume),CLSCTX_ALL,nullptr,(void**)&output))){
    endpointID=id;id=nullptr;boundOnce=true;
    subscribed=SUCCEEDED(output->RegisterControlChangeNotify(&listener));
   }
  }
  if(dev)dev->Release();
  CoTaskMemFree(id);
  if(had!=bool(output))hardware();
 }else if(subscribed&&gate.valid)return;
 if(!output)return;
 float v;BOOL mute;
 if(FAILED(output->GetMasterVolumeLevelScalar(&v))||FAILED(output->GetMute(&mute))){
  unbind();gate.valid=false;hardware();return;
 }
 int voice=gate.update(v,mute!=FALSE,now);
 if(voice==VolumeGate::animationOnly||(!enabled&&voice>=0))desk.send(L"{\"voice\":-1}");
 else if(voice>=0)desk.send(voice?L"{\"voice\":1}":L"{\"voice\":0}");
}
void sample(PCWSTR action,int dx,int dy){
 if(!active||locked||!desk.ready||!desk.controller)return;
 POINT p;if(!GetCursorPos(&p))return;
 const bool stationary=!*action&&p.x==previous.x&&p.y==previous.y;
 if(stationary&&!displayDirty)return;
 const bool fresh=previous.x==LONG_MIN;
 HMONITOR next=MonitorFromPoint(p,MONITOR_DEFAULTTONEAREST);
 MONITORINFO info{sizeof(info)};if(!next||!GetMonitorInfoW(next,&info))return;
 RECT r=info.rcMonitor;if(r.right<=r.left||r.bottom<=r.top)return;
 // Both the desktop and the panel may receive repeated display broadcasts.
 // Only an actual change of projection should tear down the controller,
 // release the toy or interrupt a sound. Recheck even a stationary pointer.
 static RECT applied{};
 bool change=next!=monitor||fresh||!EqualRect(&r,&applied);
 RECT actual{};
 if(change||(displayDirty&&(!GetWindowRect(desk.h,&actual)||!EqualRect(&r,&actual)))){
  if(!SetWindowPos(desk.h,HWND_TOPMOST,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_NOACTIVATE)){
   displayDirty=true;return;
  }
  desk.bounds();desk.controller->NotifyParentWindowPositionChanged();
 }
 UINT dpi=GetDpiForWindow(desk.h);
 if(!dpi){displayDirty=true;return;}
 static UINT lastDpi=0;
 change=change||lastDpi!=dpi;
 applied=r;displayDirty=false;
 if(stationary&&!change)return;
 if(change){leftButton={};desktopSurface.check(true);if(!active)return;}
 monitor=next;previous=p;lastDpi=dpi;
 if(!lstrcmpW(action,L"left"))leftButton.set(true,GetTickCount64());
 else if(!lstrcmpW(action,L"up"))leftButton={};
 // Size and devicePixelRatio may reach WebView2 on different callbacks.
 // Send CSS dimensions on activation and display changes only.
 wchar_t m[320],viewport[160]{};
 if(change)StringCchPrintfW(viewport,ARRAYSIZE(viewport),
  L",\"viewport\":{\"width\":%.6f,\"height\":%.6f,\"dpr\":%.6f}",
  (r.right-r.left)*96.0/dpi,(r.bottom-r.top)*96.0/dpi,dpi/96.0);
 StringCchPrintfW(m,ARRAYSIZE(m),L"{\"point\":[%.3f,%.3f,\"%s\",%d,%d],\"screen\":%d%s}",
  (p.x-r.left)*96.0/dpi,(p.y-r.top)*96.0/dpi,action,dx,dy,(int)change,viewport);
 desk.send(m);
}
// Inspect only the shared Windows shapes. Avoid altering the cursor
// scheme or sending input. Only take over with a live marker heartbeat.
struct CursorLease {
 using Init=BOOL(WINAPI*)();
 using Show=BOOL(WINAPI*)(BOOL);
 HMODULE api=nullptr;
 Init finish=nullptr;
 Show show=nullptr;
 bool tried=false,hidden=false;
 ULONGLONG deadline=0;
 void update(bool eligible){
  const bool before=hidden;
  applyVisibility(eligible);
  if(before!=hidden)
   desk.send(hidden?L"{\"cursorHidden\":true}":L"{\"cursorHidden\":false}");
 }
 void applyVisibility(bool eligible){
  if(!eligible||GetTickCount64()>=deadline){
   if(hidden&&show(TRUE))hidden=false;
   return;
  }
  if(!tried){
   tried=true;
   api=LoadLibraryExW(L"Magnification.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
   if(!api)return;
   auto start=(Init)GetProcAddress(api,"MagInitialize");
   auto end=(Init)GetProcAddress(api,"MagUninitialize");
   auto apply=(Show)GetProcAddress(api,"MagShowSystemCursor");
   if(start&&end&&apply&&start()){show=apply;finish=end;}
  }
  if(show&&!hidden)hidden=show(FALSE)!=FALSE;
 }
 void release(){deadline=0;update(false);}
 void stop(){
  release();
  if(finish)finish();
  if(api)FreeLibrary(api);
 }
} arrow;
bool cursorText=false;
void sampleBusy(){
 if(testing||!active||locked||!desk.ready){arrow.release();return;}
 CURSORINFO info{};info.cbSize=sizeof(info);
 bool known=GetCursorInfo(&info)&&info.hCursor&&(info.flags==CURSOR_SHOWING||(arrow.hidden&&!info.flags));
 bool busy=known&&(info.hCursor==LoadCursorW(nullptr,IDC_WAIT)||info.hCursor==LoadCursorW(nullptr,IDC_APPSTARTING));
 bool text=known&&info.hCursor==LoadCursorW(nullptr,IDC_IBEAM);
 arrow.update(known&&!paused&&!menuOpen&&!dialogOpen&&IsWindowVisible(desk.h)&&
              info.hCursor==LoadCursorW(nullptr,IDC_ARROW));
 if(text!=cursorText){
  cursorText=text;
  desk.send(text?L"{\"textCursor\":true}":L"{\"textCursor\":false}");
 }
 if(busy==cursorBusy)return;
 cursorBusy=busy;
 desk.send(busy?L"{\"busy\":true}":L"{\"busy\":false}");
}
void wheel(int d,bool horizontal){
 if(!active||locked||!d)return;
 int v=wheelPixels(d,horizontal);
 sample(L"scroll",horizontal?v:0,horizontal?0:v);
}
void motion(){
 static LARGE_INTEGER freq{},last{};
 if(!freq.QuadPart)QueryPerformanceFrequency(&freq);
 LARGE_INTEGER t;QueryPerformanceCounter(&t);
 if(!desk.rate.due(t.QuadPart-last.QuadPart,freq.QuadPart))return;
 last=t;sample();
}
void raw(LPARAM l){
 RAWINPUT r{};UINT size=sizeof(r);
 if(GetRawInputData((HRAWINPUT)l,RID_INPUT,&r,&size,sizeof(RAWINPUTHEADER))==(UINT)-1||r.header.dwType!=RIM_TYPEMOUSE)return;
 const auto f=r.data.mouse.usButtonFlags;
 const auto d=(SHORT)r.data.mouse.usButtonData;
 const bool swap=GetSystemMetrics(SM_SWAPBUTTON)!=0;
 if(f&(swap?RI_MOUSE_RIGHT_BUTTON_DOWN:RI_MOUSE_LEFT_BUTTON_DOWN))sample(L"left");
 if(f&(swap?RI_MOUSE_RIGHT_BUTTON_UP:RI_MOUSE_LEFT_BUTTON_UP))sample(L"up");
 if(f&(swap?RI_MOUSE_LEFT_BUTTON_DOWN:RI_MOUSE_RIGHT_BUTTON_DOWN))sample(L"right");
 if(f&RI_MOUSE_MIDDLE_BUTTON_DOWN)sample(L"both");
 if(f&RI_MOUSE_WHEEL)wheel(d,false);
 if(f&RI_MOUSE_HWHEEL)wheel(d,true);
 if(!f)motion();
}
void tab(){
 wchar_t m[64];StringCchPrintfW(m,64,L"{\"page\":\"%s\"}",page);ui.send(m);
}
static bool publishOverlay(){
 return SetLayeredWindowAttributes(desk.h,0,255,LWA_ALPHA)!=FALSE;
}
// Split before multiplying to avoid overflowing a long-running QPC.
static ULONGLONG counterMillis(long long ticks,long long frequency){
 return ULONGLONG(ticks/frequency)*1000+ULONGLONG(ticks%frequency)*1000/frequency;
}
bool passiveWith(LONG_PTR styles){
 constexpr DWORD required=WS_EX_TRANSPARENT|WS_EX_LAYERED|WS_EX_NOACTIVATE;
 return (styles&required)==required&&!IsWindowEnabled(desk.h);
}
bool passive(){return passiveWith(GetWindowLongPtrW(desk.h,GWL_EXSTYLE));}
// Observe the desktop window order on the thread that owns the overlay.
// Receive only event notifications. No input hooks, title reads or changes
// to peer windows. Out-of-context notifications run on this same thread.
// A nested notification must not re-enter an unfinished SetWindowPos.
constexpr UINT orderChanged=WM_APP+19;
struct DesktopOrder {
 HWINEVENTHOOK focus{},show{},reorder{};
 StackOrder<HWND> budget;
 VisualRepair pendingVisual;
 LARGE_INTEGER frequency{};
 // A foreground application may pin itself later without any focus change.
 // Classify its window class on activation. Only this immutable attribute
 // is reused, never z-order, visibility, monitor bounds or pinned state.
 HWND knownPeer{};
 ULONG_PTR knownClass{};
 bool eligibleClass(HWND h,ULONG_PTR atom=0){
  if(!atom)atom=GetClassLongPtrW(h,GCW_ATOM);
  if(h==knownPeer && atom && atom==knownClass)return true;
  WCHAR cls[64]{};
  if(!GetClassNameW(h,cls,ARRAYSIZE(cls))||!wcscmp(cls,L"#32768")||
     !_wcsicmp(cls,L"tooltips_class32")||!wcscmp(cls,L"Shell_TrayWnd")||
     !wcscmp(cls,L"Shell_SecondaryTrayWnd"))return false;
  knownPeer=h;knownClass=atom;
  return true;
 }
 // The host spans the current monitor. Its own thread invalidates this
 // on every geometry change. A rank-only change leaves it untouched.
 // Never cache the foreground peer's rectangle, style or rank.
 RECT hostBounds{};
 bool hostValid=false;
 bool overlapsHost(RECT bounds){
  RECT overlap{};
  if(!hostValid){
   if(!GetWindowRect(desk.h,&hostBounds)||hostBounds.right<=hostBounds.left||
      hostBounds.bottom<=hostBounds.top)return false;
   hostValid=true;
  }
  return IntersectRect(&overlap,&bounds,&hostBounds)!=FALSE;
 }
 bool queued=false,checking=false,running=false;
 // HWND order and DirectComposition updates are consumed separately.
 // SetRoot(sameRoot) can be a no-op. Change only the outer clip on
 // an actual repair so the retained subtree has a real update in the
 // compositor. Both states include every client pixel and its AA fringe.
 // Do not invalidate the WebView, detach content or wait for vblank.
 bool fullClip=false;
 void refreshVisual(bool resizing=false){
  if(resizing){pendingVisual.cancel();coveredUntil=0;}
  if(!root||!comp||!target||(!fullClip&&(resizing||!desk.ready)))return;
  if(fullClip){
   if(FAILED(root->SetClip(static_cast<IDCompositionClip*>(nullptr))))return;
   fullClip=false;
  }else{
   RECT r{};
   if(!GetClientRect(desk.h,&r)||r.right<=0||r.bottom<=0)return;
   const D2D_RECT_F frame{-1.f,-1.f,float(r.right)+1.f,float(r.bottom)+1.f};
   if(FAILED(root->SetClip(frame)))return;
   fullClip=true;
  }
  if(FAILED(comp->Commit())&&fullClip){
   // Do not leave a stale pending clip for a later monitor change.
   if(SUCCEEDED(root->SetClip(static_cast<IDCompositionClip*>(nullptr)))){
    fullClip=false;comp->Commit();
   }
  }
 }
 // A desktop copy can straddle a promotion and queue the old order for
 // more than one present. After verifying the new order, keep composition
 // live for two refreshes, even when the pet is asleep. Only the left
 // limit of an oversized clip changes, from -2 to -4 physical pixels.
 // The visual's content, transform, opacity and hit testing never change.
 // One transaction, no thread waiting on vblank or asking JS to paint.
 VisualRepair::Time coveredUntil=0;
 void coverPresents(VisualRepair::Time now){
  if(!root||!comp||!target||now<coveredUntil)return;
  RECT r{};
  if(!GetClientRect(desk.h,&r)||r.right<=0||r.bottom<=0)return;
  const double span=VisualRepair::coverage(desk.rate.hz);
  IDCompositionRectangleClip* clip=nullptr;
  IDCompositionAnimation* edge=nullptr;
  if(SUCCEEDED(comp->CreateRectangleClip(&clip))&&
     SUCCEEDED(comp->CreateAnimation(&edge))&&
     SUCCEEDED(edge->AddCubic(0,-2.f,float(-2./span),0,0))&&
     SUCCEEDED(edge->End(span,-4.f))&&
     SUCCEEDED(clip->SetLeft(edge))&&SUCCEEDED(clip->SetTop(-2.f))&&
     SUCCEEDED(clip->SetRight(float(r.right)+2.f))&&
     SUCCEEDED(clip->SetBottom(float(r.bottom)+2.f))&&
     SUCCEEDED(root->SetClip(clip))){
   fullClip=true;
   if(SUCCEEDED(comp->Commit()))coveredUntil=now+VisualRepair::Time(1000*span);
   else refreshVisual(true);
  }
  if(edge)edge->Release();
  if(clip)clip->Release();
 }
 // Locate a promoted foreground peer by rank alone. Hidden shell
 // windows in front of it require no style, geometry or DWM queries.
 bool frontPeer(HWND h,HWND above,const WINDOWINFO* front) {
  if(!h||!above)return false;
  for(int n=0;n<64&&above&&above!=desk.h&&above!=h;++n)
   above=GetWindow(above,GW_HWNDPREV);
  if(above!=h)return false;
  const auto style=front?front->dwStyle:GetWindowLongPtrW(h,GWL_STYLE);
  if((style&(WS_VISIBLE|WS_MINIMIZE))!=WS_VISIBLE)return false;
  RECT bounds{};
  if(front)bounds=front->rcWindow;
  else if(!GetWindowRect(h,&bounds))return false;
  return eligibleClass(h,front?front->atomWindowType:0)&&overlapsHost(bounds);
 }
 // Restoring rank moves an already-populated surface. Do not mutate
 // the DirectComposition tree in that transaction. Check opacity on the
 // posted message and renew composition, then probe after one refresh. The clock
 // is a scheduling hint for stale visuals, not a test of visible pixels.
 void verifyRetained(VisualRepair::Time now,long long verifiedAt){
  if(!desk.ready)return;
  if(verifiedAt>0){
   DCOMPOSITION_FRAME_STATISTICS stats{};
   if(comp && SUCCEEDED(comp->GetFrameStatistics(&stats)) &&
      stats.timeFrequency.QuadPart==frequency.QuadPart &&
      VisualRepair::behind(verifiedAt,stats.lastFrameTime.QuadPart))refreshVisual();
   return;
  }
  BYTE alpha=0;DWORD attributes=0;
  const bool opaque=GetLayeredWindowAttributes(desk.h,nullptr,&alpha,&attributes)&&
                    (attributes&LWA_ALPHA)&&alpha==255;
  const bool visible=opaque||publishOverlay();
  if(!verifiedAt){
   if(visible)coverPresents(now);
   LARGE_INTEGER stamp{};
   QueryPerformanceCounter(&stamp);
   const auto freq=frequency.QuadPart;
   // Start at the end of the verification, not the start of the scan.
   const auto end=freq>0?counterMillis(stamp.QuadPart,freq):now;
   pendingVisual.observe(end,desk.rate.hz,visible?stamp.QuadPart:-1);
  }
 }
 void verifySoon(){
  if(!queued)queued=PostMessageW(desk.h,orderChanged,0,0)!=FALSE;
 }
 void start();
 void stop(){
  running=false;hostValid=false;pendingVisual.cancel();
  if(focus)UnhookWinEvent(focus);
  if(show)UnhookWinEvent(show);
  if(reorder)UnhookWinEvent(reorder);
  focus=show=reorder=nullptr;
 }
 void check(bool notified=false,bool verifying=false,bool reorderEvent=false);
} desktopOrder;

void CALLBACK desktopEvent(HWINEVENTHOOK,DWORD event,HWND window,LONG object,LONG child,DWORD,DWORD){
 auto& order=desktopOrder;
 if(!order.running||!active||locked||paused||window==desk.h||window==ui.h)return;
 // REORDER identifies the parent (the desktop for a top-level reorder).
 // Ignore events from list views, menus and other controls.
 if(event==EVENT_OBJECT_REORDER){
  if(window && window!=GetDesktopWindow() && (object!=OBJID_WINDOW||GetAncestor(window,GA_ROOT)!=window))return;
 }else if(event==EVENT_OBJECT_SHOW){
  if(object!=OBJID_WINDOW||child!=CHILDID_SELF||!window||GetAncestor(window,GA_ROOT)!=window)return;
 }
 // Act before returning to the WebView message pump. Re-read the live
 // order rather than trusting a possibly stale event's HWND.
 if(!order.checking){
  order.check(true,false,event==EVENT_OBJECT_REORDER);
  if(event==EVENT_SYSTEM_FOREGROUND&&window&&GetForegroundWindow()==window)
   order.eligibleClass(window);
 }
 else order.verifySoon();
}
void DesktopOrder::start(){
 QueryPerformanceFrequency(&frequency);
 running=true;
 auto listen=[](DWORD type){
  return SetWinEventHook(type,type,nullptr,desktopEvent,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
 };
 focus=listen(EVENT_SYSTEM_FOREGROUND);
 show=listen(EVENT_OBJECT_SHOW);
 reorder=listen(EVENT_OBJECT_REORDER);
 // A denied registration must not disable the independent timer fallback.
}
void DesktopOrder::check(bool notified,bool verifying,bool reorderEvent){
 if(!running||checking||!active||locked||paused||insideStudio||menuOpen||dialogOpen||!IsWindowVisible(desk.h))return;
 checking=true;
 struct Reset {bool& value;~Reset(){value=false;}} reset{checking};
 // GetTickCount64 can quantize multiple high-refresh intervals into
 // one tick. Keep scan and repair in the same monotonic millisecond base.
 LARGE_INTEGER stamp{};
 const auto freq=frequency.QuadPart;
 const auto now=freq>0 && QueryPerformanceCounter(&stamp)
     ? counterMillis(stamp.QuadPart,freq)
     : GetTickCount64();
 // Only the posted check or the normal pump may commit a retained
 // surface. Reserve it through the scan so a second promotion, a
 // failed geometry read or the contention guard cannot consume it.
 const bool settle=(verifying||!notified)&&pendingVisual.ready(now,verifying);
 const auto onClear=[&](){
  const auto previous=pendingVisual.verifiedAt;
  if(settle&&pendingVisual.take(now,verifying))verifyRetained(now,previous);
 };
 HWND current=GetForegroundWindow();
 HWND above=GetWindow(desk.h,GW_HWNDPREV),peer=nullptr;
 const auto own=GetWindowLongPtrW(desk.h,GWL_EXSTYLE);
 const bool pinnedHost=(own&WS_EX_TOPMOST)!=0;
 bool covered=!pinnedHost;
 // On promotion read one consistent snapshot of the foreground peer.
 // Reuse it only for this callback. Keep the timer's cheap unchanged path.
 WINDOWINFO info{sizeof(WINDOWINFO)};
 const WINDOWINFO* front=notified&&current&&above&&GetWindowInfo(current,&info)?&info:nullptr;
 const bool pinned=current&&((front?front->dwExStyle:GetWindowLongPtrW(current,GWL_EXSTYLE))&WS_EX_TOPMOST);
 if(!covered&&!budget.scan(above,current,pinned,now,notified||settle))return;
 if(!covered&&pinned&&frontPeer(current,above,front)){
  peer=current;covered=true;
 }else if(!covered){
  // A desktop reorder can arrive *before* the peer's topmost bit or
  // relative order becomes visible. Queue one live verification even
  // when the first read still shows the ordinary band. Repeated events
  // share a single message, and a verification cannot repost itself.
  if(notified&&budget.confirm(above,current,pinned,reorderEvent,verifying))verifySoon();
  if(!above){onClear();return;}
  RECT screen{};
  if(!GetWindowRect(desk.h,&screen))return;
  // Check the remaining background peers for virtual desktop cloaking.
  for(int n=0;above&&above!=desk.h&&n<64;n++,above=GetWindow(above,GW_HWNDPREV)){
   const auto style=GetWindowLongPtrW(above,GWL_STYLE);
   if((style&(WS_VISIBLE|WS_MINIMIZE))!=WS_VISIBLE)continue;
   RECT rect{},overlap{};
   if(!GetWindowRect(above,&rect)||!IntersectRect(&overlap,&rect,&screen))continue;
   if(!eligibleClass(above))continue;
   DWORD cloaked=0;
   if(!IsWindowVisible(above)||IsIconic(above))continue;
   if(SUCCEEDED(DwmGetWindowAttribute(above,DWMWA_CLOAKED,&cloaked,sizeof(cloaked)))&&cloaked)continue;
   peer=above;covered=true;break;
  }
 }
 if(!covered){onClear();return;}
 if(passiveWith(own)&&budget.repair(peer,now,desk.rate.hz)){
  // A competing topmost window changes our position *within* the
  // topmost band. Move to its head, without reassigning topmost status.
  // Restore that status explicitly only if it was actually lost.
  // This is a rank-only change to a retained, click-through surface.
  // Skip synchronous erase messages across competing threads, without
  // suppressing normal redraw or changing focus or geometry.
  constexpr UINT promote=SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER|
                         SWP_NOSENDCHANGING|SWP_DEFERERASE;
  const bool restored=SetWindowPos(desk.h,pinnedHost?HWND_TOP:HWND_TOPMOST,0,0,0,0,promote)!=FALSE;
  // A peer may retake the lead before the current callback returns. Do
  // not wait for the next RAWINPUT/WM_TIMER sample or post recursively.
  if(restored)pendingVisual.arm(now,desk.rate.hz);
  if(!verifying)verifySoon();
 }
}
void setActive(bool on){
 if(active==on)return;
 active=on;cursorBusy=false;cursorText=false;
 if(!on)arrow.release();
 leftButton={};
 if(on&&!passive()){PostQuitMessage(1);return;}
 if(!on){desktopOrder.pendingVisual.cancel();ShowWindow(desk.h,SW_HIDE);}
 desk.visible(on);
 if(on){previous.x=LONG_MIN;sample();sampleBusy();ShowWindow(desk.h,SW_SHOWNOACTIVATE);desktopSurface.check(true);}
}
void panelVisibility(){
 if(!ui.ready)return;
 bool blocked=!desk.ready||locked||!opened||IsIconic(ui.h);
 ui.send(blocked?L"{\"blocked\":true}":L"{\"blocked\":false}");
 if(blocked)deactivateStudio();
}
void sessionChanged(){
 // Lock and suspend can overlap. Do not show the desktop on a wake that
 // still leaves the workstation locked, even if a stale flags message arrives.
 bool blocked=sessionLocked||suspended;
 if(locked==blocked)return;
 locked=blocked;
 previous.x=LONG_MIN;monitor=nullptr;gate.reset(GetTickCount64(),false);
 if(locked){
  finishFirstPose();
  if(menuOpen)EndMenu();
  setActive(false);
  for(auto& channel:channels)channel.stop();
  desk.responsive();ui.responsive();
  desk.send(L"{\"locked\":true}");
 }else{
  volume(true);
  desk.send(L"{\"locked\":false}");
  if(openPending&&desk.ready)PostMessageW(desk.h,OPEN,1,0);
 }
 panelVisibility();
}
// Never close a controller inside a WebView callback. A failing page is
// silenced immediately. The other page remains blocked while the desktop
// cannot accept settings. Keep the native watchdog active throughout.
void scheduleRepair(View& v,bool recreate){
 if(testing){report(L"FAIL WebView2 process, script or navigation");PostQuitMessage(1);return;}
 if(&v==&ui&&!opened)return;
 const bool pending=v.recovery.pending;
 auto delay=v.recovery.queue(GetTickCount64(),recreate);
 if(pending)return;
 v.responsive();v.ready=false;
 KillTimer(v.h,ReadyTimeout);
 if(&v==&desk){
  finishFirstPose();
  setActive(false);panelVisibility();
  for(auto& channel:channels)channel.stop();
 }else{
  deactivateStudio();
  desk.send(L"{\"markPreview\":0}");
 }
 if(delay&&!SetTimer(v.h,RetryView,delay,nullptr))fail(L"无法安排页面恢复",E_FAIL);
}
void message(bool main,PCWSTR s){
 View& v=main?desk:ui;
 if(v.recovery.pending)return;
 v.responsive();
 if(!lstrcmpW(s,L"renderFailed")||!lstrcmpW(s,L"rendererFailed")){
  scheduleRepair(v,false);return;
 }
 if(!lstrcmpW(s,L"ready")){
  launch.mark(main?L"Cat.Start.script":L"Cat.Start.home");
  report(main?L"Desktop ready":L"Studio ready");
  v.ready=true;KillTimer(v.h,ReadyTimeout);
  refreshDisplay(v,true);
  if(main&&!testing&&launch.freq.QuadPart)v.send(L"{\"startupProbe\":true}");
  if(!main)pendingTab=true;
  if(testing&&!main&&testDeskDone)ui.send(L"{\"desktopPassed\":true}");
  panelVisibility();
  hardware();
  if(main&&openPending)PostMessageW(desk.h,OPEN,1,0);
  return;
 }
 if(!v.ready)return;
 if(!wcsncmp(s,L"pcm:",4)&&(s[4]=='0'||s[4]=='1')&&s[5]==':'){
  int index=s[4]-'0';
  if(!s[6]){if(owner[index]==main)channels[index].stop();return;}
  if(!enabled||locked||paused||(main?!active:(!opened||!desk.ready||IsIconic(ui.h)||(!testing&&GetForegroundWindow()!=ui.h))))return;
  if(!testing&&main==insideStudio)return;
  bool played=channels[index].play(s+6,index==1,testing);
  if(played)owner[index]=main;
  if(testing&&main&&played)desk.send(index?L"{\"pcmLoop\":true}":L"{\"pcmVoice\":true}");
  return;
 }
 if(testing&&main&&!wcsncmp(s,L"probe:",6)){
  // Test only our WebView bridge. Never move the cursor or change system sound.
  const auto cmd=s+6;
  if(!lstrcmpW(cmd,L"follow")){
   // A 2.4 s sweep expressed in client units, confined to the test app.
   static ULONGLONG start=0;
   if(!start)start=GetTickCount64();
   double u=((GetTickCount64()-start)%2400)/2400.0;
   wchar_t line[100];
   StringCchPrintfW(line,100,L"{\"point\":[%.2f,320,\"\",0,0]}",230.0+420.0*u);
   desk.send(line);
  }else if(!lstrcmpW(cmd,L"dragStart")||!lstrcmpW(cmd,L"dragMove")||!lstrcmpW(cmd,L"dragEnd")){
   static ULONGLONG start=0;
   const auto t=GetTickCount64();
   const bool down=!lstrcmpW(cmd,L"dragStart"),up=!lstrcmpW(cmd,L"dragEnd");
   if(down)start=t;
   const double u=(t-start)/2500.0;
   wchar_t line[100];
   StringCchPrintfW(line,100,L"{\"point\":[%.2f,320,\"%s\",0,0]}",620.0-360.0*(u>1?1:u),down?L"left":up?L"up":L"");
   desk.send(line);
  }else if(!lstrcmpW(cmd,L"micro")){
   static int i=0;wchar_t line[100];
   StringCchPrintfW(line,100,L"{\"point\":[%.1f,320,\"\",0,0]}",400.0+.5*i++);
   desk.send(line);
  }else if(!lstrcmpW(cmd,L"up")||!lstrcmpW(cmd,L"down")){
   int d=cmd[0]=='u'?32:-32;
   wheel(d,false);
  }else{
   static VolumeGate simulated;
   auto t=GetTickCount64();
   if(!simulated.valid)simulated.update(.5f,false,t);
   int v=simulated.update(cmd[0]=='l'?.8f:.25f,false,t);
   if(v>=0)desk.send(v?L"{\"voice\":1}":L"{\"voice\":0}");
  }
  return;
 }
 if(testing&&!wcsncmp(s,L"diagnostic:",11)){report(s);return;}
 if(testing&&(!lstrcmpW(s,L"passed")||!lstrcmpW(s,L"failed"))){
  static int mask;
  if(*s&&s[0]==L'f'){report(L"FAIL renderer");PostQuitMessage(1);return;}
  if(main){testDeskDone=true;ui.send(L"{\"desktopPassed\":true}");}
  mask|=main?1:2;
  report(main?L"Desktop passed":L"Studio passed");
  if(mask==3)SetTimer(desk.h,4,500,nullptr);
  return;
 }
 if(main){
  if(!lstrcmpW(s,L"desktopPaint")){
   finishFirstPose();
  }else if(launch.freq.QuadPart&&!lstrcmpW(s,L"firstPaint")){
   launch.mark(L"Cat.Start.paint");
  }else if(!lstrcmpW(s,L"sampleCursor")){
   if(!mouseOK&&!testing)sample();
  }else if(!wcsncmp(s,L"sync:",5)){
   ui.send(s+5);
   // A voice/mark delivery may precede the full settings snapshot.
   if(ui.ready&&pendingTab&&wcsstr(s+5,L"\"state\":{")){tab();pendingTab=false;}
  }else if(!wcsncmp(s,L"flags:",6)&&wcslen(s)>11){
   const bool hadSound=enabled,wasPaused=paused;
   bool on=s[6]=='1'&&!locked;enabled=s[7]=='1';paused=s[8]=='1';toy=s[9]=='1';
   if(hadSound!=enabled||wasPaused!=paused){
    gate.reset(GetTickCount64(),false);
    if(!paused&&!locked)volume(true);
   }
   for(unsigned i=0;i<ARRAYSIZE(coats);i++)if(!lstrcmpW(coats[i],s+11))coat=i;
   if(!enabled||paused)for(auto& channel:channels)channel.stop();
   setActive(on);
   if(!on)finishFirstPose();
   else launch.mark(L"Cat.Start.active");
  }else if(!lstrcmpW(s,L"cursor:true")&&!testing&&active&&!locked&&!paused){
   arrow.deadline=GetTickCount64()+600;
   sampleBusy();
  }else if(!lstrcmpW(s,L"cursor:false")){
   arrow.release();
  }else if(!wcsncmp(s,L"fps:",4)){
   StringCchPrintfW(tray.szTip,128,L"Cat · %.96s",s+4);
   if(trayPresent)updateIcon(false);
  }else if(!lstrcmpW(s,L"saveError"))PostMessageW(desk.h,SHOW_SAVE_ERROR,0,0);
  else if(!lstrcmpW(s,L"available")||!lstrcmpW(s,L"newer")||!lstrcmpW(s,L"current")||!lstrcmpW(s,L"offline"))
   PostMessageW(desk.h,INFO,*s,0);
 }else{
  if(!wcsncmp(s,L"settings:",9)&&wcslen(s)<4096){
   wchar_t m[4140];StringCchPrintfW(m,4140,L"{\"settings\":%s}",s+9);desk.send(m);
  }else if(!wcsncmp(s,L"markPreview:",12)&&wcslen(s)<48){
   wchar_t m[80];StringCchPrintfW(m,80,L"{\"markPreview\":%s}",s+12);desk.send(m);
  }else if(!wcsncmp(s,L"controls:",9)&&!testing){
   bool over=s[9]=='t'&&desk.ready&&opened&&!locked&&!IsIconic(ui.h)&&GetForegroundWindow()==ui.h;
   desk.send(over?L"{\"controls\":true}":L"{\"controls\":false}");
  }else if(!wcsncmp(s,L"inside:",7)&&!testing)
    inside(s[7]=='t'&&desk.ready&&opened&&!locked&&!IsIconic(ui.h)&&GetForegroundWindow()==ui.h);
  else if(!wcsncmp(s,L"login:",6)&&!testing){hardware(s[6]=='t');}
  else if(!lstrcmpW(s,L"purr"))desk.send(L"{\"command\":\"purr\"}");
  else if(!lstrcmpW(s,L"voice"))desk.send(L"{\"voice\":1,\"preview\":true}");
  else if(!lstrcmpW(s,L"retrySave"))desk.send(L"{\"command\":\"retrySave\"}");
  else if(!lstrcmpW(s,L"defaults"))desk.send(L"{\"command\":\"defaults\"}");
  else if(!lstrcmpW(s,L"updates"))desk.send(L"{\"command\":\"updates\"}");
  else if(!lstrcmpW(s,L"quit"))PostQuitMessage(0);
 }
}
using Web=ICoreWebView2*;
// Only Cat's local pages may start the pet sounds without receiving a click.
// The desktop controller is intentionally click-through.
Handler<ICoreWebView2PermissionRequestedEventHandler,Web,ICoreWebView2PermissionRequestedEventArgs*> permissions(
 [](Web,ICoreWebView2PermissionRequestedEventArgs* args)->HRESULT{
  COREWEBVIEW2_PERMISSION_KIND kind{};LPWSTR url=nullptr;
  bool allow=SUCCEEDED(args->get_PermissionKind(&kind))&&kind==COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY&&
    SUCCEEDED(args->get_Uri(&url))&&url&&!wcsncmp(url,site,lstrlenW(site));
  CoTaskMemFree(url);
  return args->put_State(allow?COREWEBVIEW2_PERMISSION_STATE_ALLOW:COREWEBVIEW2_PERMISSION_STATE_DENY);
 });
Handler<ICoreWebView2WebMessageReceivedEventHandler,Web,ICoreWebView2WebMessageReceivedEventArgs*> receiver(
 [](Web src,ICoreWebView2WebMessageReceivedEventArgs* args)->HRESULT{
  LPWSTR origin=nullptr,s=nullptr;
  if(src!=desk.web&&src!=ui.web)return S_OK;
  bool main=src==desk.web;
  if(SUCCEEDED(args->get_Source(&origin))&&origin&&
    !lstrcmpW(origin,main?L"https://cat.internal/desktop.html":L"https://cat.internal/studio.html")&&
    SUCCEEDED(args->TryGetWebMessageAsString(&s))&&s)message(main,s);
  CoTaskMemFree(origin);CoTaskMemFree(s);return S_OK;
 });
Handler<ICoreWebView2NavigationStartingEventHandler,Web,ICoreWebView2NavigationStartingEventArgs*> navigation(
 [](Web src,ICoreWebView2NavigationStartingEventArgs* args)->HRESULT{
  if(src==desk.web)launch.mark(L"Cat.Start.navigation");
  LPWSTR url=nullptr;
  if(FAILED(args->get_Uri(&url))||!url||lstrcmpW(url,src==desk.web?L"https://cat.internal/desktop.html":L"https://cat.internal/studio.html"))args->put_Cancel(TRUE);
  CoTaskMemFree(url);return S_OK;
 });
Handler<ICoreWebView2NewWindowRequestedEventHandler,Web,ICoreWebView2NewWindowRequestedEventArgs*> blockPopup(
 [](Web,ICoreWebView2NewWindowRequestedEventArgs* args)->HRESULT{return args->put_Handled(TRUE);});
Handler<ICoreWebView2ProcessFailedEventHandler,Web,ICoreWebView2ProcessFailedEventArgs*> processFailed(
 [](Web src,ICoreWebView2ProcessFailedEventArgs* args)->HRESULT{
  if(src!=desk.web&&src!=ui.web)return S_OK;
  COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
  if(FAILED(args->get_ProcessFailedKind(&kind)))return S_OK;
  View& v=src==desk.web?desk:ui;
  // A working native message pump doesn't imply a working renderer.
  // Defer controller teardown until after this WebView callback returns.
  if(kind==COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED){
   scheduleRepair(desk,true);
   if(ui.controller&&opened)scheduleRepair(ui,true);
  }else if(kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED||
           kind==COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED)
   scheduleRepair(v,false);
  else if(kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE&&!locked&&!v.probing&&!v.recovery.pending){
   v.probing=SetTimer(v.h,ProbeTimeout,8000,nullptr)!=0;
   if(v.probing)v.send(L"{\"ping\":true}");
   else scheduleRepair(v,true);
  }
  return S_OK;
 });
Handler<ICoreWebView2NavigationCompletedEventHandler,Web,ICoreWebView2NavigationCompletedEventArgs*> navigated(
 [](Web src,ICoreWebView2NavigationCompletedEventArgs* args)->HRESULT{
  if(src!=desk.web&&src!=ui.web)return S_OK;
  BOOL ok=FALSE;COREWEBVIEW2_WEB_ERROR_STATUS status{};
  if(SUCCEEDED(args->get_IsSuccess(&ok))&&ok)return S_OK;
  if(SUCCEEDED(args->get_WebErrorStatus(&status))&&status==COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED)return S_OK;
  scheduleRepair(src==desk.web?desk:ui,false);
  return S_OK;
 });
void loadView(View& v){
 v.ready=false;
 if(!SetTimer(v.h,ReadyTimeout,15000,nullptr)){scheduleRepair(v,true);return;}
 if(&v==&desk)launch.mark(L"Cat.Start.navigate");
 if(FAILED(v.web->Navigate(&v==&desk?L"https://cat.internal/desktop.html":L"https://cat.internal/studio.html")))scheduleRepair(v,true);
}
HRESULT attach(View& v,ICoreWebView2Controller* c){
 v.controller=c;c->AddRef();v.loading=false;v.recovery.recreate=false;
 CHECK(c->get_CoreWebView2(&v.web));
 if(&v==&desk){
  desktopSurface={};
  CHECK(v.web->get_BrowserProcessId(&desktopSurface.browser));
 }
 ICoreWebView2_3* folders=nullptr;
 CHECK(v.web->QueryInterface(IID_PPV_ARGS(&folders)));
 CHECK(folders->SetVirtualHostNameToFolderMapping(L"cat.internal",path,COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY));
 folders->Release();
 ICoreWebView2Settings* settings=nullptr;
 CHECK(v.web->get_Settings(&settings));
 settings->put_AreDefaultContextMenusEnabled(FALSE);
 settings->put_AreDevToolsEnabled(FALSE);
 settings->put_AreHostObjectsAllowed(FALSE);
 settings->put_IsZoomControlEnabled(FALSE);
 settings->put_IsStatusBarEnabled(FALSE);
 settings->Release();
 EventRegistrationToken token{};
 CHECK(v.web->add_ProcessFailed(&processFailed,&token));
 CHECK(v.web->add_PermissionRequested(&permissions,&token));
 CHECK(v.web->add_WebMessageReceived(&receiver,&token));
 CHECK(v.web->add_NavigationStarting(&navigation,&token));
 CHECK(v.web->add_NavigationCompleted(&navigated,&token));
 CHECK(v.web->add_NewWindowRequested(&blockPopup,&token));
 v.bounds();
 c->put_IsVisible(&v==&ui&&!IsIconic(v.h));
 loadView(v);
 return S_OK;
}
Handler<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*> studioReady(
 [](HRESULT hr,ICoreWebView2Controller* c)->HRESULT{
  if(!opened){ui.loading=false;if(c)c->Close();return S_OK;}
  if(FAILED(hr)&&ui.recovery.attempts){ui.loading=false;scheduleRepair(ui,true);return S_OK;}
  CHECK(hr);
  return attach(ui,c);
 });
void show(PCWSTR name){
 if(name)StringCchCopyW(page,32,name);
 // Tray clicks and a second launch may arrive before WebView2 exists.
 // Keep the requested page until a controller can actually be attached.
 if(!desk.ready||locked){openPending=true;return;}
 openPending=false;
 opened=true;
 ShowWindow(ui.h,IsIconic(ui.h)?SW_RESTORE:SW_SHOW);
 SetForegroundWindow(ui.h);
 if(ui.ready&&!pendingTab)tab();
 if(!ui.controller&&!ui.loading&&!ui.recovery.pending&&env){
  ui.loading=true;
  HRESULT h=env->CreateCoreWebView2Controller(ui.h,&studioReady);
  if(FAILED(h))fail(L"无法打开 Cat 面板",h);
 }
}
Handler<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler,HRESULT,ICoreWebView2CompositionController*> desktopReady(
 [](HRESULT hr,ICoreWebView2CompositionController* cc)->HRESULT{
  launch.mark(L"Cat.Start.controller");
  if(FAILED(hr)&&desk.recovery.attempts){desk.loading=false;scheduleRepair(desk,true);return S_OK;}
  CHECK(hr);
  ICoreWebView2Controller* c=nullptr;
  CHECK(cc->QueryInterface(IID_PPV_ARGS(&c)));
  ICoreWebView2Controller2* colors=nullptr;
  CHECK(cc->QueryInterface(IID_PPV_ARGS(&colors)));
  CHECK(colors->put_DefaultBackgroundColor({0,0,0,0}));
  colors->Release();
  CHECK(cc->put_RootVisualTarget(root));CHECK(comp->Commit());
  auto result=attach(desk,c);c->Release();return result;
 });
// A late WebView callback after the new instance succeeded is not a
// renderer crash. The COM callback owns the unused handle until it returns.
BootPhase bootEnv,bootView;
WCHAR freshFallback[MAX_PATH]{};
ICoreWebView2Environment* spare=nullptr;
void dropSpare(){
 auto unused=spare;spare=nullptr;
 if(unused)unused->Release();
}
decltype(&CreateCoreWebView2EnvironmentWithOptions) createEnvironment{};
// Use the same high-resolution clock for all boot deadlines. A coarse
// tick in the loader measurement is amplified by the rescue ramp.
uint64_t bootNow(){
 LARGE_INTEGER now,frequency;
 QueryPerformanceFrequency(&frequency);
 QueryPerformanceCounter(&now);
 return counterMillis(now.QuadPart,frequency.QuadPart);
}
void bootFailed(BootPhase& phase){
 phase.complete(false,bootNow());
 if(!phase.outstanding)SetTimer(desk.h,BootDeadline,350,nullptr);
}
using FirstReply=Handler<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler,HRESULT,ICoreWebView2CompositionController*>;
HRESULT acceptFirst(HRESULT hr,ICoreWebView2CompositionController* cc,bool alternate){
 if(bootView.done)return S_OK;
 if(FAILED(hr)||!cc){bootFailed(bootView);if(alternate)dropSpare();return S_OK;}
 if(alternate){
  WCHAR marker[MAX_PATH]{};
  if(!spare||FAILED(StringCchPrintfW(marker,MAX_PATH,L"%s\\Cat.active",freshFallback))){
   bootFailed(bootView);dropSpare();return S_OK;
  }
  HANDLE file=CreateFileW(marker,GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
  if(file==INVALID_HANDLE_VALUE){bootFailed(bootView);dropSpare();return S_OK;}
  CloseHandle(file);
  auto old=env;env=spare;spare=old;
  launch.mark(L"Cat.Start.rescue");
 }
 if(!bootView.complete(true,bootNow()))return S_OK;
 KillTimer(desk.h,BootDeadline);
 dropSpare();
 return desktopReady.Invoke(hr,cc);
}
FirstReply firstController([](HRESULT hr,ICoreWebView2CompositionController* cc){return acceptFirst(hr,cc,false);});
FirstReply spareController([](HRESULT hr,ICoreWebView2CompositionController* cc){return acceptFirst(hr,cc,true);});
HRESULT createFirst(ICoreWebView2Environment* e,FirstReply* reply){
 ICoreWebView2Environment3* e3=nullptr;
 HRESULT hr=e->QueryInterface(IID_PPV_ARGS(&e3));
 if(SUCCEEDED(hr)){
  hr=e3->CreateCoreWebView2CompositionController(desk.h,reply);
  e3->Release();
 }
 return hr;
}
Handler<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,HRESULT,ICoreWebView2Environment*> spareReady(
 [](HRESULT hr,ICoreWebView2Environment* e)->HRESULT{
  if(bootView.done)return S_OK;
  if(FAILED(hr)||!e){bootFailed(bootView);return S_OK;}
  spare=e;spare->AddRef();
  if(FAILED(createFirst(e,&spareController))&&!bootView.done){bootFailed(bootView);dropSpare();}
  return S_OK;
 });
void requestFirstController(){
 // On an empty local profile a retry queued on the same browser can
 // sit behind the blocked first request. Give the original a head start,
 // then allow one independent browser. Only the winner loads our app.
 const bool independent=*freshFallback!=0;
 // Include loader time in the first attempt. Keep the original
 // controller eligible to win even if the alternate starts early.
 const auto now=bootNow();
 const unsigned wait=bootEnv.controllerWait(now,independent,bootView.requested!=0);
 if(independent&&!bootView.requested&&now-bootEnv.first>250)launch.mark(L"Cat.Start.accelerated");
 if(!bootView.start(now,wait))return;
 SetTimer(desk.h,BootDeadline,wait,nullptr);
#ifdef CAT_TEST_MISSING_CALLBACK
 // Only in the separate CI fixture. Leave the first request outstanding
 // forever so only the real timer and retry path can make it to first paint.
 if(bootView.requested==1&&!GetEnvironmentVariableW(L"CAT_TEST_RESTART",nullptr,0))return;
#endif
 HRESULT hr=independent&&bootView.requested==2?
  createEnvironment(nullptr,freshFallback,nullptr,&spareReady):createFirst(env,&firstController);
 if(FAILED(hr)&&!bootView.done)bootFailed(bootView);
}
Handler<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,HRESULT,ICoreWebView2Environment*> environmentReady(
 [](HRESULT hr,ICoreWebView2Environment* e)->HRESULT{
  if(bootEnv.done)return S_OK;
  if(FAILED(hr)||!e){bootFailed(bootEnv);return S_OK;}
  if(!bootEnv.complete(true,bootNow()))return S_OK;
  launch.mark(L"Cat.Start.environment");
  env=e;env->AddRef();
  CHECK(DCompositionCreateDevice(nullptr,IID_PPV_ARGS(&comp)));
  CHECK(comp->CreateTargetForHwnd(desk.h,TRUE,&target));
  CHECK(comp->CreateVisual(&root));CHECK(target->SetRoot(root));
  requestFirstController();
  return S_OK;
 });
HRESULT requestEnvironment(){
 if(!bootEnv.start(bootNow()))return E_FAIL;
 SetTimer(desk.h,BootDeadline,9000,nullptr);
 return createEnvironment(nullptr,data,nullptr,&environmentReady);
}
void checkBoot(){
 KillTimer(desk.h,BootDeadline);
 BootPhase& phase=bootEnv.done?bootView:bootEnv;
 if(phase.done)return;
 const auto now=bootNow();
 if(locked||now<phase.due){
  SetTimer(desk.h,BootDeadline,locked?1000:UINT(phase.due-now),nullptr);
  return;
 }
 if(!testing&&phase.requested==1){
  launch.mark(L"Cat.Start.retry");
  if(bootEnv.done)requestFirstController();
  else if(FAILED(requestEnvironment()))bootFailed(bootEnv);
  return;
 }
 phase.done=true;
 finishFirstPose();
 fail(L"WebView2 启动失败，请重新打开 Cat 或修复 WebView2 运行时",HRESULT_FROM_WIN32(ERROR_TIMEOUT));
}
void repair(View& v,bool manual=false){
 KillTimer(v.h,RetryView);
 if(!v.recovery.pending)return;
 if(locked){
  if(!SetTimer(v.h,RetryView,1500,nullptr))fail(L"无法安排页面恢复",E_FAIL);
  return;
 }
 if(!v.recovery.begin(GetTickCount64(),manual))return;
 if(!v.recovery.recreate&&v.web){loadView(v);return;}
 v.close();
 HRESULT hr=E_FAIL;
 v.loading=true;
 if(&v==&desk){
  ICoreWebView2Environment3* e3=nullptr;
  if(SUCCEEDED(env->QueryInterface(IID_PPV_ARGS(&e3)))){
   hr=e3->CreateCoreWebView2CompositionController(desk.h,&desktopReady);e3->Release();
  }
 }else if(opened)hr=env->CreateCoreWebView2Controller(ui.h,&studioReady);
 if(FAILED(hr)){v.loading=false;scheduleRepair(v,true);}
}
void menu(){
 if(locked||menuOpen||dialogOpen)return;
 menuOpen=true;
 HMENU m=CreatePopupMenu(),pets=CreatePopupMenu();
 AppendMenuW(m,0,1,L"打开主页");
 AppendMenuW(m,0,3,L"动作原理");
 appendPets(pets,coat);AppendMenuW(m,MF_POPUP,(UINT_PTR)pets,L"选择宠物");
 AppendMenuW(m,MF_SEPARATOR,0,nullptr);
 AppendMenuW(m,0,4,paused?L"继续桌面互动":L"暂停桌面互动");
 AppendMenuW(m,0,5,toy?L"收起毛线球":L"放出毛线球");
 AppendMenuW(m,0,6,L"叫一声");
 AppendMenuW(m,0,7,enabled?L"静音":L"打开音效");
 AppendMenuW(m,MF_SEPARATOR,0,nullptr);
 AppendMenuW(m,0,8,L"设置");
 AppendMenuW(m,0,9,L"检查更新…");
 if(desk.recovery.pending||ui.recovery.pending)AppendMenuW(m,0,11,L"重新加载出错的页面");
 AppendMenuW(m,0,10,L"退出 Cat");
 POINT p{};GetCursorPos(&p);SetForegroundWindow(ui.h);
 int id=TrackPopupMenu(m,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,ui.h,nullptr);
 menuOpen=false;
 DestroyMenu(m);PostMessageW(ui.h,WM_NULL,0,0);
 // INFO also sends a negative acknowledgement if the session locked
 // during the tray menu. Keep the pending version eligible for retry.
 if(pendingInfo&&id!=10)PostMessageW(desk.h,INFO,pendingInfo,0);
 pendingInfo=0;
 switch(id){
  case 1:show(L"play");break;
  case 3:show(L"joints");break;
  case 4:desk.send(L"{\"command\":\"pause\"}");break;
  case 5:desk.send(L"{\"command\":\"toy\"}");break;
  case 6:desk.send(L"{\"voice\":1,\"preview\":true}");break;
  case 7:desk.send(L"{\"command\":\"sound\"}");break;
  case 8:show(L"settings");break;
  case 9:desk.send(L"{\"command\":\"updates\"}");break;
  case 10:PostQuitMessage(0);break;
  case 11:repair(desk,true);repair(ui,true);break;
  default:if(id>=100&&id<100+(int)ARRAYSIZE(coats)){
   wchar_t v[128];StringCchPrintfW(v,128,L"{\"settings\":{\"coat\":\"%s\"}}",coats[id-100]);desk.send(v);
  }
 }
}
void updateIcon(bool add){
 if(testing)return;
 tray.uFlags=NIF_ICON|NIF_MESSAGE|NIF_TIP;
 // Explorer can be starting up or rebuilding its taskbar. Retry even while
 // the pet is paused and no FPS messages are being sent.
 trayPresent=Shell_NotifyIconW(add?NIM_ADD:NIM_MODIFY,&tray)!=FALSE;
 if(add&&!trayPresent)trayPresent=Shell_NotifyIconW(NIM_MODIFY,&tray)!=FALSE;
 if(trayPresent){
  KillTimer(desk.h,TrayRetry);
  if(add)desk.send(L"{\"trayReady\":true}");
 }
 else SetTimer(desk.h,TrayRetry,5000,nullptr);
}
LRESULT CALLBACK proc(HWND h,UINT msg,WPARAM w,LPARAM l){
 const bool main=h==desk.h;
 if(main&&msg==taskbar&&taskbar){updateIcon(true);return 0;}
 switch(msg){
 case WM_NCHITTEST:if(main)return HTTRANSPARENT;break;
 case WM_MOUSEACTIVATE:if(main)return MA_NOACTIVATE;break;
 case WM_WINDOWPOSCHANGED:
  if(main){
   const auto flags=reinterpret_cast<const WINDOWPOS*>(l)->flags;
   if((flags&(SWP_NOMOVE|SWP_NOSIZE))!=(SWP_NOMOVE|SWP_NOSIZE))
    desktopOrder.hostValid=false;
  }
  break; // DefWindowProc still delivers WM_MOVE and WM_SIZE
 case WM_SIZE:
  if(main){
   desktopOrder.hostValid=false;
   desktopOrder.refreshVisual(true);
   desk.bounds();
  }
  else if(ui.controller){ui.visible(w!=SIZE_MINIMIZED);ui.bounds();}
  if(h==ui.h)panelVisibility();
  if(w!=SIZE_MINIMIZED)refreshDisplay(main?desk:ui);
  break;
 case WM_ACTIVATE:
  if(h==ui.h&&LOWORD(w)==WA_INACTIVE)deactivateStudio();
  if(h==ui.h&&LOWORD(w)!=WA_INACTIVE)refreshDisplay(ui,true);
  break;
 case WM_GETMINMAXINFO:
  if(h==ui.h){auto p=(MINMAXINFO*)l;UINT dpi=GetDpiForWindow(h);p->ptMinTrackSize={MulDiv(860,dpi,96),MulDiv(670,dpi,96)};}
  break;
 case WM_DPICHANGED:
  if(main)desktopOrder.hostValid=false;
  if(!main){
   auto r=(RECT*)l;SetWindowPos(h,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);
  }else displayDirty=true;
  refreshDisplay(main?desk:ui,true);
  return 0;
 case WM_DISPLAYCHANGE:
  if(main){desktopOrder.hostValid=false;displayDirty=true;}
  refreshDisplay(main?desk:ui,true);break;
 case WM_MOVE:
  if(main)desktopOrder.hostValid=false;
  if(!main&&ui.controller)ui.controller->NotifyParentWindowPositionChanged();
  refreshDisplay(main?desk:ui);break;
 case orderChanged:
  if(main && desktopOrder.queued){
   desktopOrder.queued=false;
   desktopOrder.check(true,true);
  }
  return 0;
 case pulseMessage:
  InterlockedIncrement(&pumpSequence);
  if(main&&active)desktopSurface.check();
  if(main&&active&&!passive()){ShowWindow(h,SW_HIDE);PostQuitMessage(1);}
  return 0;
 case VOL_CHANGED:
  if(!pendingVolume)pendingVolume=SetTimer(h,6,26,nullptr)!=0;
  return 0;
 case WM_INPUT:
  if(main&&!testing){
   if(active)raw(l);
   else if(firstPet.window&&!locked)firstPet.follow();
  }
  break;
 case WM_WTSSESSION_CHANGE:
  if(main&&(w==WTS_SESSION_LOCK||w==WTS_SESSION_UNLOCK)){
   sessionLocked=w==WTS_SESSION_LOCK;sessionChanged();
   if(!sessionLocked){refreshDisplay(desk,true);refreshDisplay(ui,true);}
  }
  return 0;
 case WM_POWERBROADCAST:
  if(main&&(w==PBT_APMSUSPEND||w==PBT_APMRESUMEAUTOMATIC||w==PBT_APMRESUMESUSPEND)){
   suspended=w==PBT_APMSUSPEND;sessionChanged();
   if(!suspended){refreshDisplay(desk,true);refreshDisplay(ui,true);}
  }
  return TRUE;
 case WM_TIMER:
  if(w==RetryView){repair(main?desk:ui);return 0;}
  if(w==ReadyTimeout){
   KillTimer(h,ReadyTimeout);
   View& v=main?desk:ui;
   if(!v.ready&&v.web&&!v.recovery.pending)scheduleRepair(v,false);
   return 0;
  }
  if(w==ProbeTimeout){
   View& v=main?desk:ui;
   if(v.probing)scheduleRepair(v,true);
   return 0;
  }
  if(!main)break;
  if(w==BootDeadline){checkBoot();return 0;}
  if(w==FirstPose){
   KillTimer(h,FirstPose);
   if(firstPet.waiting&&!locked&&!desk.ready&&!desk.recovery.pending){
    firstPet.follow();
    if(firstPet.window){
     launch.mark(L"Cat.Start.pose");
     SetTimer(h,PoseDeadline,20000,nullptr);
    }
   }
   return 0;
  }
  if(w==PoseDeadline){finishFirstPose();return 0;}
  if(w==TrayRetry&&!trayPresent)updateIcon(true);
  if(w==1&&!testing){
   if(firstPet.window&&!locked)firstPet.follow();
   if(leftButton.down){
    const int button=GetSystemMetrics(SM_SWAPBUTTON)?VK_RBUTTON:VK_LBUTTON;
    if(leftButton.missingUp(GetAsyncKeyState(button)<0,GetTickCount64())){
     leftButton={};
     desk.send(L"{\"cancel\":true}");
    }
   }
   sample();
   // Peers can promote themselves *after* activation. Check the adjacent
   // window here, with a cached slow scan for hidden shell windows.
   desktopOrder.check();
  }
  if(w==2){
   sampleBusy();
   for(auto& channel:channels)channel.maintain();
   if(!pendingVolume)volume();
  }
  if(w==6){KillTimer(h,6);pendingVolume=false;volume(true);}
  if(w==4&&testing){
   KillTimer(h,4);recordMemory(L"Panel open");
   PostMessageW(ui.h,WM_CLOSE,0,0);SetTimer(h,5,4000,nullptr);
  }
  if(w==5&&testing){
   KillTimer(h,5);recordMemory(L"Desktop only");
   const bool ok=mouseOK&&!ui.controller&&active;
   report(ok?L"PASS":L"FAIL raw input or panel close");PostQuitMessage(ok?0:1);
  }
  if(w==3){report(L"FAIL timeout");PostQuitMessage(1);}
  return 0;
 case OPEN:show(w?nullptr:L"play");return 0;
 case SHOW_SAVE_ERROR:
  if(!locked&&!testing&&trayPresent&&(!opened||IsIconic(ui.h))){
   NOTIFYICONDATAW notice=tray;
   notice.uFlags=NIF_INFO;notice.dwInfoFlags=NIIF_WARNING;
   StringCchCopyW(notice.szInfoTitle,ARRAYSIZE(notice.szInfoTitle),L"Cat 设置");
   StringCchCopyW(notice.szInfo,ARRAYSIZE(notice.szInfo),L"无法读写设置，请打开 Cat 查看并重试。");
   if(Shell_NotifyIconW(NIM_MODIFY,&notice))saveNotice=true;
  }
  return 0;
 case INFO:{
  const auto presented=[](bool ok){
   desk.send(ok?L"{\"updatePresented\":true}":L"{\"updatePresented\":false}");
  };
  if(locked||dialogOpen){
   if(w=='a'||w=='n')presented(false);
   return 0;
  }
  if(w=='a'){
   // A background check must never open a modal dialog over another app.
   if(trayPresent){
    NOTIFYICONDATAW notice=tray;
    notice.uFlags=NIF_INFO;notice.dwInfoFlags=NIIF_INFO;
    StringCchCopyW(notice.szInfoTitle,ARRAYSIZE(notice.szInfoTitle),L"Cat 有可用更新");
    StringCchCopyW(notice.szInfo,ARRAYSIZE(notice.szInfo),L"点击查看 Windows 版下载和更新说明。");
    if(Shell_NotifyIconW(NIM_MODIFY,&notice)){
     saveNotice=false;
     presented(true);
     return 0;
    }
   }
   presented(false);
   return 0;
  }
  if(menuOpen){pendingInfo=w;return 0;}
  dialogOpen=true;
  auto text=w=='n'?L"发现新版 Cat，是否打开发布页？":w=='c'?L"目前没有更新的 Windows 版。是否查看发布页？":L"暂时无法检查更新。是否打开发布页？";
  const int answer=MessageBoxW(ui.h,text,L"Cat",MB_YESNO);
  if(w=='n')presented(answer!=0);
  if(answer==IDYES)
    ShellExecuteW(nullptr,L"open",L"https://github.com/mucijinchen/Cat/releases",nullptr,nullptr,SW_SHOW);
  dialogOpen=false;
  return 0;}
 case TRAY:
  if(!locked&&l==NIN_BALLOONUSERCLICK&&saveNotice){show(L"settings");return 0;}
  if(!locked&&l==NIN_BALLOONUSERCLICK)
   ShellExecuteW(nullptr,L"open",L"https://github.com/mucijinchen/Cat/releases",nullptr,nullptr,SW_SHOW);
  if(l==WM_LBUTTONUP)show(L"play");
  if(l==WM_RBUTTONUP)menu();
  return 0;
 case WM_CLOSE:
  if(main){EndMenu();ShowWindow(h,SW_HIDE);PostQuitMessage(0);}
  else{
   opened=false;pendingTab=false;
   deactivateStudio();ShowWindow(h,SW_HIDE);
   ui.close();ui.recovery={};
   desk.send(L"{\"markPreview\":0}");
  }
  return 0;
 }
 return DefWindowProcW(h,msg,w,l);
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,LPWSTR cmd,int){
 launch.begin();
 // Some ShellExecute launchers append spaces after the last argument.
 // Keep --tray and --quit headless in those sessions too.
 int length=lstrlenW(cmd);
 while(length&&(cmd[length-1]==L' '||cmd[length-1]==L'\t'))cmd[--length]=0;
 if(!lstrcmpW(cmd,L"--quit"))return stopCat();
 DisableProcessWindowsGhosting();
 testing=!lstrcmpW(cmd,L"--self-check");openPending=lstrcmpW(cmd,L"--tray")!=0;
 if(testing&&!inputChecks())return 2;
 if(testing){FILE* f=_wfopen(L"selfcheck.txt",L"w");if(f)fclose(f);report(L"Cat Win32 + WebView2");}
 SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
 if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)))return 1;
 if(GetModuleFileNameW(nullptr,exe,MAX_PATH)>=MAX_PATH-24){fail(L"请将 Cat 解压至较短的目录",E_INVALIDARG);return 1;}
 const wchar_t* cls=testing?L"Cat.Win32.Check":desktopClass;
 HANDLE mutex=CreateMutexW(nullptr,FALSE,cls);
 if(!mutex)return 1;
 if(GetLastError()==ERROR_ALREADY_EXISTS){
  if(testing)return 1;
  if(!openPending)return 0;
  HWND other=waitForDesktop(false);
  WCHAR current[MAX_PATH]{};
  HANDLE process=runningCat(other,current);
  if(process)CloseHandle(process);
  if(!*current||lstrcmpiW(current,exe)){
   MessageBoxW(nullptr,L"已有其他位置的 Cat 正在运行或启动。请先用 Exit Cat.cmd 退出，再打开此版本。",L"Cat",MB_ICONINFORMATION);
   return 1;
  }
  return PostMessageW(other,OPEN,0,0)?0:1;
 }
 StringCchCopyW(path,MAX_PATH,exe);PathRemoveFileSpecW(path);
 for(const auto& file:requiredFiles){
  WCHAR full[MAX_PATH];
  WIN32_FILE_ATTRIBUTE_DATA info{};
  PCWSTR problem;
  PCWSTR advice=L"请重新运行安装程序修复，或将整个便携包解压到新文件夹。";
  if(!PathCombineW(full,path,file.name)){
   problem=L"无法定位运行文件";
   advice=L"请将 Cat 解压到较短的目录。";
  }else if(!GetFileAttributesExW(full,GetFileExInfoStandard,&info)){
   const DWORD code=GetLastError();
   if(code==ERROR_FILE_NOT_FOUND||code==ERROR_PATH_NOT_FOUND)problem=L"缺少运行文件";
   else{
    problem=L"无法读取文件信息";
    advice=L"请检查文件是否可访问，以及当前账户是否有读取权限。";
   }
  }else if(info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)problem=L"运行文件被同名文件夹替代";
  else if(info.nFileSizeHigh||info.nFileSizeLow!=file.size)problem=L"运行文件大小不符";
  else continue;
  if(testing){report(L"FAIL incomplete package");report(file.name);}
  else{
   WCHAR error[512];
   StringCchPrintfW(error,ARRAYSIZE(error),L"%s：%s\n%s",problem,file.name,advice);
   MessageBoxW(nullptr,error,L"Cat",MB_ICONERROR);
  }
  return 3;
 }
 wchar_t loader[MAX_PATH];PathCombineW(loader,path,L"WebView2Loader.dll");PathAppendW(path,L"web");
 if(testing){
  wchar_t tmp[MAX_PATH];GetTempPathW(MAX_PATH,tmp);StringCchPrintfW(data,MAX_PATH,L"%sCatTest-%lu",tmp,GetCurrentProcessId());
 }else{
  SHGetFolderPathW(nullptr,CSIDL_LOCAL_APPDATA,nullptr,0,data);PathAppendW(data,L"Cat");
 }
 CreateDirectoryW(data,nullptr);PathAppendW(data,L"WebView2");
#ifdef CAT_TEST_MISSING_CALLBACK
 WCHAR testData[MAX_PATH]{};
 auto n=GetEnvironmentVariableW(L"CAT_BOOT_TEST_FOLDER",testData,MAX_PATH);
 if(n&&n<MAX_PATH)StringCchCopyW(data,MAX_PATH,testData);
#endif
 SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",L"--autoplay-policy=no-user-gesture-required");
 auto module=LoadLibraryExW(loader,nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
 createEnvironment=module?(decltype(&CreateCoreWebView2EnvironmentWithOptions))GetProcAddress(module,"CreateCoreWebView2EnvironmentWithOptions"):nullptr;
 if(!createEnvironment){fail(L"请完整解压 Cat，缺少 WebView2Loader.dll",E_FAIL);return 1;}
 WNDCLASSW wc{};wc.lpfnWndProc=proc;wc.hInstance=instance;wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);wc.lpszClassName=cls;
 wc.hIcon=LoadIconW(instance,MAKEINTRESOURCEW(1));
 RegisterClassW(&wc);
 desk.h=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_TOPMOST|WS_EX_TRANSPARENT|WS_EX_LAYERED,
  cls,desktopTitle,WS_POPUP|WS_DISABLED,0,0,GetSystemMetrics(SM_CXSCREEN),GetSystemMetrics(SM_CYSCREEN),nullptr,nullptr,instance,nullptr);
 MARGINS glass{-1,-1,-1,-1};DwmExtendFrameIntoClientArea(desk.h,&glass);
 if(!publishOverlay())return 1;
 int dpi=GetDpiForSystem();
 RECT area{};SystemParametersInfoW(SPI_GETWORKAREA,0,&area,0);
 auto min=[](int a,int b){return a<b?a:b;};
 int width=min(MulDiv(1030,dpi,96),area.right-area.left),height=min(MulDiv(792,dpi,96),area.bottom-area.top);
 ui.h=CreateWindowExW(0,cls,L"Cat",WS_OVERLAPPEDWINDOW,(area.left+area.right-width)/2,(area.top+area.bottom-height)/2,width,height,nullptr,nullptr,instance,nullptr);
 if(!desk.h||!ui.h){fail(L"无法创建 Cat 窗口",E_FAIL);return 1;}
 tray.cbSize=sizeof(tray);tray.hWnd=desk.h;tray.uID=1;tray.uCallbackMessage=TRAY;tray.hIcon=wc.hIcon;
 StringCchCopyW(tray.szTip,128,L"Cat");taskbar=RegisterWindowMessageW(L"TaskbarCreated");
 launch.mark(L"Cat.Start.host");
 if(!testing){
  if(!startGuard(desk.h))return 1;
  updateIcon(true);
 }
 launch.mark(L"Cat.Start.tray");
 RAWINPUTDEVICE mouse{1,2,RIDEV_INPUTSINK,desk.h};
 mouseOK=RegisterRawInputDevices(&mouse,1,sizeof(mouse));
 WTSRegisterSessionNotification(desk.h,NOTIFY_FOR_THIS_SESSION);
 if(!testing){
  CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&devices));
  listener.window=desk.h;

  bool reused=false;
  if(FirstPet::fresh(data,freshFallback,reused)){
   firstPet.waiting=true;
   // Show the live, click-through pet before the first runtime call.
   // The loader itself can block the calling thread on a cold machine.
   firstPet.follow();
   if(firstPet.window){
    launch.mark(L"Cat.Start.pose");
    SetTimer(desk.h,PoseDeadline,20000,nullptr);
   }else SetTimer(desk.h,FirstPose,450,nullptr);
  }
  if(reused)launch.mark(L"Cat.Start.reused");
  desktopOrder.start();
  volume();SetTimer(desk.h,1,10,nullptr);SetTimer(desk.h,2,50,nullptr);
 }else SetTimer(desk.h,3,60000,nullptr);
 launch.mark(L"Cat.Start.request");
 HRESULT hr=requestEnvironment();
 launch.mark(L"Cat.Start.queued");
 if(FAILED(hr)&&!bootEnv.done&&!testing&&hr!=HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)){
  // A synchronous request failure will never deliver a completion.
  // Use the same single retry as an asynchronous failure.
  bootFailed(bootEnv);
 }else if(FAILED(hr)&&!bootEnv.done){
  // The repair prompt runs a nested message loop. No late startup pet
  // or second initialization attempt should run behind it.
  bootEnv.done=bootView.done=true;
  KillTimer(desk.h,BootDeadline);
  finishFirstPose();
  if(testing)report(L"FAIL WebView2 Runtime");
  else if(MessageBoxW(nullptr,L"无法启动 WebView2。是否打开微软官方下载页安装或修复运行时？",L"Cat",MB_YESNO)==IDYES)
    ShellExecuteW(nullptr,L"open",L"https://developer.microsoft.com/microsoft-edge/webview2/",nullptr,nullptr,SW_SHOW);
  return 1;
 }
 MSG msg{};
 while(GetMessageW(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
 bootEnv.done=bootView.done=true;
 dropSpare();
 finishFirstPose();
 desktopOrder.stop();
 arrow.stop();
 if(stopSignal)SetEvent(stopSignal);
 ShowWindow(desk.h,SW_HIDE);
 for(auto& channel:channels)channel.stop();
 RAWINPUTDEVICE remove{1,2,RIDEV_REMOVE,nullptr};RegisterRawInputDevices(&remove,1,sizeof(remove));
 WTSUnRegisterSessionNotification(desk.h);
 if(!testing)Shell_NotifyIconW(NIM_DELETE,&tray);
 ui.close();desk.close();
 if(root)root->Release();if(target)target->Release();if(comp)comp->Release();
 if(env)env->Release();unbind();if(devices)devices->Release();
 launch.clear();
 DestroyWindow(ui.h);DestroyWindow(desk.h);CoUninitialize();CloseHandle(mutex);
 return (int)msg.wParam;
}
