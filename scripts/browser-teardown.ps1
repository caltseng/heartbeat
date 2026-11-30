param(
    [Parameter(Mandatory=$true)][string]$ProfilePath,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9._-]+\.exe$')][string]$BrowserName,
    [Parameter(Mandatory=$true)][uint32]$RootProcessId,
    [Parameter(Mandatory=$true)][uint32]$ParentProcessId,
    [Parameter(Mandatory=$true)][string]$StartedUtc,
    [Parameter(Mandatory=$true)][string]$DeadlineUtc
)
$ErrorActionPreference = 'Stop'
$profile = [IO.Path]::GetFullPath($ProfilePath)
$temp = [IO.Path]::GetTempPath().TrimEnd('\')
if ($RootProcessId -eq 0 -or
    -not [IO.Path]::GetDirectoryName($profile).Equals($temp, [StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($profile) -notmatch '^heartbeat-browser-synthetic-[A-Za-z0-9]+$') {
    throw 'Refusing teardown outside the newly created synthetic browser profile.'
}
$start = [DateTimeOffset]::Parse($StartedUtc).UtcDateTime
$deadline = [DateTimeOffset]::Parse($DeadlineUtc).UtcDateTime
$escaped = -join ($profile.ToCharArray() | ForEach-Object {
    switch ([string]$_) {
        '\' { '\\' }
        "'" { "\'" }
        '[' { '[[]' }
        ']' { '[]]' }
        '_' { '[_]' }
        '%' { '[%]' }
        default { [string]$_ }
    }
})
$handler = [IO.Path]::GetFileNameWithoutExtension($BrowserName) + '_crashpad_handler.exe'
$filter = "(Name='$BrowserName' OR Name='$handler') AND CommandLine LIKE '%$escaped%'"
$known = [Collections.Generic.HashSet[uint32]]::new()
[void]$known.Add($RootProcessId)
while ($true) {
    if ([DateTime]::UtcNow -ge $deadline) { throw 'Owned browser teardown exceeded the existing deadline.' }
    $rows = @(Get-CimInstance Win32_Process -Filter $filter -OperationTimeoutSec 5)
    if ($rows.Count -eq 0) { break }
    foreach ($row in $rows) {
        if (-not $row.CreationDate -or $row.CreationDate.ToUniversalTime() -lt $start -or
            -not $row.CommandLine -or $row.CommandLine.IndexOf($profile, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
            throw 'Cannot establish a fresh synthetic browser process identity; refusing teardown.'
        }
        if ($row.ProcessId -eq $RootProcessId -and $row.ParentProcessId -ne $ParentProcessId) {
            throw 'Browser root identity changed; refusing teardown.'
        }
    }
    do {
        $added = $false
        foreach ($row in $rows) {
            if ($known.Contains([uint32]$row.ParentProcessId) -and $known.Add([uint32]$row.ProcessId)) { $added = $true }
        }
    } while ($added)
    if (@($rows | Where-Object { -not $known.Contains([uint32]$_.ProcessId) }).Count -gt 0) {
        throw 'A profile process cannot be linked to the freshly owned browser tree; refusing teardown.'
    }
    foreach ($row in ($rows | Sort-Object @{Expression={ if ($_.ProcessId -eq $RootProcessId) { 0 } else { 1 } }})) {
        $process = $null
        try {
            try { $process = [Diagnostics.Process]::GetProcessById([int]$row.ProcessId) }
            catch [ArgumentException] { continue }
            # Pin the OS process object before validating its creation time, preventing PID reuse.
            try { $handle = $process.Handle }
            catch {
                if ($process.HasExited) { continue }
                throw
            }
            if ($process.HasExited) { continue }
            $difference = [Math]::Abs($process.StartTime.ToUniversalTime().Ticks - $row.CreationDate.ToUniversalTime().Ticks)
            if ($difference -ge 10) { throw 'Browser PID creation identity changed; refusing teardown.' }
            try { Stop-Process -Id ([int]$row.ProcessId) -ErrorAction Stop }
            catch {
                if (-not $process.HasExited) { throw }
            }
            $remaining = [int][Math]::Min([int]::MaxValue, ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
            if ($remaining -le 0 -or -not $process.WaitForExit($remaining)) {
                throw 'An owned browser process did not exit within the existing deadline.'
            }
        } finally {
            if ($process) { $process.Dispose() }
        }
    }
}
@{ remaining = 0 } | ConvertTo-Json -Compress
