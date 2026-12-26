// Exercise the shipping channel state machine with a deterministic, silent
// WinMM substitute. No Windows audio device or changes to system sound.
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#define CAT_PCM_STUBS
using DWORD=uint32_t;
using ULONGLONG=uint64_t;
using HWAVEOUT=void*;
using LPSTR=char*;
using PCWSTR=const wchar_t*;
using BYTE=unsigned char;
struct WAVEHDR{LPSTR lpData;DWORD dwBufferLength,dwFlags,dwLoops;};
struct WAVEFORMATEX{DWORD fields[7];};
constexpr int WHDR_DONE=1,WHDR_BEGINLOOP=4,WHDR_ENDLOOP=8,CRYPT_STRING_BASE64=1;
constexpr int WAVE_FORMAT_PCM=1,WAVE_MAPPER=1,CALLBACK_NULL=0,MMSYSERR_NOERROR=0,WAVERR_STILLPLAYING=33;
enum Failure {None,Open,Prepare,Write,Reset,Unprepare,Close};
static Failure fault;
static ULONGLONG now;
static int handles,buffers,resets,breaks,unprepares,closes;
static WAVEHDR* deviceHeader;
static bool playing;
static ULONGLONG GetTickCount64(){return now;}
static int lstrlenW(PCWSTR s){return (int)wcslen(s);}
static bool CryptStringToBinaryW(PCWSTR,int,int,BYTE* out,DWORD* size,void*,void*){
 *size=4;if(out)out[0]=1;return true;
}
static void* GetProcessHeap(){return nullptr;}
static void* HeapAlloc(void*,int,DWORD n){assert(!buffers);buffers++;return calloc(n,1);}
static void HeapFree(void*,int,void* p){
 assert(!deviceHeader&&!handles&&!playing&&buffers==1);buffers--;free(p);
}
static int waveOutOpen(HWAVEOUT* out,int,WAVEFORMATEX*,int,int,int){
 assert(!handles);if(fault==Open)return 1;
 handles++;*out=&handles;return 0;
}
static int waveOutPrepareHeader(HWAVEOUT,WAVEHDR* h,int){
 assert(!deviceHeader);if(fault==Prepare)return 1;
 deviceHeader=h;return 0;
}
static int waveOutWrite(HWAVEOUT,WAVEHDR* h,int){
 assert(h==deviceHeader);if(fault==Write)return 1;
 playing=true;return 0;
}
static int waveOutReset(HWAVEOUT){
 assert(playing);resets++;if(fault==Reset)return 1;
 playing=false;deviceHeader->dwFlags|=WHDR_DONE;return 0;
}
static int waveOutBreakLoop(HWAVEOUT){
 assert(playing&&(deviceHeader->dwFlags&WHDR_BEGINLOOP));breaks++;return 0;
}
static int waveOutUnprepareHeader(HWAVEOUT,WAVEHDR* h,int){
 assert(deviceHeader==h&&!playing);unprepares++;
 if(fault==Unprepare)return WAVERR_STILLPLAYING;
 deviceHeader=nullptr;return 0;
}
static int waveOutClose(HWAVEOUT){
 assert(!deviceHeader&&handles==1);closes++;
 if(fault==Close)return WAVERR_STILLPLAYING;
 handles--;return 0;
}
#include "pcm.h"

int main(){
 WaveChannel ch;
 for(int stage=Open;stage<=Write;stage++){
  fault=(Failure)stage;
  assert(!ch.play(L"AA",false,false));
  assert(!handles&&!buffers&&!deviceHeader);
 }
 fault=None;
 assert(ch.play(L"AA",false,false));
 ch.maintain();assert(playing);
 playing=false;deviceHeader->dwFlags|=WHDR_DONE;
 ch.maintain();assert(!buffers&&!handles&&!resets);
 assert(ch.play(L"AA",true,false));
 auto data=ch.header.lpData;
 fault=Reset;
 assert(!ch.stop()&&breaks==1);
 for(int i=0;i<1000;i++){ch.maintain();assert(!ch.play(L"AA",false,false));}
 assert(resets==1&&deviceHeader==&ch.header&&ch.header.lpData==data);
 fault=Unprepare;now+=100;ch.maintain();
 assert(resets==2&&!playing&&deviceHeader==&ch.header&&ch.header.lpData==data);
 int calls=unprepares;
 fault=Close;now+=200;ch.maintain();
 assert(unprepares==calls+1&&!deviceHeader&&handles==1&&buffers==1);
 fault=None;now+=400;ch.maintain();
 assert(!buffers&&!handles&&unprepares==calls+1&&!ch.failures);
 assert(ch.play(L"AA",true,false));
 fault=Close;calls=closes;
 assert(!ch.stop());
 for(int i=0;i<10000;i++){now+=50;ch.maintain();}
 assert(closes==calls+(int)WaveChannel::maxAttempts&&buffers==1&&handles==1);
 fault=None;
 assert(ch.play(L"AA",false,false)&&ch.stop()&&!buffers&&!handles);
 puts("PASS WinMM cleanup, delayed retries, natural completion and failed driver recovery");
}
