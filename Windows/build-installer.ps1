# Run from a checkout with dist/Cat-Windows-x64.zip and Inno Setup 7 installed.
param([string]$Compiler = 'ISCC.exe')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $root '.build\installer'
$zip = Join-Path $root 'dist\Cat-Windows-x64.zip'
if (Test-Path -LiteralPath $stage) { throw "Use a clean staging directory: $stage" }
python -B "$root/Scripts/package_guard.py" windows $zip
if ($LASTEXITCODE) { throw 'Unexpected portable ZIP contents' }
Expand-Archive -LiteralPath $zip -DestinationPath $stage
$payload = Join-Path $stage 'Cat'
foreach ($file in 'Cat.exe', 'web\studio.html', 'WebView2Loader.dll', 'web\model.js', 'web\paws.js', 'Exit Cat.cmd') {
    if (!(Test-Path -LiteralPath (Join-Path $payload $file) -PathType Leaf)) { throw "Missing $file" }
}
if (Test-Path -LiteralPath "$payload\StallTest.exe") { throw 'Unexpected test binary' }

# Use the same build input as Cat.exe and the embedded studio icon.
Add-Type -AssemblyName System.Drawing
$icon = [Drawing.Bitmap]::new("$PSScriptRoot\icon.png")
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$writer = [IO.BinaryWriter]::new([IO.File]::Create("$stage\Cat.ico"))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    $images = foreach ($n in $sizes) {
        $scaled = [Drawing.Bitmap]::new($icon, $n, $n)
        $png = [IO.MemoryStream]::new()
        try {
            $scaled.Save($png, [Drawing.Imaging.ImageFormat]::Png)
            $writer.Write([byte]($n % 256))
            $writer.Write([byte]($n % 256))
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$png.Length)
            $writer.Write([uint32]$offset)
            $offset += $png.Length
            ,$png.ToArray()
        } finally { $png.Dispose(); $scaled.Dispose() }
    }
    foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
} finally { $writer.Dispose(); $icon.Dispose() }

python -B "$root/Scripts/package_guard.py" windows $zip $stage
if ($LASTEXITCODE) { throw 'Installer payload verification failed' }
& $Compiler "$PSScriptRoot\installer.iss"
if ($LASTEXITCODE -ne 0) { throw "Inno Setup exited with $LASTEXITCODE" }
Get-FileHash -Algorithm SHA256 -LiteralPath "$root\dist\Cat-Windows-x64-Setup.exe" | Format-List
