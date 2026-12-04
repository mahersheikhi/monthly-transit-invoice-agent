$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$currentIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$targets = @('.env', 'auth', 'data', 'invoices', 'logs') | ForEach-Object { Join-Path $projectRoot $_ }

foreach ($target in $targets) {
  if (-not (Test-Path -LiteralPath $target)) { continue }
  $item = Get-Item -LiteralPath $target -Force
  $currentRule = if ($item.PSIsContainer) { "$currentIdentity`:(OI)(CI)F" } else { "$currentIdentity`:F" }
  $systemRule = if ($item.PSIsContainer) { 'SYSTEM:(OI)(CI)F' } else { 'SYSTEM:F' }

  # icacls changes only the discretionary access list, avoiding the privileged
  # security-metadata write that Set-Acl can attempt on an already protected file.
  & icacls.exe $target /inheritance:r /grant:r $currentRule $systemRule /remove:g '*S-1-1-0' '*S-1-5-32-545' '*S-1-5-11' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls could not restrict $target (exit code $LASTEXITCODE)." }
  Write-Host "Restricted access: $target"
}

Write-Host 'Private files are now limited to your Windows account and SYSTEM.'
