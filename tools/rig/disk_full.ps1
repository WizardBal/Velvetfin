param(
  [Parameter(Mandatory=$true)][string]$Archive,
  [ValidateSet('12.0','12.1','12.2','12.3')][string]$RuntimeMinor,
  [switch]$SmokeOnly,
  [string]$OutputDirectory = (Join-Path (Split-Path (Split-Path $PSScriptRoot)) '.test-results\disk-full')
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'disk_full_owned.ps1')
if($SmokeOnly -and -not $RuntimeMinor){throw 'SmokeOnly requires one RuntimeMinor.'}
$workspace=[IO.Path]::GetFullPath((Split-Path (Split-Path $PSScriptRoot)))
$archivePath=(Resolve-Path -LiteralPath $Archive).Path
$outputPath=[IO.Path]::GetFullPath($OutputDirectory)
$testResults=[IO.Path]::GetFullPath((Join-Path $workspace '.test-results'))
if(-not $outputPath.StartsWith($testResults+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Output must be a child of the workspace .test-results directory.'}
if(-not $archivePath.StartsWith($workspace+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Candidate ZIP must be inside the workspace.'}
Assert-SafeOutputPath $workspace $outputPath
if(-not $RuntimeMinor){
 $suite=Join-Path $outputPath ('suite-'+[Guid]::NewGuid().ToString('N'))
 Assert-SafeOutputPath $workspace $suite
 [IO.Directory]::CreateDirectory($suite)|Out-Null
 $sources=@('plugin/package/install-velvetfin.sh','tools/rig/disk_full.ps1','tools/rig/disk_full_owned.ps1','tools/rig/disk_full_identity.ps1','tools/rig/runtime-registry.json')
 $sources+=@(Get-ChildItem -LiteralPath (Join-Path $workspace 'tools') -Filter '*.py' -File -Recurse | ForEach-Object { $_.FullName.Substring($workspace.Length+1).Replace('\','/') })
 $sourceHashes=@{};foreach($source in $sources){$sourceHashes[$source]=(Get-FileHash -LiteralPath (Join-Path $workspace $source) -Algorithm SHA256).Hash.ToLowerInvariant()}
 $sourceHashes|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $suite 'source-hashes.json') -Encoding UTF8
 $failed=@()
 foreach($minor in @('12.0','12.1','12.2','12.3')){
  try { & $PSCommandPath -Archive $archivePath -OutputDirectory $suite -RuntimeMinor $minor }
  catch { $failed+=@{runtime=$minor;error=$_.ToString()} }
 }
 $failed|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $suite 'failures.json') -Encoding UTF8
 & (Get-Command python.exe).Source (Join-Path $workspace 'tools\disk_full_evidence.py') --suite $suite --zip $archivePath
 if($LASTEXITCODE -ne 0){$failed+=@{runtime='qualification';error='Independent raw qualification failed'}}
 if($failed.Count){throw 'One or more required disk-full runtime cases failed; see retained failures.json.'}
 return
}
$admin=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if(-not $admin){throw 'This confined VHD test requires Windows administrator elevation; no disk was created or attached.'}
$runPath=Join-Path $outputPath ([DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8))
Assert-SafeOutputPath $workspace $runPath
[IO.Directory]::CreateDirectory($runPath)|Out-Null
$vhdPath=Join-Path $runPath 'velvetfin-test-only.vhd'
if(Test-Path -LiteralPath $vhdPath){throw 'Refusing to replace an existing virtual disk.'}
$letter=([char[]]([char]'R'..[char]'Z')|Where-Object {-not(Get-PSDrive -Name ([string]$_) -ErrorAction SilentlyContinue)}|Select-Object -Last 1)
if(-not $letter){throw 'No unused test drive letter is available.'}
function Invoke-DiskPart([string[]]$Commands,[string]$Name){
 $file=Join-Path $runPath ($Name+'.txt');[IO.File]::WriteAllLines($file,$Commands,[Text.UTF8Encoding]::new($false))
 $output=& "$env:SystemRoot\System32\diskpart.exe" /s $file 2>&1
 $output|Out-File -LiteralPath (Join-Path $runPath ($Name+'.log')) -Encoding utf8
 if($LASTEXITCODE -ne 0){throw "DiskPart failed during $Name; see its retained log."}
}
if($SmokeOnly){
 Assert-SafeOutputPath $workspace $runPath
 Invoke-OwnedSmokeWorkflow $vhdPath $runPath $letter $RuntimeMinor $PSCommandPath (Join-Path $PSScriptRoot 'disk_full_owned.ps1') | Out-Null
 Write-Output "VHD smoke verified. Receipt: $runPath"
 return
}
$attached=$false
$primary=$null
try {
 Assert-SafeOutputPath $workspace $runPath
 # Treat the VHD as possibly attached even if DiskPart reports an error after
 # attaching it: the finally block must still attempt to detach our exact file.
 $attached=$true
 Invoke-DiskPart @("create vdisk file=`"$vhdPath`" maximum=64 type=fixed","select vdisk file=`"$vhdPath`"","attach vdisk") 'create-attach'
 $binding=New-OwnedBinding $vhdPath $letter $runPath
 $driveRoot=([string]$letter)+':\'
 $configPath=Join-Path $driveRoot 'velvetfin-config'
 $volume=Assert-OwnedVolume $binding
 $imageCheck=Get-DiskImage -ImagePath $vhdPath
 $bindingReceipt=Get-BindingReceipt $binding
 Invoke-OwnedPhase $binding $runPath 'create-config' { Invoke-OwnedWrite $binding { [IO.Directory]::CreateDirectory($configPath)|Out-Null } }
 @{runtime=$RuntimeMinor;imagePath=$vhdPath;attached=$imageCheck.Attached;driveLetter=[string]$letter;fileSystem=$volume.FileSystem;sizeBytes=$volume.Size;volumeSerial=$volume.UniqueId;candidateSha256=(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash;binding=$bindingReceipt}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $runPath 'vhd-proof.json') -Encoding UTF8
 $python=(Get-Command python.exe).Source
 Invoke-OwnedPhase $binding $runPath 'prepare' { & $python (Join-Path $PSScriptRoot 'disk_full_install.py') --prepare --runtime-minor $RuntimeMinor --config $configPath --zip $archivePath --output $runPath }
 if($LASTEXITCODE -ne 0){throw 'Preparing the old plugin/configuration baseline failed.'}
 Invoke-OwnedPhase $binding $runPath 'baseline-native' { & $python (Join-Path $PSScriptRoot 'disk_full_install.py') --baseline-native --runtime-minor $RuntimeMinor --config $configPath --zip $archivePath --output $runPath }
 if($LASTEXITCODE -ne 0){throw 'Baseline native startup failed.'}
 Copy-Item -LiteralPath $configPath -Destination (Join-Path $runPath 'baseline-copy') -Recurse
 Copy-Item -LiteralPath (Join-Path $runPath 'native-data\config') -Destination (Join-Path $runPath 'baseline-native-config') -Recurse
 $filler=Join-Path $driveRoot 'velvetfin-owned-filler.bin'
 Invoke-OwnedPhase $binding $runPath 'fill' {
  $stream=[IO.File]::Open($filler,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {
   $failure=Fill-OwnedVolume $binding $stream 131072
   @{hresult=$failure.hresult;win32Code=$failure.win32Code;firstHresult=$failure.firstHresult;firstWin32Code=$failure.firstWin32Code;path=$filler}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $runPath 'failed-write.json') -Encoding UTF8
  } finally {$stream.Dispose()}
 }
 $freeBefore=(Assert-OwnedVolume $binding).SizeRemaining
 if($freeBefore -gt 131072){throw 'The bounded virtual disk did not reach the intended full state.'}
 $phaseFailures=@()
 Invoke-OwnedPhase $binding $runPath 'expect-full' { & $python (Join-Path $PSScriptRoot 'disk_full_install.py') --expect-full --runtime-minor $RuntimeMinor --config $configPath --zip $archivePath --output $runPath }
 if($LASTEXITCODE -ne 0){$phaseFailures+='The actual installer did not preserve the old plugin/settings under real disk exhaustion.'}
 Invoke-OwnedPhase $binding $runPath 'exhausted-native' { & $python (Join-Path $PSScriptRoot 'disk_full_install.py') --exhausted-native --runtime-minor $RuntimeMinor --config $configPath --zip $archivePath --output $runPath }
 if($LASTEXITCODE -ne 0){$phaseFailures+='Exhausted native startup failed.'}
 Copy-Item -LiteralPath $configPath -Destination (Join-Path $runPath 'exhausted-copy') -Recurse
 Copy-Item -LiteralPath (Join-Path $runPath 'native-data\config') -Destination (Join-Path $runPath 'exhausted-native-config') -Recurse
 if([IO.Path]::GetFullPath($filler) -ne (Join-Path $driveRoot 'velvetfin-owned-filler.bin')){throw 'Filler path changed; refusing deletion.'}
 Invoke-OwnedPhase $binding $runPath 'delete-filler' { Invoke-OwnedWrite $binding { Remove-Item -LiteralPath $filler -Force } }
 Invoke-OwnedPhase $binding $runPath 'retry' { & $python (Join-Path $PSScriptRoot 'disk_full_install.py') --retry --runtime-minor $RuntimeMinor --config $configPath --zip $archivePath --output $runPath }
 if($LASTEXITCODE -ne 0){$phaseFailures+='Installer retry failed after space was restored.'}
 Invoke-OwnedPhase $binding $runPath 'recovered-native' { & $python (Join-Path $PSScriptRoot 'disk_full_install.py') --recovered-native --runtime-minor $RuntimeMinor --config $configPath --zip $archivePath --output $runPath }
 if($LASTEXITCODE -ne 0){$phaseFailures+='Recovered native startup failed.'}
 Copy-Item -LiteralPath $configPath -Destination (Join-Path $runPath 'recovered-copy') -Recurse
 Copy-Item -LiteralPath (Join-Path $runPath 'native-data\config') -Destination (Join-Path $runPath 'recovered-native-config') -Recurse
 $phaseFailures|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $runPath 'phase-failures.json') -Encoding UTF8
 if($phaseFailures.Count){throw 'One or more phases failed; see phase-failures.json.'}
} catch { $primary=$_ } finally {
 Complete-OwnedDetach $vhdPath $runPath $attached $primary
}
Write-Output "Disk-full recovery verified. Receipt: $runPath"


