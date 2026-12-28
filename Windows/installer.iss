; Package the verified portable release without changing the application files.
#define Payload "..\.build\installer\Cat"
#define CatVersion GetStringFileInfo(Payload + "\Cat.exe", "ProductVersion")

[Setup]
AppId=mucijinchen.Cat
AppName=Cat
AppVersion={#CatVersion}
AppPublisher=mucijinchen
AppPublisherURL=https://github.com/mucijinchen/Cat
AppUpdatesURL=https://github.com/mucijinchen/Cat/releases
VersionInfoVersion={#CatVersion}
VersionInfoDescription=Cat Setup
OutputDir=..\dist
OutputBaseFilename=Cat-Windows-x64-Setup
SetupIconFile=..\.build\installer\Cat.ico
SetupArchitecture=x64
MinVersion=10.0
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Cat
DisableDirPage=yes
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\Cat.exe
AppMutex=Cat.Win32.Desktop,Cat.Win32.Check
SetupMutex=mucijinchen.Cat.Setup
CloseApplications=no
RestartApplications=no
WizardStyle=modern dynamic
Compression=lzma2
SolidCompression=yes

[Languages]
Name: "zhcn"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Messages]
zhcn.SetupAppRunningError=%1 正在运行。请右击任务栏通知区域的猫图标，选择「退出 Cat」，再点击「确定」继续安装。
zhcn.UninstallAppRunningError=%1 正在运行。请右击任务栏通知区域的猫图标，选择「退出 Cat」，再点击「确定」继续卸载。

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{userprograms}\Cat"; Filename: "{app}\Cat.exe"; WorkingDir: "{app}"
Name: "{userdesktop}\Cat"; Filename: "{app}\Cat.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Cat.exe"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,Cat}"; Flags: postinstall nowait skipifsilent

[Code]
const
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';

procedure RemoveOwnLogin(Name: String);
var
  Command: String;
begin
  if RegQueryStringValue(HKCU, RunKey, Name, Command) then
    if CompareText(Command, ExpandConstant('"{app}\Cat.exe" --tray')) = 0 then
      RegDeleteValue(HKCU, RunKey, Name);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then begin
    RemoveOwnLogin('mucijinchen.Cat');
    RemoveOwnLogin('Cat');
  end;
end;
