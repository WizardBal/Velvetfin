param([Parameter(Mandatory=$true)][string]$ImagePath,
      [Parameter(Mandatory=$true)][string]$DriveLetter)
$ErrorActionPreference='Stop'
$images=@(Get-DiskImage -ImagePath $ImagePath)
if($images.Count -ne 1){throw 'VHD image is ambiguous'}
$image=$images[0]
if(-not $image.Attached){throw 'VHD is not attached'}
$disks=@($image|Get-Disk);$partitions=@(Get-Partition -DriveLetter $DriveLetter);$volumes=@(Get-Volume -DriveLetter $DriveLetter)
if($disks.Count -ne 1 -or $partitions.Count -ne 1 -or $volumes.Count -ne 1){throw 'VHD disk, partition or volume is ambiguous'}
$disk=$disks[0];$partition=$partitions[0];$volume=$volumes[0]
if($partition.DiskNumber -ne $disk.Number -or $disk.BusType.ToString() -notin @('File Backed Virtual','FileBackedVirtual') -or $disk.Size -ne 64MB -or -not $disk.UniqueId -or $volume.FileSystem -ne 'NTFS' -or $volume.FileSystemLabel -ne 'VelvetfinRigOnly' -or $volume.Size -gt 64MB -or -not $volume.UniqueId -or -not [string]::Equals([IO.Path]::GetFullPath($image.ImagePath),[IO.Path]::GetFullPath($ImagePath),[StringComparison]::OrdinalIgnoreCase)){throw 'VHD and mounted volume identity mismatch'}
@{imagePath=[IO.Path]::GetFullPath($image.ImagePath);attached=$image.Attached;diskNumber=$disk.Number;diskUniqueId=$disk.UniqueId;diskSizeBytes=$disk.Size;diskBusType=$disk.BusType.ToString();partitionNumber=$partition.PartitionNumber;partitionOffset=$partition.Offset;partitionSize=$partition.Size;driveLetter=$DriveLetter.ToUpperInvariant();fileSystem=$volume.FileSystem;sizeBytes=$volume.Size;volumeSizeBytes=$volume.Size;volumeSerial=$volume.UniqueId;volumeUniqueId=$volume.UniqueId;volumeLabel=$volume.FileSystemLabel}|ConvertTo-Json -Compress
