# DRAFT ONLY: dot-source from disk_full.ps1. Not executed or qualified.
function Assert-SafeOutputPath([string]$Workspace, [string]$Output) {
  $root = [IO.Path]::GetFullPath($Workspace).TrimEnd('\')
  $path = [IO.Path]::GetFullPath($Output).TrimEnd('\')
  $allowed = Join-Path $root '.test-results'
  if (-not $path.StartsWith($allowed + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be beneath .test-results.' }
  # Check from the volume root, including ancestors above the workspace.
  $current = [IO.Path]::GetPathRoot($path).TrimEnd('\') + '\'
  $parts = $path.Substring($current.Length).Split('\')
  foreach ($component in @('') + $parts) {
    if ($component) { $current = Join-Path $current $component }
    if (Test-Path -LiteralPath $current) {
      $item = Get-Item -LiteralPath $current -Force
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Reparse point in output ancestry: $current" }
      if (-not $item.PSIsContainer) { throw "Output ancestor is not a directory: $current" }
    }
  }
}
function Write-OwnedChunk($Stream, [int]$Size) {
  $chunk=[byte[]]::new($Size)
  $Stream.Write($chunk,0,$chunk.Length)
  $Stream.Flush()
}
function Fill-OwnedVolume($Binding, $Stream, [long]$Threshold) {
  if($Threshold -ne 131072){throw 'Unexpected filler free-space threshold.'}
  $first=$null; $last=$null; $size=1MB; $iterations=0
  while($true){
    if(++$iterations -gt 4096){throw 'Filler iteration limit reached.'}
    $before=[long](Assert-OwnedVolume $Binding).SizeRemaining
    Assert-OwnedRootBinding $Binding | Out-Null
    $writeError=$null
    try { Write-OwnedChunk $Stream $size }
    catch [System.IO.IOException] { $writeError=$_ }
    if(-not $writeError){
      $after=[long](Assert-OwnedVolume $Binding).SizeRemaining
      if($after -ge $before){throw 'Filler made no free-space progress.'}
      if($first -and $before -le $Threshold){throw 'Expected final disk-full write succeeded unexpectedly.'}
    } else {
      $code=$writeError.Exception.HResult -band 0xffff
      if($code -notin @(39,112)){throw $writeError}
      if(-not $first){$first=$writeError.Exception.HResult}
      $last=$writeError.Exception.HResult
      # A failed write may have partially extended the file; append at EOF.
      $null=$Stream.Seek(0,[IO.SeekOrigin]::End)
      $remaining=[long](Assert-OwnedVolume $Binding).SizeRemaining
      if($remaining -le $Threshold){return @{hresult=$last;win32Code=($last -band 0xffff);firstHresult=$first;firstWin32Code=($first -band 0xffff)}}
      if($size -le 4096){throw 'Disk-full occurred above the threshold at minimum filler size.'}
      $size=[Math]::Max(4096,[int]($size / 2))
    }
  }
}
function Get-One($Items, [string]$Name) {
  $a = @($Items)
  if ($a.Count -ne 1 -or $null -eq $a[0]) { throw "Expected exactly one $Name; found $($a.Count)." }
  return $a[0]
}
function Get-OwnedDisk([string]$ImagePath) {
  $expected = [IO.Path]::GetFullPath($ImagePath)
  $image = Get-One @(Get-DiskImage -ImagePath $expected -ErrorAction Stop) 'image'
  if (-not $image.Attached -or -not [string]::Equals([IO.Path]::GetFullPath($image.ImagePath), $expected, [StringComparison]::OrdinalIgnoreCase)) { throw 'Attached image path mismatch.' }
  $disk = Get-One @($image | Get-Disk -ErrorAction Stop) 'disk'
  if ($disk.BusType.ToString() -notin @('File Backed Virtual','FileBackedVirtual') -or $disk.Size -ne 64MB -or -not $disk.UniqueId) { throw 'Disk identity or size mismatch.' }
  return @{ Image=$image; Disk=$disk }
}
function Assert-OwnedVolume($Binding) {
  $pair = Get-OwnedDisk $Binding.ImagePath
  $disk = $pair.Disk
  if ($disk.Number -ne $Binding.DiskNumber -or $disk.UniqueId -ne $Binding.DiskUniqueId) { throw 'Disk identity changed.' }
  $partition = Get-One @(Get-Partition -DriveLetter $Binding.DriveLetter -ErrorAction Stop) 'partition'
  if ($partition.DiskNumber -ne $Binding.DiskNumber -or $partition.PartitionNumber -ne $Binding.PartitionNumber -or $partition.Offset -ne $Binding.PartitionOffset -or $partition.Size -ne $Binding.PartitionSize) { throw 'Partition identity changed.' }
  $volume = Get-One @(Get-Volume -Partition $partition -ErrorAction Stop) 'volume'
  if ($volume.DriveLetter -ne $Binding.DriveLetter -or $volume.UniqueId -ne $Binding.VolumeUniqueId -or $volume.FileSystem -ne 'NTFS' -or $volume.FileSystemLabel -ne 'VelvetfinRigOnly' -or $volume.Size -ne $Binding.VolumeSize -or $volume.Size -gt 64MB) { throw 'Volume identity changed.' }
  return $volume
}
function Get-OwnedSetupClock { return [long]([Diagnostics.Stopwatch]::GetTimestamp() * 1000 / [Diagnostics.Stopwatch]::Frequency) }
function Wait-OwnedSetupTick { Start-Sleep -Milliseconds 250 }
function Wait-OwnedSetupStable([string]$ImagePath,[char]$Letter,$OriginalDisk,$OriginalPartition,[string]$RunPath,[string]$FormatStartedUtc,[string]$FormatEndedUtc) {
  $observations=[Collections.Generic.List[object]]::new();$start=Get-OwnedSetupClock;$expectedGuid=$null;$stableKey=$null;$stableSince=$null;$stableReads=0;$primary=$null
  try {
    while($true) {
      $now=Get-OwnedSetupClock;$elapsed=$now-$start
      if($elapsed -ge 15000){$observations.Add(@{timestampUtc=[DateTime]::UtcNow.ToString('o');elapsedMs=$elapsed;status='deadline'});throw 'Owned volume setup did not become stable within 15 seconds.'}
      $sample=@{timestampUtc=[DateTime]::UtcNow.ToString('o');elapsedMs=$elapsed;completedTimestampUtc=$null;completedElapsedMs=$null;status='checking';disk=$null;partition=$null;volume=$null;roots=$null;error=$null}
      $observations.Add($sample)
      try {
        $pair=Get-OwnedDisk $ImagePath;$disk=$pair.Disk
        $sample.disk=@{number=$disk.Number;uniqueId=$disk.UniqueId;size=$disk.Size;busType=$disk.BusType.ToString()}
        if($disk.Number -ne $OriginalDisk.Number -or $disk.UniqueId -ne $OriginalDisk.UniqueId){throw 'Owned setup disk identity changed.'}
        $partition=Get-One @(Get-Partition -DriveLetter $Letter -ErrorAction Stop) 'setup partition'
        $sample.partition=@{diskNumber=$partition.DiskNumber;partitionNumber=$partition.PartitionNumber;offset=$partition.Offset;size=$partition.Size}
        if($partition.DiskNumber -ne $OriginalPartition.DiskNumber -or $partition.PartitionNumber -ne $OriginalPartition.PartitionNumber -or $partition.Offset -ne $OriginalPartition.Offset -or $partition.Size -ne $OriginalPartition.Size){throw 'Owned setup partition identity changed.'}
        $volumes=@(Get-Volume -Partition $partition -ErrorAction Stop)
        if($volumes.Count -eq 0){$sample.status='volume-not-ready';$stableKey=$null;$stableSince=$null;$stableReads=0;Wait-OwnedSetupTick;continue}
        $volume=Get-One $volumes 'setup volume'
        $sample.volume=@{uniqueId=$volume.UniqueId;driveLetter=[string]$volume.DriveLetter;fileSystem=$volume.FileSystem;label=$volume.FileSystemLabel;size=$volume.Size}
        if(-not $volume.UniqueId -or $volume.DriveLetter -ne $Letter -or $volume.FileSystem -ne 'NTFS' -or $volume.FileSystemLabel -ne 'VelvetfinRigOnly' -or $volume.Size -le 0 -or $volume.Size -gt 64MB){throw 'Owned setup volume identity mismatch.'}
        if(-not $expectedGuid){$expectedGuid=$volume.UniqueId}elseif($volume.UniqueId -ne $expectedGuid){throw 'Owned setup volume GUID changed.'}
        $candidate=@{ImagePath=[IO.Path]::GetFullPath($ImagePath);DiskNumber=$disk.Number;DiskUniqueId=$disk.UniqueId;PartitionNumber=$partition.PartitionNumber;PartitionOffset=$partition.Offset;PartitionSize=$partition.Size;DriveLetter=$Letter;VolumeUniqueId=$volume.UniqueId;VolumeSize=$volume.Size}
        try {$roots=Assert-OwnedRootBinding $candidate -AllowUnpinned}
        catch [ComponentModel.Win32Exception] {
          if($_.Exception.NativeErrorCode -notin @(2,3,21)){throw}
          $sample.status='root-not-ready';$sample.error=$_.ToString();$stableKey=$null;$stableSince=$null;$stableReads=0;Wait-OwnedSetupTick;continue
        }
        $sample.roots=$roots
        if(-not $roots.guid.volumeSerial -or -not $roots.guid.fileId){throw 'Owned setup root identity is incomplete.'}
        $completed=Get-OwnedSetupClock
        $sample.completedTimestampUtc=[DateTime]::UtcNow.ToString('o');$sample.completedElapsedMs=$completed-$start
        if(($completed-$start) -ge 15000){$sample.status='deadline';throw 'Owned volume setup did not become stable within 15 seconds.'}
        $key=(@($disk.Number,$disk.UniqueId,$disk.Size,$disk.BusType.ToString(),$partition.DiskNumber,$partition.PartitionNumber,$partition.Offset,$partition.Size,$volume.UniqueId,[string]$volume.DriveLetter,$volume.FileSystem,$volume.FileSystemLabel,$volume.Size,$roots.guid.volumeSerial,$roots.guid.fileId) -join '|')
        if($key -cne $stableKey){$stableKey=$key;$stableSince=$completed;$stableReads=1}else{$stableReads++}
        $sample.status='observed';$sample.stableReads=$stableReads;$sample.stableMs=$completed-$stableSince
        if($stableReads -ge 3 -and ($completed-$stableSince) -ge 2000){$candidate.RootVolumeSerial=$roots.guid.volumeSerial;$candidate.RootFileId=$roots.guid.fileId;return $candidate}
      } catch {$sample.status='error';$sample.error=$_.ToString();throw}
      Wait-OwnedSetupTick
    }
  } catch {$primary=$_;throw}
  finally {
    if($RunPath){
      try {@{formatStartedUtc=$FormatStartedUtc;formatEndedUtc=$FormatEndedUtc;observations=@($observations.ToArray());primaryError=if($primary){$primary.ToString()}else{$null}}|ConvertTo-Json -Depth 10|Set-Content -LiteralPath (Join-Path $RunPath 'setup-readiness.json') -Encoding UTF8}
      catch {if(-not $primary){throw};Write-Warning "Setup readiness evidence also failed: $_"}
    }
  }
}
function New-OwnedBinding([string]$ImagePath, [char]$Letter,[string]$RunPath) {
  $pair = Get-OwnedDisk $ImagePath
  $disk = $pair.Disk
  if ($disk.PartitionStyle -ne 'RAW') { throw 'New owned disk is not RAW.' }
  Initialize-Disk -InputObject $disk -PartitionStyle MBR -ErrorAction Stop | Out-Null
  $pair = Get-OwnedDisk $ImagePath
  if ($pair.Disk.Number -ne $disk.Number -or $pair.Disk.UniqueId -ne $disk.UniqueId) { throw 'Disk identity changed during initialization.' }
  $partition = Get-One @(New-Partition -InputObject $pair.Disk -UseMaximumSize -DriveLetter $Letter -ErrorAction Stop) 'new partition'
  if ($partition.DiskNumber -ne $disk.Number) { throw 'New partition belongs to another disk.' }
  $check = Get-OwnedDisk $ImagePath
  $mounted = Get-One @(Get-Partition -DriveLetter $Letter -ErrorAction Stop) 'partition before format'
  if ($check.Disk.Number -ne $disk.Number -or $check.Disk.UniqueId -ne $disk.UniqueId -or $mounted.DiskNumber -ne $partition.DiskNumber -or $mounted.PartitionNumber -ne $partition.PartitionNumber -or $mounted.Offset -ne $partition.Offset -or $mounted.Size -ne $partition.Size) { throw 'Partition binding changed before format.' }
  $formatStarted=[DateTime]::UtcNow.ToString('o')
  Format-Volume -Partition $partition -FileSystem NTFS -NewFileSystemLabel 'VelvetfinRigOnly' -Confirm:$false -Force -ErrorAction Stop | Out-Null
  $formatEnded=[DateTime]::UtcNow.ToString('o')
  $binding=Wait-OwnedSetupStable $ImagePath $Letter $disk $partition $RunPath $formatStarted $formatEnded
  Assert-OwnedVolume $binding | Out-Null
  Assert-OwnedRootBinding $binding | Out-Null
  return $binding
}
function Invoke-OwnedWrite($Binding, [scriptblock]$Action) {
  Assert-OwnedVolume $Binding | Out-Null
  Assert-OwnedRootBinding $Binding | Out-Null
  & $Action
}
function Get-OwnedRootIdentity([string]$Path) {
  if(-not ('DiskFullReadHandle' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
public static class DiskFullReadHandle {
 [StructLayout(LayoutKind.Sequential)] public struct Info { public uint attr,c1,c2,a1,a2,w1,w2,serial,sizeHigh,sizeLow,links,indexHigh,indexLow; }
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr sec,uint disposition,uint flags,IntPtr template);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool GetFileInformationByHandle(SafeFileHandle handle,out Info info);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern uint GetFinalPathNameByHandle(SafeFileHandle handle,StringBuilder path,uint size,uint flags);
}
'@
  }
  $handle=[DiskFullReadHandle]::CreateFile($Path,0x80,7,[IntPtr]::Zero,3,0x02000000,[IntPtr]::Zero)
  if($handle.IsInvalid){$code=[Runtime.InteropServices.Marshal]::GetLastWin32Error();$handle.Dispose();throw [ComponentModel.Win32Exception]::new($code,"Root handle open failed: $Path")}
  try {
    $info=[DiskFullReadHandle+Info]::new()
    if(-not [DiskFullReadHandle]::GetFileInformationByHandle($handle,[ref]$info)){throw "Root handle identity failed ($([Runtime.InteropServices.Marshal]::GetLastWin32Error())): $Path"}
    $buffer=[Text.StringBuilder]::new(32768);$n=[DiskFullReadHandle]::GetFinalPathNameByHandle($handle,$buffer,[uint32]$buffer.Capacity,1)
    if(-not $n -or $n -ge $buffer.Capacity){throw "Root GUID path failed ($([Runtime.InteropServices.Marshal]::GetLastWin32Error())): $Path"}
    return @{finalGuidPath=$buffer.ToString();volumeSerial=('{0:x8}' -f $info.serial);fileId=('{0:x8}{1:x8}' -f $info.indexHigh,$info.indexLow)}
  } finally {$handle.Dispose()}
}
function Assert-OwnedRootBinding($Binding,[switch]$AllowUnpinned) {
  $guid=[string]$Binding.VolumeUniqueId
  if($guid -notmatch '^\\\\\?\\Volume\{[0-9a-fA-F-]+\}\\$' -or [string]$Binding.DriveLetter -notmatch '^[A-Z]$'){throw 'Owned root binding is invalid.'}
  $letter=Get-OwnedRootIdentity (([string]$Binding.DriveLetter)+':\')
  $volume=Get-OwnedRootIdentity $guid
  if(-not $letter.finalGuidPath -or -not $volume.finalGuidPath -or -not $letter.volumeSerial -or -not $volume.volumeSerial -or -not $letter.fileId -or -not $volume.fileId -or -not [string]::Equals($letter.finalGuidPath.TrimEnd('\'),$guid.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase) -or -not [string]::Equals($volume.finalGuidPath.TrimEnd('\'),$guid.TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase) -or $letter.volumeSerial -ne $volume.volumeSerial -or $letter.fileId -ne $volume.fileId){$detail=@{expected=$guid;letter=$letter;volume=$volume}|ConvertTo-Json -Compress -Depth 4;throw "Owned root handle identity mismatch: $detail"}
  if(-not $AllowUnpinned -and (-not $Binding.RootVolumeSerial -or -not $Binding.RootFileId -or $volume.volumeSerial -ne $Binding.RootVolumeSerial -or $volume.fileId -ne $Binding.RootFileId)){throw "Owned root serial or file ID differs from pinned identity: expected serial=$($Binding.RootVolumeSerial), fileId=$($Binding.RootFileId); observed serial=$($volume.volumeSerial), fileId=$($volume.fileId)."}
  return @{letter=$letter;guid=$volume}
}
function Assert-OwnedPreparedBinding($Binding,[string]$RunPath,$Roots,$Record) {
  $prepared=Get-Content -LiteralPath (Join-Path $RunPath 'path-observation-prepare.json') -Raw -ErrorAction Stop | ConvertFrom-Json
  if(-not $prepared.after -or -not $prepared.after.files){throw 'Prepared child file observations are missing.'}
  $base=([string]$Binding.DriveLetter)+':\velvetfin-config'
  $paths=@{config=$base;plugins=($base+'\plugins');oldDll=($base+'\plugins\Velvetfin_1.2.0.19\Jellyfin.Plugin.Velvetfin.dll');settings=($base+'\plugins\configurations\Jellyfin.Plugin.Velvetfin.xml')}
  $Record.prepared=@{}
  foreach($name in @('config','plugins','oldDll','settings')) {
    $item=@{path=$paths[$name];identity=$null;sha256=$null;error=$null};$Record.prepared[$name]=$item
    try {
      $child=$prepared.after.files.$name
      if(-not $child -or -not $child.volumeSerial -or -not $child.fileId){throw "Prepared child identity missing: $name"}
      $item.identity=Get-OwnedRootIdentity $paths[$name]
      $guid=[string]$Binding.VolumeUniqueId
      if(-not $item.identity.finalGuidPath -or -not $item.identity.finalGuidPath.StartsWith($guid,[StringComparison]::OrdinalIgnoreCase) -or $item.identity.volumeSerial -ne $Roots.guid.volumeSerial -or $item.identity.volumeSerial -ne $child.volumeSerial -or $item.identity.fileId -ne $child.fileId){throw "Prepared parent/child identity mismatch: $name"}
      if($name -in @('oldDll','settings')) {
        if(-not $child.sha256){throw "Prepared child hash missing: $name"}
        $item.sha256=(Get-FileHash -LiteralPath $paths[$name] -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
        if($item.sha256 -ne $child.sha256.ToLowerInvariant()){throw "Prepared parent/child hash mismatch: $name"}
      }
    } catch {$item.error=$_.ToString();throw}
  }
}
function Invoke-OwnedPhase($Binding,[string]$RunPath,[string]$Name,[scriptblock]$Action) {
  $observation=@{phase=$Name;before=$null;after=$null;prepared=$null;primaryError=$null;observationError=$null}
  $primary=$null;$observeError=$null
  try {
    Assert-OwnedVolume $Binding | Out-Null
    $observation.before=Assert-OwnedRootBinding $Binding
    if($Name -eq 'baseline-native'){Assert-OwnedPreparedBinding $Binding $RunPath $observation.before $observation}
    & $Action
  } catch {$primary=$_;$observation.primaryError=$_.ToString()}
  finally {
    try {
      Assert-OwnedVolume $Binding | Out-Null;$observation.after=Assert-OwnedRootBinding $Binding
      if($observation.before -and ($observation.before.guid.volumeSerial -ne $observation.after.guid.volumeSerial -or $observation.before.guid.fileId -ne $observation.after.guid.fileId)){throw 'Owned root serial or file ID changed during phase.'}
    } catch {$observeError=$_;$observation.observationError=$_.ToString()}
    try {$observation|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $RunPath ('root-observation-'+$Name+'.json')) -Encoding UTF8} catch {if(-not $observeError){$observeError=$_}}
  }
  if($primary){if($observeError){Write-Warning "Phase observation also failed: $observeError"};throw $primary}
  if($observeError){throw $observeError}
}
function Write-SmokeBytes([string]$Path, [byte[]]$Bytes) {
  $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $stream.Write($Bytes,0,$Bytes.Length) } finally { $stream.Dispose() }
}
function Read-SmokeBytes([string]$Path) { return ,([IO.File]::ReadAllBytes($Path)) }
function Invoke-SmokeMarker($Binding, [string]$MarkerPath) {
  $bytes=[Text.Encoding]::UTF8.GetBytes('owned VHD smoke')
  Invoke-OwnedWrite $Binding {
    Write-SmokeBytes $MarkerPath $bytes
  }
  Assert-OwnedVolume $Binding | Out-Null
  $readback=Read-SmokeBytes $MarkerPath
  if ($readback.Length -ne $bytes.Length -or [Convert]::ToBase64String($readback) -ne [Convert]::ToBase64String($bytes)) { throw 'Smoke marker readback mismatch.' }
  $sha=[Security.Cryptography.SHA256]::Create()
  try { $hash=([BitConverter]::ToString($sha.ComputeHash($readback))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
  return @{path=$MarkerPath;byteLength=$readback.Length;sha256=$hash;readbackSuccess=$true}
}
function Get-BindingReceipt($Binding) {
  $volume=Assert-OwnedVolume $Binding
  $pair=Get-OwnedDisk $Binding.ImagePath
  return @{imagePath=$Binding.ImagePath;diskNumber=$Binding.DiskNumber;diskUniqueId=$Binding.DiskUniqueId;diskSizeBytes=$pair.Disk.Size;diskBusType=$pair.Disk.BusType.ToString();partitionNumber=$Binding.PartitionNumber;partitionOffset=$Binding.PartitionOffset;partitionSize=$Binding.PartitionSize;driveLetter=[string]$Binding.DriveLetter;volumeUniqueId=$Binding.VolumeUniqueId;fileSystem=$volume.FileSystem;volumeSizeBytes=$Binding.VolumeSize;volumeLabel=$volume.FileSystemLabel;rootVolumeSerial=$Binding.RootVolumeSerial;rootFileId=$Binding.RootFileId}
}
function Invoke-OwnedSmokeWorkflow([string]$ImagePath, [string]$RunPath, [char]$Letter, [string]$Runtime, [string]$MainPath, [string]$HelperPath) {
  $receipt=@{passed=$false;runtime=$Runtime;imagePath=$ImagePath;binding=$null;marker=$null;primaryError=$null;cleanupError=$null;mainSha256=(Get-FileHash -LiteralPath $MainPath -Algorithm SHA256).Hash.ToLowerInvariant();helperSha256=(Get-FileHash -LiteralPath $HelperPath -Algorithm SHA256).Hash.ToLowerInvariant()}
  $primary=$null; $finalError=$null; $attached=$false
  try {
    $attached=$true
    Invoke-DiskPart @("create vdisk file=`"$ImagePath`" maximum=64 type=fixed","select vdisk file=`"$ImagePath`"",'attach vdisk') 'create-attach'
    $binding=New-OwnedBinding $ImagePath $Letter $RunPath
    $receipt.binding=Get-BindingReceipt $binding
    $receipt.marker=Invoke-SmokeMarker $binding (([string]$Letter)+':\velvetfin-smoke-only.txt')
  } catch { $primary=$_; $receipt.primaryError=$_.ToString() }
  finally {
    try { Complete-OwnedDetach $ImagePath $RunPath $attached $primary } catch { $finalError=$_ }
    try {
      $detachProof=Get-Content -LiteralPath (Join-Path $RunPath 'detach-proof.json') -Raw | ConvertFrom-Json
      if($detachProof.cleanupError){$receipt.cleanupError=$detachProof.cleanupError}
    } catch { if(-not $finalError){$finalError=$_} }
    if($finalError -and -not $primary -and -not $receipt.cleanupError){$receipt.cleanupError=$finalError.ToString()}
    $receipt.passed=($null -eq $finalError -and $null -ne $receipt.marker -and $receipt.marker.readbackSuccess)
    try { $receipt | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $RunPath 'smoke-proof.json') -Encoding UTF8 } catch { if(-not $finalError){$finalError=$_} }
    if($finalError){throw $finalError}
  }
  return $receipt
}
function Complete-OwnedDetach([string]$ImagePath, [string]$RunPath, [bool]$MayBeAttached, $Primary) {
  $cleanup=$null; $attempted=$false; $finalAttached=$null
  try {
    if ($MayBeAttached -and (Test-Path -LiteralPath $ImagePath)) {
      $before=Get-One @(Get-DiskImage -ImagePath $ImagePath -ErrorAction Stop) 'image before detach'
      if ($before.Attached) {
        $attempted=$true
        Invoke-DiskPart @("select vdisk file=`"$ImagePath`"",'detach vdisk') 'detach-virtual-only'
      }
    }
  } catch { $cleanup=$_ }
  try {
    if (Test-Path -LiteralPath $ImagePath) {
      $final=Get-One @(Get-DiskImage -ImagePath $ImagePath -ErrorAction Stop) 'final image'
      $finalAttached=[bool]$final.Attached
      if ($finalAttached) { throw 'Owned VHD remains attached.' }
    } elseif ($MayBeAttached) { throw 'Owned VHD missing; detach cannot be verified.' }
  } catch { if (-not $cleanup) { $cleanup=$_ } }
  try {
    @{imagePath=$ImagePath;attempted=$attempted;attached=$finalAttached;primaryError=if($Primary){$Primary.ToString()}else{$null};cleanupError=if($cleanup){$cleanup.ToString()}else{$null}} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $RunPath 'detach-proof.json') -Encoding UTF8
  } catch { if (-not $cleanup) { $cleanup=$_ } }
  if ($Primary) { if ($cleanup) { Write-Warning "Cleanup also failed: $cleanup" }; throw $Primary }
  if ($cleanup) { throw $cleanup }
}
