# PowerShell 7 on the original Windows operator account
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$dir="$HOME/.ssh/chimpmail-sydney"
$ip='13.237.46.147'
$entry = aws lightsail get-static-ip --static-ip-name chimpmail-ip --profile chimpmail --region ap-southeast-2 | ConvertFrom-Json
if ($entry.staticIp.ipAddress -ne $ip -or $entry.staticIp.attachedTo -ne 'chimpmail-production' -or $entry.staticIp.arn -notmatch ':733385857130:') {throw 'Unexpected host'}
$opts=@('-F','NUL','-i',"$dir/production",'-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o',"UserKnownHostsFile=$dir/hosts",'-o','StrictHostKeyChecking=yes')
# Only encrypted data is written locally. For the initial small database.
$payload = ssh @opts "ubuntu@$ip" 'sudo bash -c ''set -eo pipefail; cd /opt/chimpmail/deploy/chimpmail; f=$(sh backup.sh); tar czf - .env "$f" | base64 -w0'''
if (!$payload -or $payload.Length -lt 512) {throw 'Backup transfer incomplete'}
$bytes=[Convert]::FromBase64String($payload)
$encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,'CurrentUser')
$file="$dir/recovery-$(Get-Date -Format yyyyMMdd-HHmmss).dpapi"
[IO.File]::WriteAllBytes($file,$encrypted)
$check=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$null,'CurrentUser')
if ([Convert]::ToBase64String($check) -cne $payload) {throw 'Backup verification failed'}
Remove-Variable payload,bytes,check
Write-Output $file
