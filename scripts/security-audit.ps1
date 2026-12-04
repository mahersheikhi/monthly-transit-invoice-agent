$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$sensitivePaths = @('.env', 'auth', 'data', 'invoices', 'logs') | ForEach-Object { Join-Path $projectRoot $_ }
$problems = @()

foreach ($target in $sensitivePaths) {
  if (-not (Test-Path -LiteralPath $target)) { continue }
  $rules = (Get-Acl -LiteralPath $target).Access | Where-Object { $_.AccessControlType -eq 'Allow' }
  $broadRules = $rules | Where-Object { $_.IdentityReference -match 'Everyone|Users|Authenticated Users' }
  if ($broadRules) { $problems += "Broad access rule on $target" }
}

$trackedSecrets = git -C $projectRoot ls-files -- .env auth data invoices logs 2>$null
if ($trackedSecrets) { $problems += 'Sensitive local files are tracked by Git.' }

if ($problems.Count -eq 0) {
  Write-Host 'Security audit passed: no broad ACLs or tracked sensitive project files found.'
} else {
  $problems | ForEach-Object { Write-Error $_ }
  exit 1
}
