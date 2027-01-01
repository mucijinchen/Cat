// Disposable GitHub Windows runners only. Measure the actual released process
// on a plain test board. Keep just aggregate motion statistics, no screenshots.
#define NOMINMAX
#include <windows.h>
#include <mmsystem.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#ifdef _MSC_VER
#pragma comment(lib,"d3d11.lib")
#pragma comment(lib,"dwmapi.lib")
#endif
#include <cstdio>
#include <vector>
#include <cmath>
#include <algorithm>
#include <cstdint>
#include <atomic>

static double ms(){
 static double factor=[](){LARGE_INTEGER f;QueryPerformanceFrequency(&f);return 1000./f.QuadPart;}();
 LARGE_INTEGER t;QueryPerformanceCounter(&t);return factor*t.QuadPart;
}
static void pump(double duration){
 double end=ms()+duration;
 do{
  MSG m;
  while(PeekMessageW(&m,nullptr,0,0,PM_REMOVE)){TranslateMessage(&m);DispatchMessageW(&m);}
  Sleep(1);
 }while(ms()<end);
}
static bool down=false,seenDown=false,seenUp=false;
static LRESULT CALLBACK wnd(HWND h,UINT msg,WPARAM w,LPARAM l){
 if(msg==WM_LBUTTONDOWN){SetCapture(h);down=seenDown=true;return 0;}
 if(msg==WM_LBUTTONUP){ReleaseCapture();down=false;seenUp=true;return 0;}
 return DefWindowProcW(h,msg,w,l);
}
static constexpr int W=800,H=234;
static HWND board,overlay;
static POINT origin;
static std::atomic<bool> active,ok;
struct Row{double time,x,y;int count;uint64_t hash;double started;bool missedFront;};
static bool inFront(HWND,HWND);
static std::vector<Row> frames;
static bool ours(int x,int y){
 const HWND hit=WindowFromPoint({origin.x+x,origin.y+y});
 if(hit==board&&IsWindowVisible(board)&&IsWindowVisible(overlay))return true;
 char cls[96]{};
 if(hit)GetClassNameA(hit,cls,sizeof cls);
 printf("FAIL board hit at %d,%d class=%s boardVisible=%d petVisible=%d focus=%d\n",
        x,y,cls,!!IsWindowVisible(board),!!IsWindowVisible(overlay),GetForegroundWindow()==board);
 return false;
}
static DWORD WINAPI observe(void*){
 HDC screen=GetDC(nullptr),mem=CreateCompatibleDC(screen);
 BITMAPINFO info{};
 auto &i=info.bmiHeader;i.biSize=sizeof(i);i.biWidth=W;i.biHeight=-H;
 i.biPlanes=1;i.biBitCount=32;i.biCompression=BI_RGB;
 uint32_t* data=nullptr;
 HBITMAP bmp=CreateDIBSection(screen,&info,DIB_RGB_COLORS,(void**)&data,nullptr,0);
 if(!bmp||!data){printf("FAIL observation bitmap %lu\n",GetLastError());ok=false;return 1;}
 auto prev=SelectObject(mem,bmp);
 while(active){
  double start=ms();
  if(!ours(0,0)||!ours(W-1,H-1)||!ours(W/2,H/2)){ok=false;break;}
  if(!BitBlt(mem,0,0,W,H,screen,origin.x,origin.y,SRCCOPY|CAPTUREBLT)){
   printf("FAIL board capture %lu\n",GetLastError());ok=false;break;
  }
  GdiFlush();
  double t=ms();long x=0,y=0;int count=0;uint64_t hash=0;
  for(int j=0;j<W*H;j++){
   uint32_t p=data[j];
   if((p&255)<75&&((p>>8)&255)<75&&((p>>16)&255)<75){
    x+=j%W;y+=j/W;count++;
    hash=hash*65599+j;
   }
  }
  frames.push_back({t,x/double(count?count:1),y/double(count?count:1),count,hash,start,count<100&&!inFront(overlay,board)});
  double delay=5-(ms()-start);
  Sleep(delay>1?DWORD(delay):1);
 }
 SelectObject(mem,prev);DeleteObject(bmp);DeleteDC(mem);ReleaseDC(nullptr,screen);
 return 0;
}
static bool pointer(int x,DWORD flags){
 if(!ours(x,H/2))return false;
 INPUT m{};m.type=INPUT_MOUSE;
 m.mi.dx=LONG((origin.x+x+.5)*65536./GetSystemMetrics(SM_CXSCREEN));
 m.mi.dy=LONG((origin.y+H/2+.5)*65536./GetSystemMetrics(SM_CYSCREEN));
 m.mi.dwFlags=MOUSEEVENTF_MOVE|MOUSEEVENTF_ABSOLUTE|flags;
 if(SendInput(1,&m,sizeof(m))==1)return true;
 printf("FAIL pointer injection %lu\n",GetLastError());return false;
}
static bool sweep(double duration,int dir,bool drag){
 int from=dir>0?125:W-125;
 if(!pointer(from,0))return false;
 pump(900);
 if(!ours(from,H/2))return false;
 seenDown=seenUp=false;
 if(drag&&!pointer(from,MOUSEEVENTF_LEFTDOWN))return false;
 pump(280);
 frames.clear();active=true;ok=true;
 HANDLE observer=CreateThread(nullptr,0,observe,nullptr,0,nullptr);
 if(!observer){if(drag)pointer(from,MOUSEEVENTF_LEFTUP);return false;}
 pump(120);
 double t=ms();int end=from,events=0;
 while(ok&&ms()-t<duration){
  int x=from+dir*int((W-250)*std::min(1.,(ms()-t)/duration));
  if(x!=end){
   if(!pointer(x,0)){ok=false;break;}
   events++;end=x;
  }
  pump(2);
 }
 double finish=ms();
 if(drag){
  INPUT up{};up.type=INPUT_MOUSE;up.mi.dwFlags=MOUSEEVENTF_LEFTUP;
  if(SendInput(1,&up,sizeof(up))!=1)ok=false;
 }
 pump(220);
 active=false;WaitForSingleObject(observer,INFINITE);CloseHandle(observer);
 if(!ok||(drag&&(!seenDown||!seenUp||down))){
  printf("FAIL sweep drag=%d samples=%zu events=%d ok=%d down=%d up=%d held=%d\n",
         drag,frames.size(),events,int(ok.load()),seenDown,seenUp,down);return false;
 }
 int blank=0,changes=0,jumps=0,reversals=0,minPixels=INT_MAX,maxPixels=0;
 double maxGap=0,peak=0,first=0,travel=0,maxSample=0,lastSample=0,backstep=0;
 std::vector<double> gaps,distances;
 Row prev{};
 for(auto &f:frames){
  if(lastSample)maxSample=std::max(maxSample,f.time-lastSample);
  lastSample=f.time;
  if(f.count<100)blank++;
  minPixels=std::min(minPixels,f.count);maxPixels=std::max(maxPixels,f.count);
  if(f.time<t+200||f.time>finish||f.count<100)continue;
  // Include repeated poses. An average FPS can hide a stalled follower.
  double target=from+dir*(W-250)*std::min(1.,(f.time-t)/duration);
  distances.push_back(std::abs(target-f.x));
  if(!prev.count){prev=f;first=f.x;continue;}
  if(f.hash==prev.hash)continue;
  double gap=f.time-prev.time,dx=(f.x-prev.x)*dir;
  if(dx>20+1.8*gap*(W-250)/duration)jumps++;
  backstep=std::max(backstep,-dx);
  if(dx < -3){
   printf("%s during %s at %.1fms: center %.1f -> %.1f, target %.1f, dt %.1fms, silhouette %d -> %d\n",
          dx < -8?"Reverse":"Backstep",drag?"drag":"move",f.time-t,prev.x,f.x,target,gap,prev.count,f.count);
   if(dx < -8)reversals++;
  }
  peak=std::max(peak,std::abs(dx));maxGap=std::max(maxGap,gap);
  travel=(f.x-first)*dir;changes++;gaps.push_back(gap);prev=f;
 }
 std::sort(distances.begin(),distances.end());
 if(!distances.empty())printf("Cursor path to body center p50=%.1fpx p95=%.1fpx max=%.1fpx\n",
    distances[distances.size()/2],distances[size_t(.95*distances.size())],distances.back());
 std::sort(gaps.begin(),gaps.end());
 double p95=gaps.empty()?0:gaps[size_t(.95*gaps.size())];
 printf("Observation %s dir=%d duration=%.0fms packets=%d samples=%zu pixels=%d..%d blank=%d travel=%.1fpx changes=%d rate=%.1f/s p95=%.1fms longest=%.1fms readGap=%.1fms peak=%.1fpx jumps=%d reversals=%d backstep=%.2fpx\n",drag?"drag":"move",dir,finish-t,events,frames.size(),minPixels,maxPixels,blank,travel,changes,changes*1000/(finish-t-200),p95,maxGap,maxSample,peak,jumps,reversals,backstep);
 fflush(stdout);
 return !blank&&travel>250&&changes>10&&!jumps&&!reversals;
}
// Three long strokes reverse twice, short of an intentional four-stroke
// shake. The previous follower waited at the midpoint for ~300 ms.
static bool wideTurns(int dir){
 const int left=80,right=W-left,from=dir>0?left:right,to=W-from;
 if(!pointer(from,0))return false;
 pump(1000);
 frames.clear();active=true;ok=true;
 HANDLE observer=CreateThread(nullptr,0,observe,nullptr,0,nullptr);
 if(!observer){active=false;return false;}
 pump(80);
 int events=0;
 for(int leg=0;leg<3&&ok;leg++){
  const int a=leg==1?to:from,b=W-a;
  const double start=ms();
  while(ok){
   const double u=std::min(1.,(ms()-start)/250.);
   if(!pointer(int(std::round(a+(b-a)*u)),0)){ok=false;break;}
   events++;
   if(u>=1)break;
   pump(3);
  }
 }
 const double stopped=ms();
 pump(260);
 active=false;WaitForSingleObject(observer,INFINITE);CloseHandle(observer);
 double gap=0,when=-1000,minX=W,maxX=0;
 int blank=0;
 for(auto &f:frames){
  if(f.count<100){blank++;continue;}
  minX=std::min(minX,f.x);maxX=std::max(maxX,f.x);
  const double age=f.time-stopped;
  if(std::abs(age-100)<std::abs(when-100)){
   when=age;gap=std::abs(f.x-to);
  }
 }
 printf("Observation wide turns dir=%d events=%d samples=%zu travel=%.1fpx blank=%d gap=%.1fpx after=%.1fms\n",
        dir,events,frames.size(),maxX-minX,blank,gap,when);
 return ok&&!blank&&maxX-minX>450&&std::abs(when-100)<50&&gap<105;
}
// A WS_EX_TOPMOST flag alone cannot prove visibility. Place the same white
// board above Cat, keep the pointer still, then verify pixels AND click delivery.
static bool inFront(HWND a,HWND b){
 HWND w=b;
 for(int n=0;n<128&&w;n++){
  w=GetWindow(w,GW_HWNDPREV);
  if(w==a)return true;
 }
 return false;
}
// Measure from SetWindowPos return, without imposing a 5 ms timer tick
// on a sub-ms event. Only yield briefly on the disposable test board.
static double waitForFront(double returned){
 while(!inFront(overlay,board)&&ms()-returned<1500){
  if(ms()-returned<2.)SwitchToThread();
  else pump(.5);
 }
 return ms();
}
// On a fresh hosted desktop a shell dialog may still have foreground
// activation. Establish focus before measuring. Never send a click to that
// dialog, move a foreign window or discard a sample after the test starts.
static bool focusBoard(bool reference=false){
 POINT p{origin.x+W/2,origin.y+H/2};
 DWORD cat=0;
 if(!GetWindowThreadProcessId(overlay,&cat))return false;
 // Host startup can leave an unrelated modal dialog above the center
 // of the desktop. Allow it to settle before the first measured input.
 const double deadline=ms()+12000;
 for(int attempt=0;ms()<deadline;attempt++){
  HWND hit=WindowFromPoint(p);
  DWORD pid=0;
  GetWindowThreadProcessId(hit,&pid);
  if(hit==overlay||(!reference&&pid==cat)){puts("FAIL Cat captured the board");return false;}
  if(hit==board&&GetForegroundWindow()==board)return true;
  if(!attempt){
   char cls[80]{};
   if(hit)GetClassNameA(hit,cls,sizeof cls);
   printf("Board preflight waiting for activation: class=%s pid=%lu\n",cls,pid);
  }
  if(attempt>0 && attempt%8==0 && hit!=board){
   // Reposition only our plain board, before the measured scenario.
   // No input is ever sent to a window covering the board.
   RECT area{};
   if(!SystemParametersInfoW(SPI_GETWORKAREA,0,&area,0))return false;
   int y=(attempt/8)%2?area.top+20:area.bottom-H-20;
   if(!SetWindowPos(board,HWND_TOP,origin.x-16,y-16,W+32,H+32,SWP_NOACTIVATE))return false;
   origin.y=y;
   p.y=y+H/2;
  }
  if(!SetWindowPos(board,HWND_TOP,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE))return false;
  SetForegroundWindow(board);
  pump(150);
  if(WindowFromPoint(p)!=board||GetForegroundWindow()==board)continue;
  if(!SetCursorPos(p.x,p.y))return false;
  pump(70);
  POINT actual{};
  if(!GetCursorPos(&actual)||actual.x!=p.x||actual.y!=p.y||GetCapture()||WindowFromPoint(p)!=board)continue;
  INPUT pair[2]{};
  pair[0].type=pair[1].type=INPUT_MOUSE;
  pair[0].mi.dwFlags=MOUSEEVENTF_LEFTDOWN;pair[1].mi.dwFlags=MOUSEEVENTF_LEFTUP;
  seenDown=seenUp=false;
  if(SendInput(2,pair,sizeof(INPUT))!=2)return false;
  pump(120);
  if(!seenDown||!seenUp||down)return false;
 }
 puts("FAIL isolated board never acquired foreground");
 return false;
}
static bool checkStack(const char* name,bool pinned,bool full){
 const UINT flags=SWP_NOACTIVATE|SWP_NOOWNERZORDER;
 if(!(GetWindowLongPtrW(overlay,GWL_EXSTYLE)&WS_EX_TOPMOST))return false;
 if(!SetWindowPos(board,HWND_NOTOPMOST,origin.x-16,origin.y-16,W+32,H+32,flags))return false;
 pump(100);
 if(!focusBoard()||!pointer(W/2,0))return false;
 pump(500);
 RECT before{},after{};
 if(!GetWindowRect(overlay,&before))return false;
 MONITORINFO m{sizeof(m)};
 if(!GetMonitorInfoW(MonitorFromWindow(board,MONITOR_DEFAULTTONEAREST),&m))return false;
 const RECT r=full?m.rcMonitor:RECT{origin.x-16,origin.y-16,origin.x+W+16,origin.y+H+16};
 const double request=ms();
 if(!SetWindowPos(board,pinned?HWND_TOPMOST:HWND_TOP,r.left,r.top,r.right-r.left,r.bottom-r.top,flags))return false;
 const double returned=ms();
 const bool overtook=inFront(board,overlay);
 const double recovered=waitForFront(returned);
 const double delay=recovered-returned;
 pump(200);
 frames.clear();active=true;ok=true;
 HANDLE observer=CreateThread(nullptr,0,observe,nullptr,0,nullptr);
 if(!observer){active=false;return false;}
 pump(320);
 active=false;WaitForSingleObject(observer,INFINITE);CloseHandle(observer);
 int blank=0;
 for(auto &f:frames)if(f.count<100)blank++;
 seenDown=seenUp=false;
 if(!pointer(W/2,MOUSEEVENTF_LEFTDOWN))return false;
 pump(55);
 INPUT up{};up.type=INPUT_MOUSE;up.mi.dwFlags=MOUSEEVENTF_LEFTUP;
 if(SendInput(1,&up,sizeof up)!=1)return false;
 pump(150);
 const bool clicks=seenDown&&seenUp&&!down&&GetForegroundWindow()==board&&ours(W/2,H/2);
 const bool front=inFront(overlay,board);
 const bool stable=GetWindowRect(overlay,&after)&&EqualRect(&before,&after);
 const bool kept=!!(GetWindowLongPtrW(board,GWL_EXSTYLE)&WS_EX_TOPMOST)==pinned;
 printf("Observation stack %s overtook=%d recovery=%.3fms samples=%zu blank=%d front=%d click=%d bounds=%d boardStyle=%d api=%.3fms total=%.3fms\n",
        name,overtook,delay,frames.size(),blank,front,clicks,stable,kept,returned-request,recovered-request);
 fflush(stdout);
 return ok&&frames.size()>=3&&!blank&&clicks&&front&&stable&&kept&&delay<1000./30;
}
// The GDI read can straddle a change in z-order. Where the runner
// exposes an output, independently check actual desktop updates using
// their presentation times, without reading back pixels outside the
// white board. No images or pixel buffers leave this test process.
struct Presented { double when;unsigned pixels, accumulated;double read;bool behind; };
struct OutputTrace {
 std::atomic<bool> ready{false};
 std::vector<Presented> samples;
 HRESULT status=E_FAIL;
 bool available=false;
} trace;
static HRESULT traceOutput(){
 using Microsoft::WRL::ComPtr;
 ComPtr<ID3D11Device> device;
 ComPtr<ID3D11DeviceContext> context;
 HRESULT hr=D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,nullptr,0,
     D3D11_SDK_VERSION,&device,nullptr,&context);
 if(FAILED(hr))return hr;
 ComPtr<IDXGIDevice> dx;
 ComPtr<IDXGIAdapter> adapter;
 ComPtr<IDXGIOutput> output;
 ComPtr<IDXGIOutput1> source;
 if(FAILED(hr=device.As(&dx))||FAILED(hr=dx->GetAdapter(&adapter))||
    FAILED(hr=adapter->EnumOutputs(0,&output))||FAILED(hr=output.As(&source)))return hr;
 DXGI_OUTPUT_DESC screen{};
 if(FAILED(hr=output->GetDesc(&screen)))return hr;
 const auto r=screen.DesktopCoordinates;
 if(screen.Rotation!=DXGI_MODE_ROTATION_IDENTITY||origin.x<r.left||origin.y<r.top||
    origin.x+W>r.right||origin.y+H>r.bottom)return DXGI_ERROR_UNSUPPORTED;
 const UINT x=UINT(origin.x-r.left),y=UINT(origin.y-r.top);
 const D3D11_BOX box{x,y,0,x+W,y+H,1};
 ComPtr<IDXGIOutputDuplication> stream;
 if(FAILED(hr=source->DuplicateOutput(device.Get(),&stream)))return hr;
 D3D11_TEXTURE2D_DESC desc{};
 desc.Width=W;desc.Height=H;desc.ArraySize=desc.MipLevels=desc.SampleDesc.Count=1;
 desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;desc.Usage=D3D11_USAGE_STAGING;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
 ComPtr<ID3D11Texture2D> boardPixels;
 if(FAILED(hr=device->CreateTexture2D(&desc,nullptr,&boardPixels)))return hr;
 LARGE_INTEGER freq;QueryPerformanceFrequency(&freq);
 trace.available=true;trace.ready=true;
 while(active){
  DXGI_OUTDUPL_FRAME_INFO info{};
  ComPtr<IDXGIResource> resource;
  hr=stream->AcquireNextFrame(50,&info,&resource);
  if(hr==DXGI_ERROR_WAIT_TIMEOUT)continue;
  if(FAILED(hr))return hr;
  if(info.LastPresentTime.QuadPart){
   if(!ours(0,0)||!ours(W-1,H-1)||!ours(W/2,H/2)){stream->ReleaseFrame();return E_ABORT;}
   ComPtr<ID3D11Texture2D> frame;
   if(FAILED(hr=resource.As(&frame))){stream->ReleaseFrame();return hr;}
   context->CopySubresourceRegion(boardPixels.Get(),0,0,0,0,frame.Get(),0,&box);
   D3D11_MAPPED_SUBRESOURCE map{};
   if(FAILED(hr=context->Map(boardPixels.Get(),0,D3D11_MAP_READ,0,&map))){stream->ReleaseFrame();return hr;}
   unsigned count=0;
   for(int row=0;row<H;++row){
    const auto data=static_cast<const BYTE*>(map.pData)+row*map.RowPitch;
    for(int j=0;j<4*W;j+=4)if(data[j]<75&&data[j+1]<75&&data[j+2]<75)++count;
   }
   context->Unmap(boardPixels.Get(),0);
   // Keep the output timestamp separate from the later query of live
   // window order. A hole can survive a successful Win32 rank repair.
   trace.samples.push_back({1000.*info.LastPresentTime.QuadPart/freq.QuadPart,count,info.AccumulatedFrames,
                            ms(),count<100&&!inFront(overlay,board)});
  }
  if(FAILED(hr=stream->ReleaseFrame()))return hr;
 }
 return S_OK;
}
static DWORD WINAPI watchOutput(void*){
 trace.status=traceOutput();trace.ready=true;
 return 0;
}
// The original stack checks sample pixels only after recovery. Keep those
// checks, and also watch the board continuously before, during and after
// independent promotions while the foreground and pointer stay unchanged.
static bool observePromotions(bool concurrentRead,bool reference=false){
 printf("Probe mode=%s\n",concurrentRead?"DXGI+GDI":"DXGI");
 trace.samples.clear();trace.available=false;trace.ready=false;trace.status=E_FAIL;
 const UINT flags=SWP_NOACTIVATE|SWP_NOOWNERZORDER;
 if(!(GetWindowLongPtrW(overlay,GWL_EXSTYLE)&WS_EX_TOPMOST))return false;
 if(!SetWindowPos(board,HWND_NOTOPMOST,origin.x-16,origin.y-16,W+32,H+32,flags))return false;
 pump(160);
 if(!focusBoard(reference)||!pointer(W/2,0))return false;
 if(reference&&!SetWindowPos(overlay,HWND_TOP,origin.x+W/2-20,origin.y+H/2-20,40,40,flags))return false;
 pump(350);
 RECT before{},after{};
 if(!GetWindowRect(overlay,&before))return false;
 frames.clear();active=true;ok=true;
 HANDLE observer=concurrentRead?CreateThread(nullptr,0,observe,nullptr,0,nullptr):nullptr;
 if(concurrentRead&&!observer){active=false;return false;}
 HANDLE output=CreateThread(nullptr,0,watchOutput,nullptr,0,nullptr);
 if(!output){active=false;if(observer){WaitForSingleObject(observer,INFINITE);CloseHandle(observer);}return false;}
 const double warm=ms();
 while(!trace.ready&&ms()-warm<3000)pump(5);
 pump(200);
 struct Moment {double request,returned,recovered;bool overtook;};
 std::vector<Moment> moments;
 const UINT keep=flags|SWP_NOMOVE|SWP_NOSIZE;
 for(int i=0;i<16&&ok;++i){
  if(!SetWindowPos(board,HWND_NOTOPMOST,0,0,0,0,keep)){ok=false;break;}
  pump(91+(i*17)%63); // do not phase-lock the test to a single timer tick
  if(!inFront(overlay,board)||GetForegroundWindow()!=board){ok=false;break;}
  const double request=ms();
  if(!SetWindowPos(board,HWND_TOPMOST,0,0,0,0,keep)){ok=false;break;}
  // Only the standalone reference process owns BOTH windows. Restore a
  // plain black square immediately, without an event, timer or WebView.
  // Never move a Cat window or restore it from the measurement process.
  if(reference&&!SetWindowPos(overlay,HWND_TOP,0,0,0,0,keep|SWP_NOSENDCHANGING)){ok=false;break;}
  const double returned=ms();
  const bool overtook=inFront(board,overlay);
  const double recovered=waitForFront(returned);
  moments.push_back({request,returned,recovered,overtook});
  // Record compositor timing after measuring recovery. This also works on
  // some virtual displays that do not support duplicating a DXGI output.
  DWM_TIMING_INFO timing{};timing.cbSize=sizeof(timing);
  LARGE_INTEGER freq;QueryPerformanceFrequency(&freq);
  if(concurrentRead&&SUCCEEDED(DwmGetCompositionTimingInfo(nullptr,&timing))){
   printf("Clock %d compose=%+.3fms vblank=%+.3fms refresh=%.3fms\n",i+1,
          timing.qpcCompose*1000./freq.QuadPart-request,timing.qpcVBlank*1000./freq.QuadPart-request,
          timing.qpcRefreshPeriod*1000./freq.QuadPart);
  }
  BYTE alpha=0; DWORD attrs=0;
  if(!GetLayeredWindowAttributes(overlay,nullptr,&alpha,&attrs)||
     !(attrs&LWA_ALPHA)||alpha!=255)ok=false;
  if(!inFront(overlay,board)||!ours(W/2,H/2)||GetForegroundWindow()!=board||
     !(GetWindowLongPtrW(board,GWL_EXSTYLE)&WS_EX_TOPMOST)||
     !(GetWindowLongPtrW(overlay,GWL_EXSTYLE)&WS_EX_TOPMOST)){ok=false;break;}
  pump(176);
 }
 active=false;if(observer){WaitForSingleObject(observer,INFINITE);CloseHandle(observer);}
 WaitForSingleObject(output,INFINITE);CloseHandle(output);
 int displayedGaps=0,skipped=0;
 for(const auto& p:trace.samples){
  if(p.pixels<100)++displayedGaps;
  if(p.accumulated>1)skipped+=p.accumulated-1;
 }
 printf("Output DXGI available=%d status=%08lx frames=%zu blank=%d skipped=%d\n",
        trace.available,(unsigned long)trace.status,trace.samples.size(),displayedGaps,skipped);
 const bool presentationOK=!trace.available||(SUCCEEDED(trace.status)&&!trace.samples.empty()&&!displayedGaps);
 // In the first pass, use only timestamped desktop presents. In the
 // second, run the original simultaneous BitBlt stress case as well.
 // Neither pass drops a frame whose capture overlaps the promotion.
 if(!concurrentRead){
  if(!trace.available){
   printf("No desktop duplication on this runner; requiring GDI checks.\n");
   return ok&&moments.size()==16;
  }
  for(const auto& p:trace.samples)frames.push_back({p.when,0,0,int(p.pixels),0,p.when,false});
 }
 int blank=0,taken=0,covered=0;
 std::vector<double> delays;
 for(const auto& f:frames)if(f.count<100)++blank;
 for(const auto& m:moments){
  double delay=m.recovered-m.returned;
  if(m.overtook)++taken;
  delays.push_back(delay);
  int pre=0,post=0,missing=0;
  for(const auto& f:frames){
   if(f.time<m.request-80||f.time>m.recovered+100)continue;
   if(f.time<m.request)++pre;else if(f.time>=m.recovered)++post;
   if(f.count<100){
    ++missing;
    printf("Promotion gap captureStart=%+.2fms captureEnd=%+.2fms pixels=%d lostOrder=%d\n",
           f.started-m.request,f.time-m.request,f.count,f.missedFront);
    for(const auto& p:trace.samples)if(p.when>=f.started-25&&p.when<=f.time+25)
     printf("Output at %+.2fms pixels=%u accumulated=%u\n",p.when-m.request,p.pixels,p.accumulated);
   }
  }
  for(const auto& p:trace.samples)if(p.pixels<100&&p.when>=m.request-2&&p.when<m.recovered+100)
   printf("Occlusion outputAfterRequest=%.3fms outputAfterRecovery=%.3fms readAfterRecovery=%.3fms behindWhenRead=%d accumulated=%u\n",
          p.when-m.request,p.when-m.recovered,p.read-m.recovered,p.behind,p.accumulated);
  if(pre&&post)++covered;
  printf("Promotion %zu overtook=%d return=%.2fms recovery=%.2fms total=%.2fms before=%d after=%d blank=%d\n",
    delays.size(),m.overtook,m.returned-m.request,delay,m.recovered-m.request,pre,post,missing);
 }
 if(delays.empty())return false;
 std::sort(delays.begin(),delays.end());
 const bool stable=GetWindowRect(overlay,&after)&&EqualRect(&before,&after)&&
                   inFront(overlay,board)&&GetForegroundWindow()==board;
 printf("Promotion summary count=%zu taken=%d median=%.2fms max=%.2fms samples=%zu bracketed=%d blank=%d bounds=%d\n",
     delays.size(),taken,delays[delays.size()/2],delays.back(),frames.size(),covered,blank,stable);
 fflush(stdout);
 return presentationOK&&ok&&delays.size()==16&&covered==16&&stable&&!blank&&delays.back()<1000./30;
}
// A single topmost peer can repeatedly promote itself during a drag.
// Exercise intervals shorter than the old 50 ms guard. Unlike the long
// composition tests above, this checks the actual order at each request.
// Never manipulate Cat, its focus, or another process's window.
static bool rapidOrder(){
 const UINT flags=SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_NOMOVE|SWP_NOSIZE;
 if(!SetWindowPos(board,HWND_NOTOPMOST,0,0,0,0,flags)||!focusBoard())return false;
 pump(380);
 for(int trial=0;trial<3;trial++){
  pump(310);
  double worst=0;
  for(int i=0;i<12;i++){
   if(!SetWindowPos(board,HWND_NOTOPMOST,0,0,0,0,flags))return false;
   pump(21+trial*3);
   if(!inFront(overlay,board)||GetForegroundWindow()!=board)return false;
   const double start=ms();
   if(!SetWindowPos(board,HWND_TOPMOST,0,0,0,0,flags))return false;
   const double end=ms();
   const double recovered=waitForFront(end);
   worst=std::max(worst,recovered-end);
   printf("Rapid order pass=%d step=%d delay=%.3fms total=%.3fms\n",trial+1,i+1,
          recovered-end,recovered-start);
   if(!inFront(overlay,board)||!ours(W/2,H/2)||GetForegroundWindow()!=board)return false;
  }
  if(worst>=1000./60)return false;
 }
 return true;
}
int main(int argc,char** argv){
 char runner[48]{},ci[16]{};
 if(argc!=2||!GetEnvironmentVariableA("GITHUB_ACTIONS",ci,sizeof(ci))||lstrcmpA(ci,"true")||
   !GetEnvironmentVariableA("RUNNER_ENVIRONMENT",runner,sizeof(runner))||lstrcmpA(runner,"github-hosted"))return 1;
 SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
 DWORD pid=strtoul(argv[1],nullptr,10),owner=0;
 const bool reference=!lstrcmpA(argv[1],"--order-control");
 if(!reference){
  for(int i=0;i<160;i++){
   overlay=FindWindowW(L"Cat.Win32.Desktop",L"Cat Overlay");
   if(overlay&&GetWindowThreadProcessId(overlay,&owner)&&pid==owner&&IsWindowVisible(overlay))break;
   Sleep(125);
  }
  if(!overlay||pid!=owner||!IsWindowVisible(overlay))return 2;
 }
 RECT area{};
 if(!SystemParametersInfoW(SPI_GETWORKAREA,0,&area,0)||area.right-area.left<W+40||area.bottom-area.top<H+40)return 3;
 WNDCLASSW c{};c.lpfnWndProc=wnd;c.hInstance=GetModuleHandleW(nullptr);
 c.lpszClassName=L"Cat.Isolated.DragBoard";c.hbrBackground=(HBRUSH)GetStockObject(WHITE_BRUSH);
 if(!RegisterClassW(&c))return 4;
 origin={(area.left+area.right-W)/2,(area.top+area.bottom-H)/2};
 board=CreateWindowW(c.lpszClassName,L"Cat isolated drag test",WS_POPUP|WS_VISIBLE,origin.x-16,origin.y-16,W+32,H+32,nullptr,nullptr,c.hInstance,nullptr);
 if(!board)return 5;
 SetForegroundWindow(board);UpdateWindow(board);timeBeginPeriod(1);pump(800);
 if(reference){
  // Separate invocation on the disposable desktop before Cat is started.
  // Keep the same pixel thresholds and both independent capture paths.
  c.lpszClassName=L"Cat.Isolated.OrderReference";
  c.hbrBackground=(HBRUSH)GetStockObject(BLACK_BRUSH);
  if(!RegisterClassW(&c))return 7;
  overlay=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_TRANSPARENT|WS_EX_LAYERED|WS_EX_TOPMOST|WS_EX_NOACTIVATE,
    c.lpszClassName,L"",WS_POPUP|WS_DISABLED,origin.x+W/2-20,origin.y+H/2-20,40,40,
    nullptr,nullptr,c.hInstance,nullptr);
  if(!overlay||!SetLayeredWindowAttributes(overlay,0,255,LWA_ALPHA))return 8;
  ShowWindow(overlay,SW_SHOWNOACTIVATE);UpdateWindow(overlay);
  // Request real presents on an otherwise completely static test board.
  if(!SetTimer(board,1,16,[](HWND h,UINT,UINT_PTR,DWORD){
    HDC dc=GetDC(h);
    if(dc){
     static bool light=false; light=!light;
     RECT r{26,26,34,34};
     FillRect(dc,&r,(HBRUSH)GetStockObject(light?WHITE_BRUSH:LTGRAY_BRUSH));
     ReleaseDC(h,dc);
    }
   }))return 9;
  bool clean=true;
  for(int pass=0;pass<4;pass++){
   if(!observePromotions((pass&1)!=0,true))clean=false;
   if(!ok)break;
  }
  KillTimer(board,1);DestroyWindow(overlay);DestroyWindow(board);timeEndPeriod(1);
  return clean?0:10;
 }
 // Use a second real window to exercise foreground changes independently
 // of pointer motion. Verify the board is receiving input before dragging.
 const HWND normal=board;
 bool valid=checkStack("ordinary",false,false);
 HWND floating=CreateWindowW(c.lpszClassName,L"Cat isolated pinned board",WS_POPUP|WS_VISIBLE,
     origin.x-16,origin.y-16,W+32,H+32,nullptr,nullptr,c.hInstance,nullptr);
 if(!floating||!valid){DestroyWindow(normal);timeEndPeriod(1);return 6;}
 board=floating;
 SetForegroundWindow(board);UpdateWindow(board);pump(180);
 valid=checkStack("switch-pinned",true,false);
 DestroyWindow(floating);board=normal;
 SetForegroundWindow(board);UpdateWindow(board);pump(200);
 if(!valid||!checkStack("switch-back",false,false)){DestroyWindow(board);timeEndPeriod(1);return 6;}
 for(int n=0;n<6;n++){
  bool pass=sweep(n==3||n==4?1250:2600,n%2?-1:1,n!=0&&n!=5);
  valid=valid&&pass;
  if(!ok)break;
 }
 // Repeat both unheld starts facing the wrong way, with no intervening
 // button presses. A single regression still fails the entire probe.
 for(int repeat=0;repeat<2&&ok;repeat++){
  if(!pointer(W/2,0)){valid=false;break;}
  pump(500);
  if(!sweep(2600,1,false))valid=false;
  if(ok&&!sweep(2600,-1,false))valid=false;
 }
 for(int dir=-1;dir<=1&&ok;dir+=2){
  const bool pass=wideTurns(dir);
  valid=valid&&pass;
 }
 for(int pass=0;pass<2&&ok;pass++){
  if(!checkStack("ordinary",false,false)||!checkStack("pinned",true,false)||
     !checkStack("borderless-fullscreen",true,true)){valid=false;break;}
 }
 // Repeat both probes in the same session. The second pass also covers
 // returning to ordinary composition after simultaneous capture. Never
 // turn a failed pass into a success because a later one succeeded.
 for(int trial=0;trial<2&&ok;trial++){
  printf("Promotion pass %d\n",trial+1);
  if(!observePromotions(false))valid=false;
  if(ok&&!observePromotions(true))valid=false;
 }
 if(ok&&!rapidOrder()){puts("FAIL rapid order recovery");valid=false;}
 // Verify the retained surface after repeated repairs. The overlay must
 // still cover the full stroke and the underlying board must accept input.
 if(ok){
  puts("Motion after repeated promotions");
  if(!sweep(2600,1,false))valid=false;
  if(ok&&!sweep(2600,-1,true))valid=false;
 }
 DestroyWindow(board);timeEndPeriod(1);
 return valid?0:6;
}
