# Pester draft; no real storage operations. Run only after Native ends.
BeforeAll {
 . "$PSScriptRoot\disk_full_owned.ps1"
 function Invoke-DiskPart([string[]]$Commands,[string]$Name) { throw 'Unmocked DiskPart must never run.' }
 # These test-only shims model the parameter sets used by the helper without
 # binding PSCustomObject fixtures to Storage's CIM-only proxy parameters.
 # They always throw if Pester fails to intercept a call; no disk access occurs.
 function Get-Disk { [CmdletBinding()] param([Parameter(ValueFromPipeline=$true)]$InputObject) process { throw 'Unmocked Get-Disk' } }
 function Initialize-Disk { [CmdletBinding()] param($InputObject,$PartitionStyle) throw 'Unmocked Initialize-Disk' }
 function New-Partition { [CmdletBinding()] param($InputObject,[switch]$UseMaximumSize,[char]$DriveLetter) throw 'Unmocked New-Partition' }
 function Get-Partition { [CmdletBinding()] param([char]$DriveLetter) throw 'Unmocked Get-Partition' }
 function Get-Volume { [CmdletBinding()] param($Partition) throw 'Unmocked Get-Volume' }
 function Format-Volume { [CmdletBinding(SupportsShouldProcess=$true)] param($Partition,$FileSystem,$NewFileSystemLabel,[switch]$Force) throw 'Unmocked Format-Volume' }
}
Describe 'owned VHD binding rejects ambiguity and drift' {
 BeforeEach {
  $script:image = [pscustomobject]@{ImagePath='C:\work\x.vhd';Attached=$true}
  $script:disk = [pscustomobject]@{Number=17;UniqueId='disk-id';Size=64MB;BusType='FileBackedVirtual';PartitionStyle='RAW'}
  $script:part = [pscustomobject]@{DiskNumber=17;PartitionNumber=1;Offset=1048576;Size=65011712}
  $script:vol = [pscustomobject]@{DriveLetter='Z';UniqueId='volume-id';FileSystem='NTFS';FileSystemLabel='VelvetfinRigOnly';Size=64000000}
  Mock Get-DiskImage { $script:image }
  Mock Get-Disk { if(-not [object]::ReferenceEquals($InputObject,$script:image)){throw 'Get-Disk received the wrong image object'}; $script:disk }
  Mock Get-Partition { $script:part }
  Mock Get-Volume { $script:vol }
  $script:binding=@{ImagePath='C:\work\x.vhd';DiskNumber=17;DiskUniqueId='disk-id';PartitionNumber=1;PartitionOffset=1048576;PartitionSize=65011712;DriveLetter='Z';VolumeUniqueId='volume-id';VolumeSize=64000000}
 }
 It 'rejects ambiguous images' { Mock Get-DiskImage { @($script:image,$script:image) }; { Assert-OwnedVolume $script:binding } | Should -Throw }
 It 'rejects ambiguous disks' { Mock Get-Disk { if(-not [object]::ReferenceEquals($InputObject,$script:image)){throw 'wrong image'}; @($script:disk,$script:disk) }; { Assert-OwnedVolume $script:binding } | Should -Throw '*disk*' }
 It 'rejects ambiguous volumes' { Mock Get-Volume { @($script:vol,$script:vol) }; { Assert-OwnedVolume $script:binding } | Should -Throw }
 It 'rejects a letter rebound to a different volume' { $script:vol.UniqueId='other'; { Assert-OwnedVolume $script:binding } | Should -Throw }
 It 'rejects a different partition on the owned disk' { $script:part.PartitionNumber=2; { Assert-OwnedVolume $script:binding } | Should -Throw }
 It 'rejects a different image path' { $script:image.ImagePath='C:\work\other.vhd'; { Assert-OwnedVolume $script:binding } | Should -Throw }
 It 'does not write when binding validation fails' {
  $script:vol.UniqueId='other'; $script:writes=0
  { Invoke-OwnedWrite $script:binding { $script:writes++ } } | Should -Throw
  $script:writes | Should -Be 0
 }
 It 'rejects a changed partition before format' {
  Mock Initialize-Disk {}
  Mock New-Partition { $script:part }
  Mock Format-Volume { throw 'Format must not run' }
  Mock Get-Partition { [pscustomobject]@{DiskNumber=18;PartitionNumber=1;Offset=1048576;Size=65011712} }
  { New-OwnedBinding 'C:\work\x.vhd' 'Z' } | Should -Throw '*before format*'
  Should -Invoke Get-Disk -Times 3 -Exactly -ParameterFilter { [object]::ReferenceEquals($InputObject,$script:image) }
  Should -Invoke Format-Volume -Times 0 -Exactly
 }
 It 'does not format if drive letter assignment fails' {
  Mock Initialize-Disk {}
  Mock New-Partition { throw 'drive letter collision' }
  Mock Format-Volume { throw 'Format must not run' }
  { New-OwnedBinding 'C:\work\x.vhd' 'Z' } | Should -Throw '*collision*'
  Should -Invoke Get-Disk -Times 2 -Exactly -ParameterFilter { [object]::ReferenceEquals($InputObject,$script:image) }
  Should -Invoke Format-Volume -Times 0 -Exactly
 }
}
Describe 'output ancestry' {
 It 'rejects an existing junction component before directory creation' {
  Mock Test-Path { $true }
  Mock Get-Item { if ($LiteralPath -like '*escape') { [pscustomobject]@{Attributes=[IO.FileAttributes]::ReparsePoint;PSIsContainer=$true} } else { [pscustomobject]@{Attributes=[IO.FileAttributes]::Directory;PSIsContainer=$true} } }
  { Assert-SafeOutputPath 'C:\work' 'C:\work\.test-results\escape\run' } | Should -Throw
 }
 It 'rejects a reparse ancestor above the workspace' {
  Mock Test-Path { $true }
  Mock Get-Item { if ($LiteralPath -eq 'C:\team') { [pscustomobject]@{Attributes=[IO.FileAttributes]::ReparsePoint;PSIsContainer=$true} } else { [pscustomobject]@{Attributes=[IO.FileAttributes]::Directory;PSIsContainer=$true} } }
  { Assert-SafeOutputPath 'C:\team\work' 'C:\team\work\.test-results\run' } | Should -Throw '*Reparse*'
 }
}
Describe 'bounded filler reaches the requested free-space threshold' {
 BeforeEach { Mock Assert-OwnedRootBinding {} }
 It 'continues with smaller writes after a coarse disk-full failure and retains actual failure evidence' {
  $script:remaining=700KB; $script:attempts=[Collections.Generic.List[int]]::new()
  Mock Assert-OwnedVolume { [pscustomobject]@{SizeRemaining=$script:remaining} }
  Mock Write-OwnedChunk {
   $script:attempts.Add($Size)
   if($Size -gt $script:remaining) { throw [System.IO.IOException]::new('disk full',-2147024784) }
   $script:remaining-=$Size
  }
  $result=Fill-OwnedVolume @{ImagePath='C:\work\x.vhd'} ([IO.MemoryStream]::new()) 131072
  $script:attempts[0] | Should -Be 1MB
  @($script:attempts | Where-Object { $_ -lt 1MB }).Count | Should -BeGreaterThan 0
  $script:remaining | Should -BeLessOrEqual 131072
  $result.win32Code | Should -Be 112
  ($result.hresult -band 65535) | Should -Be 112
 }
 It 'propagates non-disk-full I/O failure immediately' {
  Mock Assert-OwnedVolume { [pscustomobject]@{SizeRemaining=700KB} }
  Mock Write-OwnedChunk { throw [IO.IOException]::new('device failure',-2147024891) }
  { Fill-OwnedVolume @{} ([IO.MemoryStream]::new()) 131072 } | Should -Throw '*device failure*'
  Should -Invoke Write-OwnedChunk -Times 1 -Exactly
 }
 It 'stops if volume identity drifts before a write' {
  Mock Assert-OwnedVolume { throw 'identity drift' }
  Mock Write-OwnedChunk { throw 'must not write' }
  { Fill-OwnedVolume @{} ([IO.MemoryStream]::new()) 131072 } | Should -Throw '*identity drift*'
  Should -Invoke Write-OwnedChunk -Times 0 -Exactly
 }
 It 'fails closed when successful writes do not reduce free space' {
  Mock Assert-OwnedVolume { [pscustomobject]@{SizeRemaining=700KB} }
  Mock Write-OwnedChunk {}
  { Fill-OwnedVolume @{} ([IO.MemoryStream]::new()) 131072 } | Should -Throw '*no free-space progress*'
  Should -Invoke Write-OwnedChunk -Times 1 -Exactly
 }
 It 'fails when minimum writes cannot reach the threshold' {
  Mock Assert-OwnedVolume { [pscustomobject]@{SizeRemaining=700KB} }
  Mock Write-OwnedChunk { throw [IO.IOException]::new('disk full',-2147024784) }
  { Fill-OwnedVolume @{} ([IO.MemoryStream]::new()) 131072 } | Should -Throw '*minimum filler size*'
 }
}
Describe 'owned phase observation' {
 It 'retains root observations and original phase failure' {
  Mock Assert-OwnedVolume {}
  Mock Assert-OwnedRootBinding { @{letter=@{fileId='1'};guid=@{fileId='1'}} }
  { Invoke-OwnedPhase @{} $TestDrive 'fixture' { throw 'primary phase error' } } | Should -Throw '*primary phase error*'
  $record=Get-Content -Raw (Join-Path $TestDrive 'root-observation-fixture.json') | ConvertFrom-Json
  $record.before.letter.fileId | Should -Be '1'
  $record.after.guid.fileId | Should -Be '1'
  $record.primaryError | Should -Match 'primary phase error'
 }
 It 'does not run the action after a root mismatch and records it' {
  Mock Assert-OwnedVolume {}
  Mock Assert-OwnedRootBinding { throw 'root mismatch details' }
  $script:phaseWrites=0
  { Invoke-OwnedPhase @{} $TestDrive 'mismatch' { $script:phaseWrites++ } } | Should -Throw '*root mismatch*'
  $script:phaseWrites | Should -Be 0
  $record=Get-Content -Raw (Join-Path $TestDrive 'root-observation-mismatch.json') | ConvertFrom-Json
  $record.primaryError | Should -Match 'root mismatch details'
 }
}
Describe 'cleanup preserves failure evidence' {
 It 'records failed detach and rethrows the original failure' {
  Mock Test-Path { $true }
  Mock Get-DiskImage { [pscustomobject]@{Attached=$true;ImagePath='C:\work\x.vhd'} }
  Mock Invoke-DiskPart { throw 'detach failed' }
  try { throw 'original failure' } catch { $original=$_ }
  { Complete-OwnedDetach 'C:\work\x.vhd' $TestDrive $true $original } | Should -Throw '*original failure*'
  $proof=Get-Content -Raw (Join-Path $TestDrive 'detach-proof.json') | ConvertFrom-Json
  $proof.attempted | Should -BeTrue
  $proof.attached | Should -BeTrue
  $proof.primaryError | Should -Match 'original failure'
  $proof.cleanupError | Should -Match 'detach failed'
 }
}
Describe 'smoke marker' {
 BeforeEach {
  $script:binding=@{ImagePath='C:\work\x.vhd'}
  Mock Assert-OwnedVolume {}
  Mock Assert-OwnedRootBinding { @{guid=@{volumeSerial='11111111';fileId='root'};letter=@{volumeSerial='11111111';fileId='root'}} }
  Mock Write-SmokeBytes {}
  Mock Read-SmokeBytes { return ,([Text.Encoding]::UTF8.GetBytes('owned VHD smoke')) }
 }
 It 'writes and reads back a marker on one bound image' {
  $result=Invoke-SmokeMarker $script:binding 'Z:\velvetfin-smoke-only.txt'
  $result.readbackSuccess | Should -BeTrue
  $result.byteLength | Should -Be 15
  $result.sha256 | Should -Match '^[0-9a-f]{64}$'
  Should -Invoke Write-SmokeBytes -Times 1 -Exactly
  Should -Invoke Read-SmokeBytes -Times 1 -Exactly
  Should -Invoke Assert-OwnedVolume -Times 2 -Exactly -ParameterFilter { $Binding.ImagePath -eq 'C:\work\x.vhd' }
 }
 It 'preserves a marker write error' {
  Mock Write-SmokeBytes { throw 'marker write failed' }
  { Invoke-SmokeMarker $script:binding 'Z:\velvetfin-smoke-only.txt' } | Should -Throw '*marker write failed*'
  Should -Invoke Read-SmokeBytes -Times 0 -Exactly
 }
 It 'rejects a failed readback' {
  Mock Read-SmokeBytes { return ,([byte[]]@(0)) }
  { Invoke-SmokeMarker $script:binding 'Z:\velvetfin-smoke-only.txt' } | Should -Throw '*readback mismatch*'
 }
}
Describe 'complete mocked smoke workflow' {
 BeforeEach {
  $script:rig=Join-Path $TestDrive 'workspace\tools\rig'
  $script:run=Join-Path $TestDrive 'workspace\.test-results\run'
  New-Item -ItemType Directory -Path $script:rig,$script:run -Force | Out-Null
  $script:main=Join-Path $script:rig 'disk_full.ps1'; $script:helper=Join-Path $script:rig 'disk_full_owned.ps1'
  Set-Content -LiteralPath $script:main -Value 'fixture main'; Set-Content -LiteralPath $script:helper -Value 'fixture helper'
  Set-Content -LiteralPath (Join-Path $TestDrive 'workspace\candidate.zip') -Value 'fixture archive'
  $script:imagePath=Join-Path $script:run 'velvetfin-test-only.vhd'
  Set-Content -LiteralPath $script:imagePath -Value 'fake image'
  $script:attached=$true; $script:events=[Collections.Generic.List[string]]::new(); $script:createdPaths=[Collections.Generic.List[string]]::new(); $script:stored=$null
  $script:disk=[pscustomobject]@{Number=17;UniqueId='disk-id';Size=64MB;BusType='FileBackedVirtual';PartitionStyle='RAW'}
  $script:part=[pscustomobject]@{DiskNumber=17;PartitionNumber=1;Offset=1048576;Size=65011712}
  $script:vol=[pscustomobject]@{DriveLetter='Z';UniqueId='volume-id';FileSystem='NTFS';FileSystemLabel='VelvetfinRigOnly';Size=64000000}
  $script:image=[pscustomobject]@{ImagePath=$script:imagePath;Attached=$true}
  Mock Get-DiskImage { $script:image.Attached=$script:attached; $script:image }
  Mock Get-Disk { if(-not [object]::ReferenceEquals($InputObject,$script:image)){throw 'Get-Disk received the wrong image object'}; $script:events.Add('image-bound'); $script:disk }
  Mock Initialize-Disk { if(-not [object]::ReferenceEquals($InputObject,$script:disk)){throw 'Initialize-Disk received the wrong disk'}; $script:events.Add('initialize') }
  Mock New-Partition { if(-not [object]::ReferenceEquals($InputObject,$script:disk)){throw 'New-Partition received the wrong disk'}; $script:events.Add('partition'); $script:part }
  Mock Get-Partition { $script:part }
  Mock Format-Volume { if(-not [object]::ReferenceEquals($Partition,$script:part)){throw 'Format-Volume received the wrong partition'}; $script:events.Add('format') }
  Mock Get-Volume { if(-not [object]::ReferenceEquals($Partition,$script:part)){throw 'Get-Volume received the wrong partition'}; $script:events.Add('validated'); $script:vol }
  Mock Assert-OwnedRootBinding { @{guid=@{volumeSerial='11111111';fileId='root'};letter=@{volumeSerial='11111111';fileId='root'}} }
  $script:setupClock=0
  Mock Get-OwnedSetupClock { $script:setupClock+=1000; return $script:setupClock }
  Mock Wait-OwnedSetupTick {}
  Mock Invoke-DiskPart {
   if($Name -eq 'create-attach') { $script:events.Add('create'); $script:createdPaths.Add($script:imagePath); if($Commands[0] -notlike "*$($script:imagePath)*") { throw 'wrong image' } }
   elseif($Name -eq 'detach-virtual-only') { $script:events.Add('detach'); $script:attached=$false }
   else { throw 'unexpected DiskPart operation' }
  }
  Mock Write-SmokeBytes { $script:events.Add('write'); $script:stored=$Bytes }
  Mock Read-SmokeBytes { $script:events.Add('read'); return ,$script:stored }
  Mock Start-Process { throw 'Unexpected installer or native child process' }
  Mock Get-Command { throw 'Unexpected Python lookup' } -ParameterFilter { $Name -eq 'python.exe' }
 }
 It 'creates one owned image, binds before write, reads back, detaches and passes without child processes' {
  $receipt=Invoke-OwnedSmokeWorkflow $script:imagePath $script:run 'Z' '12.0' $script:main $script:helper
  $script:createdPaths.Count | Should -Be 1
  $script:createdPaths[0] | Should -Be $script:imagePath
  $script:events.IndexOf('validated') | Should -BeLessThan $script:events.IndexOf('write')
  $script:events.IndexOf('image-bound') | Should -BeLessThan $script:events.IndexOf('initialize')
  Should -Invoke Get-Disk -ParameterFilter { [object]::ReferenceEquals($InputObject,$script:image) }
  $script:events.IndexOf('write') | Should -BeLessThan $script:events.IndexOf('read')
  $script:events.IndexOf('read') | Should -BeLessThan $script:events.IndexOf('detach')
  $receipt.marker.readbackSuccess | Should -BeTrue
  $receipt.passed | Should -BeTrue
  (Get-Content -Raw (Join-Path $script:run 'smoke-proof.json') | ConvertFrom-Json).passed | Should -BeTrue
  (Get-Content -Raw (Join-Path $script:run 'detach-proof.json') | ConvertFrom-Json).attached | Should -BeFalse
  Should -Invoke Invoke-DiskPart -Times 1 -Exactly -ParameterFilter { $Name -eq 'create-attach' }
  Should -Invoke Invoke-DiskPart -Times 1 -Exactly -ParameterFilter { $Name -eq 'detach-virtual-only' }
  Should -Invoke Start-Process -Times 0 -Exactly
  Should -Invoke Get-Command -Times 0 -Exactly -ParameterFilter { $Name -eq 'python.exe' }
 }
 It 'retains the marker failure and separate detach failure' {
  Mock Write-SmokeBytes { throw 'marker write failed' }
  Mock Invoke-DiskPart { if($Name -eq 'detach-virtual-only'){throw 'detach failed'} }
  { Invoke-OwnedSmokeWorkflow $script:imagePath $script:run 'Z' '12.0' $script:main $script:helper } | Should -Throw '*marker write failed*'
  $proof=Get-Content -Raw (Join-Path $script:run 'smoke-proof.json') | ConvertFrom-Json
  $proof.passed | Should -BeFalse
  $proof.primaryError | Should -Match 'marker write failed'
  $proof.cleanupError | Should -Match 'detach failed'
 }
}
