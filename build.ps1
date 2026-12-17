# MRIXTERM Production Build & Windows Installer Script
$ErrorActionPreference = "Stop"
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

$vcvars = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if (Test-Path $vcvars) {
    cmd.exe /c """$vcvars"" >nul && npx tauri build"
} else {
    npx tauri build
}
