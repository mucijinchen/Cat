param(
    [Parameter(Mandatory, Position=0)][string]$Installer,
    [Parameter(Mandatory, Position=1)][string]$Payload
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitProcess -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or -not $env:RUNNER_TEMP) {
    throw 'This test requires a disposable, GitHub-hosted Windows x64 runner.'
}

$Installer = (Resolve-Path -LiteralPath $Installer).ProviderPath
$Payload = (Resolve-Path -LiteralPath $Payload).ProviderPath
$files = @(Get-ChildItem -LiteralPath $Payload -Recurse -File -Force)
if ($files.Count -ne 41) { throw "Expected 41 release files, found $($files.Count)" }
foreach ($name in 'CatCursor-LICENSE.txt', 'WebView2-LICENSE.txt', 'THIRD-PARTY.md') {
    if (-not (Test-Path -LiteralPath (Join-Path $Payload $name) -PathType Leaf)) { throw "Missing $name" }
}
$app = Join-Path $env:LOCALAPPDATA 'Programs\Cat'
$exe = Join-Path $app 'Cat.exe'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Cat.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Cat.lnk'
$uninstall = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\mucijinchen.Cat_is1'
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$silent = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-'

function Get-CatStartup($name = "Cat") {
    if (Test-Path -LiteralPath $run) { (Get-Item -LiteralPath $run).GetValue($name) }
}
foreach ($path in @($app, $menu, $desktop, $uninstall, $uninstall.Replace('HKCU:', 'HKLM:'))) {
    if (Test-Path -LiteralPath $path) { throw "Existing Cat installation or shortcut at $path" }
}
if ($null -ne (Get-CatStartup "mucijinchen.Cat") -or $null -ne (Get-CatStartup) -or (Get-Process -Name Cat -ErrorAction SilentlyContinue)) {
    throw 'Existing Cat startup value or process. Refusing to run.'
}

$work = Join-Path $env:RUNNER_TEMP ("Cat-Installer-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
$settings = Join-Path $env:LOCALAPPDATA 'Cat\WebView2'
$marker = Join-Path $settings ([guid]::NewGuid().ToString())
$own = '"' + $exe + '" --tray'
$other = '"' + (Join-Path $work 'Portable\Cat.exe') + '" --tray'

function Install-Cat {
    $setup = Start-Process -FilePath $Installer -ArgumentList $silent -PassThru -Wait
    if ($setup.ExitCode -ne 0) { throw "Setup failed ($($setup.ExitCode))" }
    $info = Get-ItemProperty -LiteralPath $uninstall
    if (-not $info.DisplayName -or -not $info.DisplayVersion -or -not $info.UninstallString) {
        throw 'Incomplete uninstall registration'
    }
    if ($info.DisplayVersion -ne (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion) {
        throw 'The installer version does not match Cat.exe'
    }
    if (!(Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath $desktop)) {
        throw 'Expected a Start Menu shortcut and no desktop shortcut'
    }
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($menu)
    if ($link.TargetPath -ne $exe) { throw 'Wrong shortcut target' }
    foreach ($file in $files) {
        $relative = [IO.Path]::GetRelativePath($Payload, $file.FullName)
        $installed = Join-Path $app $relative
        if ((Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash -ne
            (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
            throw "Payload mismatch in $relative"
        }
    }
    Write-Host "PASS installed $($info.DisplayVersion), shortcuts and all $($files.Count) SHA-256 checks"
}

function Uninstall-Cat {
    $tool = (Get-ItemPropertyValue -LiteralPath $uninstall -Name UninstallString).Trim('"')
    if ((Split-Path $tool -Parent) -ne $app -or (Split-Path $tool -Leaf) -notmatch '^unins\d+\.exe$') {
        throw "Unexpected uninstall command: $tool"
    }
    # Inno relaunches from a temporary copy. Wait for both the launcher and cleanup.
    $process = Start-Process -FilePath $tool -ArgumentList $silent -WorkingDirectory $work -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Uninstall failed ($($process.ExitCode))" }
    for ($i = 0; $i -lt 100 -and (Test-Path -LiteralPath $tool); $i++) { Start-Sleep -Milliseconds 100 }
    foreach ($path in @($uninstall, $app, $menu, $desktop)) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
    }
    if ((Get-Content -LiteralPath $marker -Raw) -cne 'retained') { throw 'Lost profile marker' }
}

Install-Cat
if ($null -ne (Get-CatStartup "mucijinchen.Cat") -or $null -ne (Get-CatStartup)) { throw 'Setup unexpectedly enabled login startup' }
$check = Start-Process -FilePath $exe -ArgumentList '--self-check' -WorkingDirectory $work -PassThru
if (!$check.WaitForExit(90000)) { $check.Kill(); throw 'Installed self-check timed out' }
$report = Get-Content -LiteralPath (Join-Path $work 'selfcheck.txt') -Raw
Write-Host $report
if ($check.ExitCode -ne 0 -or $report -cnotmatch '(?m)^PASS\r?$' -or $report -match '(?m)^FAIL') {
    throw 'Installed self-check failed'
}

$tray = Start-Process -FilePath $exe -ArgumentList '--tray' -WorkingDirectory $work -PassThru
try {
    if ($tray.WaitForExit(3000)) { throw 'Tray process exited at startup' }
    [Threading.Mutex]::OpenExisting('Cat.Win32.Desktop').Dispose()
    # Leave a non-runtime file missing to detect an attempted overwrite.
    $readme = Join-Path $app 'README.md'
    Remove-Item -LiteralPath $readme
    $blocked = Start-Process -FilePath $Installer -ArgumentList $silent -PassThru -Wait
    if ($blocked.ExitCode -eq 0 -or $tray.HasExited -or (Test-Path -LiteralPath $readme)) {
        throw 'Running instance did not block setup'
    }
    $quit = Start-Process -FilePath $exe -ArgumentList '--quit' -WorkingDirectory $work -PassThru -Wait
    if ($quit.ExitCode -ne 0 -or !$tray.WaitForExit(8000) -or $tray.ExitCode -ne 0) {
        throw 'Independent tray shutdown failed'
    }
    Write-Host 'PASS tray launch, running-instance block and independent quit'
} finally {
    if (!$tray.HasExited) { $tray.Kill() }
}

New-Item -Path $settings -ItemType Directory -Force | Out-Null
Set-Content -LiteralPath $marker -Value 'retained' -NoNewline
if (!(Test-Path -LiteralPath $run)) { New-Item -Path $run | Out-Null }
try {
    foreach ($value in @($own, $other)) {
        New-ItemProperty -LiteralPath $run -Name Cat -PropertyType String -Value $value | Out-Null
        New-ItemProperty -LiteralPath $run -Name 'mucijinchen.Cat' -PropertyType String -Value $value | Out-Null
        Install-Cat
        if ((Get-CatStartup "mucijinchen.Cat") -cne $value -or (Get-CatStartup) -cne $value) { throw 'Setup changed login startup' }
        Uninstall-Cat
        $expected = if ($value -eq $other) { $other } else { $null }
        if ((Get-CatStartup "mucijinchen.Cat") -cne $expected -or (Get-CatStartup) -cne $expected) { throw 'Uninstaller removed the wrong startup value or left its own' }
    }
    Write-Host 'PASS repair, profile retention and path-specific login cleanup'
} finally {
    if ((Get-CatStartup "mucijinchen.Cat") -cin @($own, $other)) { Remove-ItemProperty -LiteralPath $run -Name 'mucijinchen.Cat' }
    if ((Get-CatStartup) -cin @($own, $other)) { Remove-ItemProperty -LiteralPath $run -Name Cat }
    if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
}
