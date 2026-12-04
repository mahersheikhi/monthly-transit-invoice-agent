param(
  [ValidatePattern('^([01]\d|2[0-3]):[0-5]\d$')]
  [string]$Time = '09:15'
)

$projectRoot = Split-Path -Parent $PSScriptRoot
$taskName = 'MVG Monthly Invoice'
$runner = Join-Path $projectRoot 'scripts\run-scheduled.cmd'
$action = New-ScheduledTaskAction -Execute $env:ComSpec -Argument "/d /c `"`"$runner`"`"" -WorkingDirectory $projectRoot
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$command = [System.Security.SecurityElement]::Escape($env:ComSpec)
$arguments = [System.Security.SecurityElement]::Escape($action.Arguments)
$directory = [System.Security.SecurityElement]::Escape($projectRoot)
$xml = @"
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers><CalendarTrigger>
    <StartBoundary>2026-01-03T${Time}:00</StartBoundary><Enabled>true</Enabled>
    <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
  </CalendarTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>$sid</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><StartWhenAvailable>true</StartWhenAvailable><Enabled>true</Enabled><ExecutionTimeLimit>PT10M</ExecutionTimeLimit></Settings>
  <Actions Context="Author"><Exec><Command>$command</Command><Arguments>$arguments</Arguments><WorkingDirectory>$directory</WorkingDirectory></Exec></Actions>
</Task>
"@
Register-ScheduledTask -TaskName $taskName -Xml $xml -Force -ErrorAction Stop | Out-Null
Write-Host "Updated task '$taskName': monthly request from day 3 at $Time, daily pending-invoice follow-up."
