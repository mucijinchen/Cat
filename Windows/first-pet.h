#pragma once
#include <wincodec.h>

// The first controller can take several seconds on a new Windows profile.
// Show the real default pose at the pointer while that controller starts.
// Never substitute a black cat for an existing user's saved pet.
struct FirstPet {
 HWND window{};
 UINT dpi{};
 POINT last{LONG_MIN,LONG_MIN};
 bool waiting=false;

 static bool fresh(PWSTR profile,PWSTR fallback,bool& reused){
  reused=false;
  *fallback=0;
  WCHAR folder[MAX_PATH]{};
  DWORD count=GetEnvironmentVariableW(L"WEBVIEW2_USER_DATA_FOLDER",folder,MAX_PATH);
  if(count>=MAX_PATH)return false;
  // A policy or a launcher can redirect a user data folder. Be conservative.
  const HKEY roots[]={HKEY_LOCAL_MACHINE,HKEY_CURRENT_USER};
  for(auto key:roots){
   HKEY overrideKey{};
   LONG status=RegOpenKeyExW(key,L"Software\\Policies\\Microsoft\\Edge\\WebView2\\UserDataFolder",0,KEY_QUERY_VALUE,&overrideKey);
   if(status==ERROR_SUCCESS)RegCloseKey(overrideKey);
   if(status!=ERROR_FILE_NOT_FOUND&&status!=ERROR_PATH_NOT_FOUND)return false;
  }
  // Only a brand-new, unmanaged profile may use an independent runtime.
  // A marker is written only by a controller which is about to take over.
  // Keep both UDFs inside Cat's original profile root (next to EBWebView).
  WCHAR other[MAX_PATH]{},marker[MAX_PATH]{};
  const bool local=!count&&SUCCEEDED(StringCchPrintfW(other,MAX_PATH,L"%s\\Startup",profile))&&
                   SUCCEEDED(StringCchPrintfW(marker,MAX_PATH,L"%s\\Cat.active",other));
  DWORD attributes=local?GetFileAttributesW(marker):INVALID_FILE_ATTRIBUTES;
  if(attributes!=INVALID_FILE_ATTRIBUTES&&!(attributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))){
   StringCchCopyW(profile,MAX_PATH,other);
   reused=true;
   return false;
  }
  if(GetFileAttributesW(count?folder:profile)!=INVALID_FILE_ATTRIBUTES)return false;
  DWORD error=GetLastError();
  if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PATH_NOT_FOUND)return false;
  if(local)StringCchCopyW(fallback,MAX_PATH,other);
  return true;
 }
 // Decode once per screen scale, filtering premultiplied alpha at the
 // destination pixel size. Ordinary pointer motion only moves the HWND.
 static bool pixels(UINT size,void* bits){
  auto module=GetModuleHandleW(nullptr);
  auto res=FindResourceW(module,MAKEINTRESOURCEW(2),MAKEINTRESOURCEW(10));
  if(!res)return false;
  auto png=static_cast<const BYTE*>(LockResource(LoadResource(module,res)));
  IStream* stream=png?SHCreateMemStream(png,SizeofResource(module,res)):nullptr;
  if(!stream)return false;
  IWICImagingFactory* factory=nullptr;
  IWICBitmapDecoder* decoder=nullptr;
  IWICBitmapFrameDecode* frame=nullptr;
  IWICFormatConverter* rgba=nullptr;
  IWICBitmapScaler* scaler=nullptr;
  bool ok=SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&factory)))&&
   SUCCEEDED(factory->CreateDecoderFromStream(stream,nullptr,WICDecodeMetadataCacheOnLoad,&decoder))&&
   SUCCEEDED(decoder->GetFrame(0,&frame))&&SUCCEEDED(factory->CreateFormatConverter(&rgba))&&
   SUCCEEDED(rgba->Initialize(frame,GUID_WICPixelFormat32bppPBGRA,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom))&&
   SUCCEEDED(factory->CreateBitmapScaler(&scaler))&&SUCCEEDED(scaler->Initialize(rgba,size,size,WICBitmapInterpolationModeFant))&&
   SUCCEEDED(scaler->CopyPixels(nullptr,size*4,size*size*4,static_cast<BYTE*>(bits)));
  if(scaler)scaler->Release();
  if(rgba)rgba->Release();
  if(frame)frame->Release();
  if(decoder)decoder->Release();
  if(factory)factory->Release();
  stream->Release();
  return ok;
 }
 bool upload(UINT d,POINT pos){
  if(d<48||d>768)return false;
  BITMAPINFO info{};
  auto& header=info.bmiHeader;
  header.biSize=sizeof(header);header.biWidth=d;header.biHeight=-int(d);
  header.biPlanes=1;header.biBitCount=32;header.biCompression=BI_RGB;
  HDC dc=CreateCompatibleDC(nullptr);
  if(!dc)return false;
  void* bits=nullptr;
  HBITMAP bmp=CreateDIBSection(dc,&info,DIB_RGB_COLORS,&bits,nullptr,0);
  bool ok=false;
  if(bmp&&bits&&pixels(d,bits)){
   HGDIOBJ old=SelectObject(dc,bmp);
   BLENDFUNCTION blend{AC_SRC_OVER,0,255,AC_SRC_ALPHA};
   SIZE size{LONG(d),LONG(d)};POINT zero{};
   ok=old&&UpdateLayeredWindow(window,nullptr,&pos,&size,dc,&zero,0,&blend,ULW_ALPHA);
   if(old)SelectObject(dc,old);
  }
  if(bmp)DeleteObject(bmp);
  DeleteDC(dc);
  return ok;
 }
 void finish(){
  waiting=false;
  if(window){DestroyWindow(window);window=nullptr;}
 }
 void follow(){
  if(!waiting)return;
  POINT p;
  if(!GetCursorPos(&p))return;
  if(!window){
   constexpr DWORD flags=WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE;
   window=CreateWindowExW(flags,L"STATIC",L"Cat First Pose",WS_POPUP|WS_DISABLED,p.x,p.y,1,1,
                          nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
   if(!window){finish();return;}
  }
  const UINT d=GetDpiForWindow(window);
  if(d==dpi&&last.x==p.x&&last.y==p.y)return;
  // The 96 DIP square is cropped around the default renderer's first
  // pointer sample, with its hotspot at (12,80). Do not change the cursor.
  POINT pos{p.x-MulDiv(12,d,96),p.y-MulDiv(80,d,96)};
  MONITORINFO m{sizeof(m)};
  if(!GetMonitorInfoW(MonitorFromPoint(p,MONITOR_DEFAULTTONEAREST),&m)){finish();return;}
  const RECT& r=m.rcMonitor;
  if(pos.x+LONG(d)>r.right)pos.x=r.right-d;
  if(pos.y+LONG(d)>r.bottom)pos.y=r.bottom-d;
  if(pos.x<r.left)pos.x=r.left;
  if(pos.y<r.top)pos.y=r.top;
  if(d!=dpi&&!upload(d,pos)){finish();return;}
  if(!SetWindowPos(window,HWND_TOPMOST,pos.x,pos.y,0,0,
                   SWP_NOACTIVATE|SWP_NOSIZE|SWP_NOOWNERZORDER|SWP_SHOWWINDOW)){
   finish();return;
  }
  dpi=d;last=p;
 }
};
