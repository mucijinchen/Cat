#pragma once
#include <mmsystem.h>
#include <wincrypt.h>

// Two independent voices: short effects and a continuous motion loop.
// The renderer supplies only signed mono samples. No paths or commands.
struct WaveChannel {
 HWAVEOUT stream=nullptr;
 WAVEHDR header{};
 void stop(){
  if(stream){
   waveOutReset(stream);
   waveOutUnprepareHeader(stream,&header,sizeof(header));
   waveOutClose(stream);stream=nullptr;
  }
  if(header.lpData)HeapFree(GetProcessHeap(),0,header.lpData);
  header={};
 }
 bool play(PCWSTR encoded,bool loop,bool check){
  stop();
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
  if(waveOutOpen(&stream,WAVE_MAPPER,&fmt,0,0,CALLBACK_NULL)!=MMSYSERR_NOERROR||
     waveOutPrepareHeader(stream,&header,sizeof(header))!=MMSYSERR_NOERROR||
     waveOutWrite(stream,&header,sizeof(header))!=MMSYSERR_NOERROR){
    stop();return false;
  }
  return true;
 }
};
