#pragma once
#ifndef CAT_PCM_STUBS
#include <mmsystem.h>
#include <wincrypt.h>
#endif

// Two independent voices: short effects and a continuous motion loop.
// The renderer supplies only signed mono samples. No paths or commands.
struct WaveChannel {
 HWAVEOUT stream=nullptr;
 WAVEHDR header{};
 bool prepared=false,queued=false;
 unsigned failures=0;
 ULONGLONG retryAt=0;
 static constexpr unsigned maxAttempts=6;
 // A busy device may still own both the WAVEHDR and its PCM buffer. Preserve
 // the failed stage in place, including the handle, until cleanup succeeds.
 bool release(){
  if(stream){
   if(queued){
    if(!(header.dwFlags&WHDR_DONE)&&waveOutReset(stream)!=MMSYSERR_NOERROR){
     if(header.dwFlags&WHDR_BEGINLOOP)waveOutBreakLoop(stream);
     return false;
    }
    queued=false;
   }
   if(prepared){
    if(waveOutUnprepareHeader(stream,&header,sizeof(header))!=MMSYSERR_NOERROR)return false;
    prepared=false;
   }
   if(waveOutClose(stream)!=MMSYSERR_NOERROR)return false;
   stream=nullptr;
  }
  if(header.lpData)HeapFree(GetProcessHeap(),0,header.lpData);
  header={};failures=0;retryAt=0;
  return true;
 }
 bool stop(){
  if(failures&&GetTickCount64()<retryAt)return false;
  if(release())return true;
  if(failures<maxAttempts)++failures;
  retryAt=GetTickCount64()+(100ULL<<(failures-1));
  return false;
 }
 // Run on the window thread's existing timer. One attempt per due tick, no
 // spin or sleeps. After the retry budget, only a new request can try again.
 void maintain(){
  if(failures?failures<maxAttempts:queued&&(header.dwFlags&WHDR_DONE))stop();
 }
 bool play(PCWSTR encoded,bool loop,bool check){
  if(!stop())return false;
  DWORD n=0;
  if(lstrlenW(encoded)>1500000||!CryptStringToBinaryW(encoded,0,CRYPT_STRING_BASE64,nullptr,&n,nullptr,nullptr)||!n||n>1048576||n%2)return false;
  header.lpData=(LPSTR)HeapAlloc(GetProcessHeap(),0,n);
  if(!header.lpData||!CryptStringToBinaryW(encoded,0,CRYPT_STRING_BASE64,(BYTE*)header.lpData,&n,nullptr,nullptr)){stop();return false;}
  header.dwBufferLength=n;
  if(loop){header.dwFlags=WHDR_BEGINLOOP|WHDR_ENDLOOP;header.dwLoops=0xffffffff;}
  if(check){
   bool nonzero=false;
   for(DWORD j=0;j<n;j++)if(header.lpData[j]){nonzero=true;break;}
   stop();return nonzero;
  }
  WAVEFORMATEX fmt{WAVE_FORMAT_PCM,1,24000,48000,2,16,0};
  HWAVEOUT opened=nullptr;
  if(waveOutOpen(&opened,WAVE_MAPPER,&fmt,0,0,CALLBACK_NULL)!=MMSYSERR_NOERROR){stop();return false;}
  stream=opened;
  if(waveOutPrepareHeader(stream,&header,sizeof(header))!=MMSYSERR_NOERROR){stop();return false;}
  prepared=true;
  if(waveOutWrite(stream,&header,sizeof(header))!=MMSYSERR_NOERROR){stop();return false;}
  queued=true;
  return true;
 }
};
