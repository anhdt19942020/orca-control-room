# Answers one line of JSON for every line read on stdin, and ends when stdin closes.
# Lists the `ak host gate` processes and everything below them, with the folder each gate runs in.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

# Windows offers no command that prints another process's working folder; it is read from that process's
# environment block (64-bit offsets). Only gate processes of the same user are read.
$source = @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class ControlRoomFolder {
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, ref Basic info, int size, out int read);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [StructLayout(LayoutKind.Sequential)] struct Basic { public IntPtr Exit; public IntPtr Peb; public IntPtr A; public IntPtr B; public IntPtr C; public IntPtr D; }
  const int QueryLimitedAndRead = 0x1010;
  static byte[] Read(IntPtr process, long address, int size) {
    var buffer = new byte[size]; IntPtr read;
    return ReadProcessMemory(process, (IntPtr)address, buffer, (IntPtr)size, out read) ? buffer : null;
  }
  public static string Of(int pid) {
    var process = OpenProcess(QueryLimitedAndRead, false, pid);
    if (process == IntPtr.Zero) return null;
    try {
      var info = new Basic(); int read;
      if (NtQueryInformationProcess(process, 0, ref info, Marshal.SizeOf(info), out read) != 0) return null;
      var parameters = Read(process, (long)info.Peb + 0x20, 8);
      if (parameters == null) return null;
      var folder = Read(process, BitConverter.ToInt64(parameters, 0) + 0x38, 16);
      if (folder == null) return null;
      var text = Read(process, BitConverter.ToInt64(folder, 8), BitConverter.ToUInt16(folder, 0));
      return text == null ? null : Encoding.Unicode.GetString(text);
    } finally { CloseHandle(process); }
  }
}
'@
$canReadFolder = $true
try { Add-Type $source } catch { $canReadFolder = $false }

$epoch = [DateTime]::SpecifyKind([DateTime]'1970-01-01', 'Utc')
$query = 'SELECT ProcessId,ParentProcessId,Name,CreationDate,CommandLine,ThreadCount FROM Win32_Process'

function Read-Queue {
  $threads = 0
  $children = @{}
  $gates = @()
  # Ends before the worker's own limit, so a slow answer costs one reading and not a new PowerShell process.
  $all = @(Get-CimInstance -Query $query -OperationTimeoutSec 20)
  foreach ($p in $all) {
    $threads += $p.ThreadCount
    $parent = [int]$p.ParentProcessId
    if (-not $children.ContainsKey($parent)) { $children[$parent] = New-Object System.Collections.ArrayList }
    [void]$children[$parent].Add($p)
    # Only a rough filter that keeps the answer small; host-queue.mjs decides what a gate is.
    if ($p.Name -eq 'ak.exe' -and $p.CommandLine -match '\bhost\s+gate\b') { $gates += $p }
  }
  $seen = @{}
  $rows = @()
  $pending = New-Object System.Collections.Queue
  foreach ($gate in $gates) { $pending.Enqueue($gate) }
  while ($pending.Count -gt 0) {
    $p = $pending.Dequeue()
    $id = [int]$p.ProcessId
    if ($seen.ContainsKey($id)) { continue }
    $seen[$id] = $true
    $folder = $null
    if ($canReadFolder -and $p.Name -eq 'ak.exe') { $folder = [ControlRoomFolder]::Of($id) }
    $rows += @{
      pid = $id; parent = [int]$p.ParentProcessId; name = $p.Name; command = [string]$p.CommandLine; folder = $folder
      startedAt = [long]($p.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds
    }
    if ($children.ContainsKey($id)) { foreach ($child in $children[$id]) { $pending.Enqueue($child) } }
  }
  return @{ processes = $all.Count; threads = $threads; rows = @($rows) }
}

while ($null -ne [Console]::In.ReadLine()) {
  try { $answer = Read-Queue } catch { $answer = @{ error = $_.Exception.Message } }
  [Console]::Out.WriteLine((ConvertTo-Json $answer -Compress -Depth 4))
}
