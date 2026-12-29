@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "PY=app\runtime\python.exe"
set "SJ_OFFLINE="
set "SJ_NO_PAUSE="
for %%A in (%*) do (
  if /i "%%~A"=="--offline" set "SJ_OFFLINE=1"
  if /i "%%~A"=="--setup-only" set "SJ_NO_PAUSE=1"
)
if exist "%PY%" if exist "app\runtime\.sj-python-3.14.6" goto prepare
echo ShengJing - setting up private Python 3.14.6 for Windows x64...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue';" ^
  "if(-not [Environment]::Is64BitOperatingSystem){throw 'Windows x64 required'};" ^
  "$p=(Get-Content -LiteralPath 'scripts\dependencies.json' -Raw -Encoding UTF8 | ConvertFrom-Json).python;" ^
  "$null=New-Item -Type Directory -Force '.downloads'; $a=Join-Path '.downloads' $p.file;" ^
  "function Test-PythonArchive { if(-not (Test-Path -LiteralPath $a -PathType Leaf)){return $false};" ^
  "  $hash=[Security.Cryptography.SHA256]::Create(); $stream=[IO.File]::OpenRead((Resolve-Path -LiteralPath $a).Path);" ^
  "  try{return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','') -eq $p.sha256} finally{$stream.Dispose();$hash.Dispose()} };" ^
  "if(-not (Test-PythonArchive)){" ^
  "  if($env:SJ_OFFLINE){throw 'Offline cache needs .downloads\python.zip'};" ^
  "  [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;" ^
  "  Invoke-WebRequest -UseBasicParsing -Uri $p.url -OutFile $a -TimeoutSec 120;" ^
  "  if(-not (Test-PythonArchive)){throw 'Python SHA-256 check failed'}" ^
  "}; Add-Type -AssemblyName System.IO.Compression.FileSystem;" ^
  "$dir=(New-Item -Type Directory -Force 'app\runtime').FullName;" ^
  "$z=[IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $a).Path);" ^
  "try{foreach($f in $z.Entries){if($f.Name -ne $f.FullName){throw 'Unexpected archive entry'};" ^
  "  [IO.Compression.ZipFileExtensions]::ExtractToFile($f,(Join-Path $dir $f.Name),$true)}} finally{$z.Dispose()};" ^
  "Set-Content -LiteralPath 'app\runtime\python314._pth' -Encoding Ascii -Value @('python314.zip','.','..');" ^
  "Set-Content -LiteralPath 'app\runtime\.sj-python-3.14.6' -Encoding Ascii -Value $p.sha256"
if errorlevel 1 goto error
:prepare
"%PY%" -B -X utf8 -u scripts\prepare.py --windows --launch %*
if errorlevel 1 goto error
popd
exit /b 0
:error
echo Setup did not complete. Check the message above and README.md, then run Start.cmd again.
if not defined SJ_NO_PAUSE pause
popd
exit /b 1
