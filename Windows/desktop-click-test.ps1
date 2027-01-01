# Real shell test, confined to two temporary items on a disposable hosted runner.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) { throw 'Hosted Windows CI only' }
$exe = (Resolve-Path -LiteralPath $Exe).ProviderPath
if ((Get-Process Cat -ErrorAction SilentlyContinue) -or [IO.Path]::GetFileName($exe) -ne 'Cat.exe') { throw 'Not isolated' }
$helper=Join-Path $env:RUNNER_TEMP "CatDesktopItem.exe"
$tools=(& "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
$compile=Join-Path $env:RUNNER_TEMP 'BuildCatItem.cmd'
@"
@echo off
call "$tools\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
cl /nologo /std:c++17 /EHsc /Fo"$env:RUNNER_TEMP\item.obj" /Fe"$helper" "$PSScriptRoot\desktop-item.cpp" ole32.lib shell32.lib uuid.lib
"@ | Set-Content -Encoding ASCII -LiteralPath $compile
& $compile
if ($LASTEXITCODE) {throw 'Shell helper build failed'}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CatShellTest {
 const string lib="user32.dll";
 [DllImport(lib)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
 [DllImport(lib)] public static extern IntPtr FindWindow(string name, string title);
 [DllImport(lib,CharSet=CharSet.Unicode)] public static extern IntPtr GetProp(IntPtr h, string name);
 [DllImport(lib)] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport(lib)] static extern IntPtr GetAncestor(IntPtr h, uint type);
 [DllImport(lib)] public static extern bool SetCursorPos(int x,int y);
 [DllImport(lib)] static extern IntPtr WindowFromPoint(long p);
 [DllImport(lib)] static extern void mouse_event(uint buttons,uint x,uint y,uint data,UIntPtr info);
 [DllImport("shell32.dll",CharSet=CharSet.Unicode)] public static extern void SHChangeNotify(int id,int flags,string first,IntPtr second);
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
 [DllImport(lib,CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,System.Text.StringBuilder name,int cap);
 [DllImport(lib)] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
 [DllImport(lib)] public static extern bool ShowWindow(IntPtr h,int mode);
 [DllImport(lib)] public static extern bool IsIconic(IntPtr h);
 [DllImport(lib)] public static extern bool PostMessage(IntPtr h,int id,IntPtr w,IntPtr l);
 [DllImport(lib)] static extern bool GetWindowRect(IntPtr h, out Bounds rect);
 [DllImport(lib)] static extern int GetWindowLong(IntPtr h,int id);
 [DllImport(lib)] static extern IntPtr GetWindow(IntPtr h,int cmd);
 [StructLayout(LayoutKind.Sequential)] struct Bounds {public int left,top,right,bottom;}
 public static int FirstPoseX(int process) {
  IntPtr h=FindWindow("Static","Cat First Pose");
  if(!IsWindowVisible(h))return -1;
  int pid;Bounds r;
  GetWindowThreadProcessId(h,out pid);
  if(pid!=process||!GetWindowRect(h,out r))return -1;
  const int mask=0x80000|0x20|0x08|0x8000000;
  bool safe=(GetWindowLong(h,-20)&mask)==mask&&(GetWindowLong(h,-16)&0x8000000)!=0;
  bool passive=WindowFromPoint(Point((r.left+r.right)/2,(r.top+r.bottom)/2))!=h;
  if(IsWindowVisible(h)&&(!safe||!passive||r.right<=r.left||r.bottom<=r.top))throw new Exception("Unsafe first pose");
  return r.left;
 }
 public static void Click(IntPtr list,int x,int y,int count) {
  IntPtr hit=WindowFromPoint(Point(x,y));
  if(list==IntPtr.Zero||hit!=list){
   var name=new System.Text.StringBuilder(120);
   GetClassName(hit,name,name.Capacity);
   var root=GetAncestor(hit,2);
   var rootName=new System.Text.StringBuilder(120);
   GetClassName(root,rootName,rootName.Capacity);
   int pid;GetWindowThreadProcessId(root,out pid);
   string kind=root==FindWindow("Cat.Win32.Desktop","Cat Overlay")?"Cat overlay":root==FindWindow("Cat.Win32.Desktop","Cat")?"Cat panel":System.Diagnostics.Process.GetProcessById(pid).ProcessName;
   Bounds r;GetWindowRect(root,out r);
   var owner=GetWindow(root,4);var ownerName=new System.Text.StringBuilder(128);
   GetClassName(owner,ownerName,ownerName.Capacity);
   Console.WriteLine("Cover: "+kind+", owner="+ownerName+", root="+rootName+" style="+GetWindowLong(root,-16).ToString("X")+" extended="+GetWindowLong(root,-20).ToString("X")+" bounds="+r.left+","+r.top+","+r.right+","+r.bottom);
   throw new Exception("Desktop item covered by "+name+" from "+kind+" ("+rootName+") at "+x+","+y);
  }
  for(int i=0;i<count;i++){
   mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
  }
 }
}
'@
function Await-Test([scriptblock]$Check, [string]$Description) {
  foreach ($step in 1..80) {
    if (& $Check) { return }
    Start-Sleep -Milliseconds 150
  }
  throw "Timeout $Description"
}
$env:CAT_STARTUP_TIMINGS='1'
function Write-StartupTrace($Window,[string]$Launch) {
  $stages=foreach ($name in 'host','tray','request','queued','environment','controller','navigate','navigation','pose','script','active','paint','handoff','home','retry','rescue','reused','accelerated') {
    $value=[CatShellTest]::GetProp($Window,"Cat.Start.$name").ToInt64()
    if ($value) { "$name=$($value-1)" }
  }
  $line="Startup ms $Launch $($stages -join ' ')"
  $line | Tee-Object -FilePath 'startup-metrics.txt' -Append
}
# Track creation and visibility separately without relaxing the live-overlay
# deadline. A hidden tray host has no MainWindowTitle even when it is healthy.
function Wait-CatOverlay([System.Diagnostics.Process]$Process, [string]$Launch) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $created = $null
  $probe = -1
  $followed = $false
  $exercise = $Launch -in 'cold','lost-reply','fresh-failover'
  foreach ($step in 1..80) {
    if ($Process.HasExited) { throw "$Launch Cat exited before display ($($Process.ExitCode))" }
    $h = [CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
    if ($h -ne [IntPtr]::Zero) {
      if ($null -eq $created) { $created = $clock.ElapsedMilliseconds }
      if ($exercise -and !$followed) {
        $pos=[CatShellTest]::FirstPoseX($Process.Id)
        if ($pos -ge 0 -and $probe -lt 0) {
          $probe=$pos
          $dest=if ($pos -lt 260) {560} else {120}
          if (![CatShellTest]::SetCursorPos($dest,300)) {throw 'Startup cursor move failed'}
        } elseif ($pos -ge 0 -and [Math]::Abs($probe-$pos) -gt 60) {
          $followed=$true
          Write-Output "PASS native first pose followed and remained click-through at $($clock.ElapsedMilliseconds) ms"
        }
      }
      if ([CatShellTest]::IsWindowVisible($h) -and [CatShellTest]::GetProp($h,'Cat.Start.paint') -ne [IntPtr]::Zero) {
        if ([CatShellTest]::GetProp($h,'Cat.Start.pose') -ne [IntPtr]::Zero) {
          Await-Test { [CatShellTest]::GetProp($h,'Cat.Start.handoff') -ne [IntPtr]::Zero } 'first pose handoff'
          if ($Launch -in 'restart','reused') {throw 'Replaced existing pet with first-launch pose'}
          if ([CatShellTest]::IsWindowVisible([CatShellTest]::FindWindow('Static','Cat First Pose'))) {throw 'Duplicate startup pet'}
        }
        Write-StartupTrace $h $Launch
        # Polling 80 times at 150 ms also charges the loop body and
        # scheduling overhead. Measure the actual first animated paint.
        $paintMs=[CatShellTest]::GetProp($h,'Cat.Start.paint').ToInt64()-1
        if ($Launch -eq 'cold' -and ($paintMs -lt 0 -or $paintMs -ge 12000)) {
          throw "Cold animation missed the 12 s budget ($paintMs ms)"
        }
        if ($exercise -and $clock.ElapsedMilliseconds -ge 3000 -and !$followed) {
          throw 'Cold desktop did not follow during WebView startup'
        }
        Write-Output "PASS $Launch Cat overlay visible in $($clock.ElapsedMilliseconds) ms, created in $created ms"
        return
      }
    }
    Start-Sleep -Milliseconds 150
  }
  $stage = if ($null -eq $created) {'host not created'} elseif ([CatShellTest]::IsWindowVisible($h)) {"visible but no pet paint"} else {"host created after $created ms, still hidden"}
  if ($h -ne [IntPtr]::Zero) { Write-StartupTrace $h $Launch }
  throw "Timeout live overlay ($Launch, $stage, elapsed $($clock.ElapsedMilliseconds) ms)"
}
function Get-DesktopItem([string]$Name) {
  $coords=& $helper $Name
  if ($LASTEXITCODE) { throw "Explorer item query failed $LASTEXITCODE" }
  if ($coords) { return [int[]]($coords -split ' ') }
}
function Test-Item([string]$Name, [int]$Clicks, $Window) {
  $item=Get-DesktopItem $Name
  if (!$item) {throw 'Missing temporary item'}
  $x=$item[0]; $y=$item[1]
  if (![CatShellTest]::SetCursorPos($x,$y)) {throw 'Cursor positioning failed'}
  Start-Sleep -Milliseconds 350
  if ($Window -and ![CatShellTest]::IsWindowVisible($Window)) {throw 'Overlay disappeared during Explorer test'}
  [CatShellTest]::Click($list,$x,$y,$Clicks)
  if ($Clicks -eq 1) {
    Await-Test { $row=Get-DesktopItem $Name; $row -and $row[2] -eq 1 } 'select temporary item'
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
  $p=Start-Process -FilePath $exe -ArgumentList '--tray' -PassThru
  Write-Output "Started isolated Cat PID $($p.Id)"
  Wait-CatOverlay $p 'cold'
  Start-Sleep -Milliseconds 1100
  $panel=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat')
  if ([CatShellTest]::IsWindowVisible($panel)) {
    throw 'The tray-only start opened the home window'
  }
  $overlay=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
  Write-Output 'Checking Explorer hit tests with desktop overlay visible'
  foreach ($round in 1..3) {
    Test-Item $fileName 1 $overlay; Test-Item $folderName 1 $overlay
  }
  Write-Output 'PASS Explorer selected the file and folder three times with Cat'
  Start-Process -FilePath $exe -Wait
  Await-Test { [CatShellTest]::IsWindowVisible($panel) } 'open real home'
  Start-Sleep -Milliseconds 1600
  [CatShellTest]::ShowWindow($panel,6) | Out-Null
  Await-Test { [CatShellTest]::IsIconic($panel) } 'minimize home'
  Start-Sleep -Milliseconds 700
  Test-Item $fileName 1 $overlay; Test-Item $folderName 1 $overlay
  [CatShellTest]::PostMessage($panel,0x10,[IntPtr]::Zero,[IntPtr]::Zero) | Out-Null
  Await-Test { ![CatShellTest]::IsWindowVisible($panel) } 'close home'
  Write-Output 'PASS Explorer selection after opening and minimizing the home window'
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
  Start-Process $exe -ArgumentList '--quit' -Wait
  if (!$p.WaitForExit(8000)) {throw 'App quit failed'}
  # Verify a fresh process after WebView2 has written the profile. Neither
  # start may rely on an earlier overlay still being alive.
  $p=Start-Process -FilePath $exe -ArgumentList '--tray' -PassThru
  Wait-CatOverlay $p 'restart'
  if ([CatShellTest]::IsWindowVisible([CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat'))) {
    throw 'The tray-only restart opened the home window'
  }
  Start-Process $exe -ArgumentList '--quit' -Wait
  if (!$p.WaitForExit(8000)) {throw 'App restart quit failed'}
  # Distinguish the machine's first WebView use from initializing a new
  # profile. Exercise a normal (non-tray) launch in isolation as well.
  $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $env:RUNNER_TEMP "CatFresh-$token"
  $p=Start-Process -FilePath $exe -PassThru
  Wait-CatOverlay $p 'new-profile'
  $overlay=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
  Await-Test { [CatShellTest]::GetProp($overlay,'Cat.Start.home') -ne [IntPtr]::Zero } 'home script'
  Write-StartupTrace $overlay 'home-ready'
  if (!(Test-Path -LiteralPath $env:WEBVIEW2_USER_DATA_FOLDER)) {throw 'Profile was not isolated'}
  Start-Process $exe -ArgumentList '--quit' -Wait
  if (!$p.WaitForExit(8000)) {throw 'New profile quit failed'}
  # The diagnostic EXE never enters the portable folder or the installer.
  # Its first WebView controller request never receives a completion.
  $fixture=Join-Path $env:RUNNER_TEMP "CatStall-$token"
  Copy-Item -LiteralPath (Split-Path -Parent $exe) -Destination $fixture -Recurse
  $testExe=Join-Path $fixture 'Cat.exe'
  Copy-Item -LiteralPath .build/windows/BootTest.exe -Destination $testExe -Force
  $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $env:RUNNER_TEMP "CatRetry-$token"
  $p=Start-Process -FilePath $testExe -ArgumentList '--tray' -PassThru
  Wait-CatOverlay $p 'lost-reply'
  $overlay=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
  $retried=[CatShellTest]::GetProp($overlay,'Cat.Start.retry').ToInt64()-1
  $recovered=[CatShellTest]::GetProp($overlay,'Cat.Start.paint').ToInt64()-1
  if ($retried -lt 8900 -or $recovered -lt $retried -or $recovered -ge 12000) {throw 'Missing or late automatic recovery'}
  Test-Item $fileName 1 $overlay
  Test-Item $folderName 1 $overlay
  Write-Output "PASS missing first controller reply, retry at $retried ms, paint at $recovered ms, file and folder clicks"
  Start-Process $testExe -ArgumentList '--quit' -Wait
  if (!$p.WaitForExit(8000)) {throw 'Stalled boot fixture quit failed'}
  # Use the separate fault fixture with a new local profile, then prove
  # a restart uses the winning profile, without relying on a second rescue.
  $env:WEBVIEW2_USER_DATA_FOLDER=$null
  $env:CAT_BOOT_TEST_FOLDER=Join-Path $env:RUNNER_TEMP "CatFailover-$token"
  $p=Start-Process $testExe -ArgumentList '--tray' -PassThru
  Wait-CatOverlay $p 'fresh-failover'
  $overlay=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
  $rescued=[CatShellTest]::GetProp($overlay,'Cat.Start.rescue').ToInt64()-1
  $recovered=[CatShellTest]::GetProp($overlay,'Cat.Start.paint').ToInt64()-1
  $request=[CatShellTest]::GetProp($overlay,'Cat.Start.request').ToInt64()-1
  $environment=[CatShellTest]::GetProp($overlay,'Cat.Start.environment').ToInt64()-1
  $retry=[CatShellTest]::GetProp($overlay,'Cat.Start.retry').ToInt64()-1
  $accelerated=[CatShellTest]::GetProp($overlay,'Cat.Start.accelerated').ToInt64()-1
  if ($accelerated -ge 0 -and $accelerated-$request -lt 200) {throw 'Spurious early rescue'}
  # The host marks accelerated immediately before arming the timer,
  # after creating its composition device. Leave first-paint gates intact.
  $armed=if ($accelerated -ge 0) {$accelerated} else {$environment}
  $headStart=5000-18*[Math]::Clamp([long]($armed-$request-250),[long]0,[long]250)
  if ($request -lt 0 -or $environment -lt $request -or $retry -lt ($request+$headStart-160) -or $retry -gt ([Math]::Max($request+$headStart,$environment)+1500) -or
      $rescued -lt $retry -or $recovered -lt $rescued -or $recovered -ge 12000) {throw 'Cold profile rescue failed'}
  Test-Item $fileName 1 $overlay
  Test-Item $folderName 1 $overlay
  Start-Process $testExe -ArgumentList '--quit' -Wait
  if (!$p.WaitForExit(8000)) {throw 'Rescue fixture quit failed'}
  if (!(Test-Path -LiteralPath (Join-Path $env:CAT_BOOT_TEST_FOLDER 'Startup\Cat.active'))) {throw 'Missing selected profile'}
  $env:CAT_TEST_RESTART='1'
  $p=Start-Process $testExe -ArgumentList '--tray' -PassThru
  Wait-CatOverlay $p 'reused'
  $overlay=[CatShellTest]::FindWindow('Cat.Win32.Desktop','Cat Overlay')
  if ([CatShellTest]::GetProp($overlay,'Cat.Start.reused') -eq [IntPtr]::Zero -or
      [CatShellTest]::GetProp($overlay,'Cat.Start.retry') -ne [IntPtr]::Zero) {throw 'Selected profile not reused'}
  Start-Process $testExe -ArgumentList '--quit' -Wait
  if (!$p.WaitForExit(8000)) {throw 'Restart fixture quit failed'}
  Write-Output 'PASS independent first-run controller, click-through and reuse after restart'
} catch {
  if ($p -and !$p.HasExited) {
    $p.Refresh(); Write-Output "Cat window: $($p.MainWindowTitle)"
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($p.Id)" | Select-Object Name,ProcessId
  }
  Write-Output $_.ScriptStackTrace
  throw
} finally {
  if ($explorer) { $explorer.Quit() }
  if ($p -and !$p.HasExited) {
    Start-Process $exe -ArgumentList '--quit' -Wait
    if (!$p.WaitForExit(5000)) { $p.Kill() }
  }
  if (Test-Path -LiteralPath $file) {[IO.File]::Delete($file)}
  if (Test-Path -LiteralPath $folder) {[IO.Directory]::Delete($folder,$false)}
}
