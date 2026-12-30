# Real shell test, confined to two temporary items on a disposable hosted runner.
param([Parameter(Mandatory)][string]$Exe, [switch]$Baseline)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) { throw 'Hosted Windows CI only' }
$exe = (Resolve-Path -LiteralPath $Exe).ProviderPath
if ((Get-Process Cat -ErrorAction SilentlyContinue) -or [IO.Path]::GetFileName($exe) -ne 'Cat.exe') { throw 'Not isolated' }
Add-Type -AssemblyName Accessibility
Add-Type -ReferencedAssemblies Accessibility -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CatShellTest {
 const string lib="user32.dll";
 [DllImport(lib)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
 [DllImport(lib)] public static extern IntPtr FindWindow(string name, string title);
 [DllImport(lib)] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport(lib)] static extern IntPtr GetAncestor(IntPtr h, uint type);
 [DllImport(lib)] public static extern bool SetCursorPos(int x,int y);
 [DllImport(lib)] static extern IntPtr WindowFromPoint(long p);
 [DllImport(lib)] static extern void mouse_event(uint buttons,uint x,uint y,uint data,UIntPtr info);
 [DllImport(lib)] static extern int GetWindowRgn(IntPtr hwnd, IntPtr region);
 [DllImport(lib)] static extern bool ScreenToClient(IntPtr hwnd, ref long p);
 [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l,int t,int r,int b);
 [DllImport("gdi32.dll")] static extern bool PtInRegion(IntPtr r,int x,int y);
 [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr r);
 [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern void SHChangeNotify(int id,int flags,string first,IntPtr second);
 [DllImport(lib)] public static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);
 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out Accessibility.IAccessible a);
 public static int[] Item(IntPtr list, string name) {
  var iid=typeof(Accessibility.IAccessible).GUID;
  Accessibility.IAccessible view;
  Marshal.ThrowExceptionForHR(AccessibleObjectFromWindow(list,0xfffffffc,ref iid,out view));
  for (int i=1; i<=view.accChildCount; i++) {
   string text=view.get_accName(i);
   if(text!=name && text!=name+".txt") continue;
   int x,y,w,h;view.accLocation(out x,out y,out w,out h,i);
   int selected=(int)SendMessage(list,0x102c,(IntPtr)(i-1),(IntPtr)2);
   return new int[]{x+w/2,y+h/2,selected};
  }
  return null;
 }
 public static IntPtr Icons() {
  IntPtr top=IntPtr.Zero;
  while((top=FindWindowEx(IntPtr.Zero,top,null,null))!=IntPtr.Zero){
    IntPtr shell=FindWindowEx(top,IntPtr.Zero,"SHELLDLL_DefView",null);
    if(shell!=IntPtr.Zero){
     IntPtr list=FindWindowEx(shell,IntPtr.Zero,"SysListView32",null);
     if(IsWindowVisible(list))return list;
    }
  }
  return IntPtr.Zero;
 }
 static long Point(int x,int y){return ((long)y<<32)|(uint)x;}
 public static bool Protected(IntPtr host,int x,int y) {
  long p=Point(x,y);if (!ScreenToClient(host,ref p))return false;
  var r=CreateRectRgn(0,0,0,0);
  try{return GetWindowRgn(host,r)>0 && !PtInRegion(r,(int)p,(int)(p>>32));}
  finally{DeleteObject(r);}
 }
 public static void Click(IntPtr list,int x,int y,int count) {
  if(list==IntPtr.Zero || WindowFromPoint(Point(x,y))!=list)throw new Exception("Desktop item covered");
  for(int i=0;i<count;i++){
   mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
  }
 }
}
'@
function Await-Test([scriptblock]$Check, [string]$Name) {
  foreach ($step in 1..80) {
    if (& $Check) { return }
    Start-Sleep -Milliseconds 150
  }
  throw "Timeout $Name"
}
function Get-DesktopItem([string]$Name) {
  [CatShellTest]::Item($list,$Name)
}
function Test-Item([string]$Name, [int]$Clicks, $Window) {
  $item=Get-DesktopItem $Name
  if (!$item) {throw 'Missing temporary item'}
  $x=$item[0]; $y=$item[1]
  if (![CatShellTest]::SetCursorPos($x,$y)) {throw 'Cursor positioning failed'}
  Start-Sleep -Milliseconds 350
  if ($Window -and !$Baseline -and ![CatShellTest]::Protected($Window,$x,$y)) {throw 'Cat still owns the desktop pointer pixel'}
  [CatShellTest]::Click($list,$x,$y,$Clicks)
  if ($Clicks -eq 1) {
    Await-Test { (Get-DesktopItem $Name)[2] -eq 2 } 'select temporary item'
  }
}
$token = [Guid]::NewGuid().ToString('N').Substring(0,8)
$desk=[Environment]::GetFolderPath('DesktopDirectory')
$fileName="CatFile$token"; $folderName="CatFolder$token"
$file=Join-Path $desk "$fileName.txt"; $folder=Join-Path $desk $folderName
$p=$null; $explorer=$null
try {
  $shell=New-Object -ComObject Shell.Application
  if (![CatShellTest]::Icons().ToInt64()) {Start-Process explorer.exe; Start-Sleep -Seconds 3}
  $shell.MinimizeAll()
  Await-Test { [CatShellTest]::Icons().ToInt64() -ne 0 } 'Explorer desktop'
  $list=[CatShellTest]::Icons()
  New-Item -ItemType Directory -Path $folder -ErrorAction Stop | Out-Null
  New-Item -ItemType File -Path $file -Value 'Cat test' -ErrorAction Stop | Out-Null
  [CatShellTest]::SHChangeNotify(0x1000, 0x1005, $desk, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 1250
  Await-Test { (Get-DesktopItem $folderName) -and (Get-DesktopItem $fileName) } 'new desktop icons'
  Test-Item $fileName 1 $null; Test-Item $folderName 1 $null
  Write-Output 'PASS Explorer selected temporary file and folder before Cat started'
  $p=Start-Process $exe -ArgumentList '--tray' -PassThru
  Await-Test { [CatShellTest]::IsWindowVisible([CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')) } 'live overlay'
  $overlay=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
  foreach ($round in 1..3) {
    Test-Item $fileName 1 $overlay; Test-Item $folderName 1 $overlay
  }
  Write-Output 'PASS Explorer selected the file and folder three times with Cat'
  Test-Item $fileName 1 $overlay; Test-Item $folderName 2 $overlay
  function Get-TestExplorer { $shell.Windows() | Where-Object { $_.LocationURL -and ([uri]$_.LocationURL).LocalPath.TrimEnd('\') -eq $folder } | Select-Object -First 1 }
  Await-Test { Get-TestExplorer } 'open desktop folder'
  $explorer=Get-TestExplorer
  Write-Output 'PASS opened a real desktop folder by double-click through Cat'
  $explorer.Quit(); $explorer=$null
  Start-Sleep -Milliseconds 700
  Test-Item $fileName 2 $overlay
  function Get-TestNotepad { Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*$fileName*" } | Select-Object -First 1 }
  Await-Test { Get-TestNotepad } 'open desktop text file'
  $pad=Get-TestNotepad
  $pad.CloseMainWindow() | Out-Null
  if ($p.HasExited -or ![CatShellTest]::IsWindowVisible($overlay)) { throw 'Missing overlay' }
  Write-Output 'PASS opened a real desktop text file by double-click through Cat'
} finally {
  if ($explorer) { $explorer.Quit() }
  if ($p -and !$p.HasExited) {
    Start-Process $exe -ArgumentList '--quit' -Wait
    if (!$p.WaitForExit(8000)) { $p.Kill();throw 'App quit failed' }
  }
  if (Test-Path -LiteralPath $file) {[IO.File]::Delete($file)}
  if (Test-Path -LiteralPath $folder) {[IO.Directory]::Delete($folder,$false)}
}
