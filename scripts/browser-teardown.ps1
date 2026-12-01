param(
    [Parameter(Mandatory=$true)][string]$ProfilePath,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9._-]+\.exe$')][string]$BrowserName,
    [Parameter(Mandatory=$true)][uint32]$RootProcessId,
    [Parameter(Mandatory=$true)][uint32]$ParentProcessId,
    [Parameter(Mandatory=$true)][string]$StartedUtc,
    [Parameter(Mandatory=$true)][string]$DeadlineUtc,
    [Parameter(Mandatory=$true)][string]$SignalPath,
    [Parameter(Mandatory=$true)][string]$ResultPath,
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9-]{36}$')][string]$Invocation
)
$ErrorActionPreference = 'Stop'
$profile = [IO.Path]::GetFullPath($ProfilePath)
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
if ($RootProcessId -eq 0 -or
    -not [IO.Path]::GetDirectoryName($profile).Equals($temp, [StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($profile) -notmatch '^heartbeat-browser-synthetic-[A-Za-z0-9]+$') {
    throw 'Refusing teardown outside the newly created synthetic browser profile.'
}
$start = [DateTimeOffset]::Parse($StartedUtc).UtcDateTime
$deadline = [DateTimeOffset]::Parse($DeadlineUtc).UtcDateTime
$signal = [IO.Path]::GetFullPath($SignalPath)
$result = [IO.Path]::GetFullPath($ResultPath)
$channel = [IO.Path]::GetDirectoryName($signal)
if (-not [IO.Path]::GetDirectoryName($channel).Equals($temp, [StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($channel) -notmatch '^heartbeat-browser-output-[A-Za-z0-9]+$' -or
    -not [IO.Path]::GetDirectoryName($result).Equals($channel, [StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($signal) -ne 'root-terminal.json' -or
    [IO.Path]::GetFileName($result) -ne 'teardown-proof.json' -or (Test-Path -LiteralPath $result)) {
    throw 'Refusing an invalid invocation channel.'
}
while (-not (Test-Path -LiteralPath $signal)) {
    if ([DateTime]::UtcNow -ge $deadline) { throw 'Root-terminal signal did not arrive within the existing deadline.' }
    Start-Sleep -Milliseconds 25
}
if ([DateTime]::UtcNow -ge $deadline) { throw 'Root-terminal signal arrived after the existing deadline.' }
if ((Get-Item -LiteralPath $signal).Length -gt 4096) { throw 'Root-terminal signal exceeds its protocol bound.' }
$terminal = [IO.File]::ReadAllText($signal) | ConvertFrom-Json
if ($terminal.invocation -ne $Invocation -or $terminal.rootProcessId -ne $RootProcessId -or
    $terminal.parentProcessId -ne $ParentProcessId -or $terminal.startedUtc -ne $StartedUtc -or
    ([string]$terminal.profile) -notmatch '^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/])' -or
    -not ([IO.Path]::GetFullPath([string]$terminal.profile)).Equals($profile, [StringComparison]::OrdinalIgnoreCase) -or
    $terminal.state -notin @('exited', 'failed')) {
    throw 'Root-terminal signal does not match this invocation.'
}
# No process query or termination occurs before the invocation-bound terminal signal.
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
if ([DateTime]::UtcNow -ge $deadline) { throw 'Owned browser teardown exceeded the existing deadline.' }
$proof = @{ remaining = 0; invocation = $Invocation; rootProcessId = $RootProcessId } | ConvertTo-Json -Compress
$stream = [IO.File]::Open($result, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
try {
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes($proof)
    $stream.Write($bytes, 0, $bytes.Length)
} finally {
    $stream.Dispose()
}
