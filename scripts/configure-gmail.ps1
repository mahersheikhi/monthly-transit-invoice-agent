$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $projectRoot '.env'
$templatePath = Join-Path $projectRoot '.env.example'

if (-not (Test-Path -LiteralPath $envPath)) {
  Copy-Item -LiteralPath $templatePath -Destination $envPath
}

function Set-EnvValue([string]$Name, [string]$Value) {
  $contents = Get-Content -LiteralPath $envPath -Raw
  $pattern = "(?m)^$([regex]::Escape($Name))=.*$"
  $line = "$Name=$Value"
  if ($contents -match $pattern) {
    $contents = [regex]::Replace($contents, $pattern, $line)
  } else {
    $contents = $contents.TrimEnd() + [Environment]::NewLine + $line + [Environment]::NewLine
  }
  Set-Content -LiteralPath $envPath -Value $contents -NoNewline
}

$sender = Read-Host 'Gmail address used to send the invoice'
$recipient = Read-Host 'Recipient email address'
$appPassword = Read-Host 'Gmail App Password (input is hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($appPassword)
try {
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  Set-EnvValue 'SMTP_HOST' 'smtp.gmail.com'
  Set-EnvValue 'SMTP_PORT' '465'
  Set-EnvValue 'SMTP_SECURE' 'true'
  Set-EnvValue 'SMTP_USER' $sender
  Set-EnvValue 'SMTP_PASS' $plainPassword
  Set-EnvValue 'SMTP_FROM' $sender
  Set-EnvValue 'RECIPIENT_EMAIL' $recipient
  Set-EnvValue 'EMAIL_ENABLED' 'false'
} finally {
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

Write-Host 'Gmail settings saved locally. EMAIL_ENABLED remains false until you approve the first test email.'
