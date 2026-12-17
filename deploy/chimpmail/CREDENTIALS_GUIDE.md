# Credentials

Both production logins were verified privately in Sydney. The Windows credential file is C:\Users\laksh\chimpmail-accounts.xml. Decryption was verified and the server copy retired. Do not rerun the initial transfer. Never use the disposable fixtures. The first-install script requires root on the dedicated host and creates a mode 600 .env beside compose.yaml. Keep independent random 32-byte hex values and preserve the encryption key across every restore. Store a separately encrypted recovery copy outside the host.

Bootstrap writes /root/chimpmail-initial/accounts.json exclusively with mode 600 on Linux. After verifying both logins, transfer via verified SSH directly into Windows user-bound encrypted storage. The following PowerShell example assumes a previously verified SSH alias and authorized noninteractive sudo.

~~~powershell
$json = ssh chimpmail-production sudo -n cat /root/chimpmail-initial/accounts.json
if ($LASTEXITCODE -ne 0 -or !$json) { throw 'Credential transfer failed' }
$json | ConvertFrom-Json | Out-Null
ConvertTo-SecureString $json -AsPlainText -Force | Export-Clixml "$HOME/chimpmail-accounts.xml" -NoClobber
Remove-Variable json
~~~

On the same Windows account, retrieve privately with `Import-Clixml "$HOME/chimpmail-accounts.xml" | ConvertFrom-SecureString -AsPlainText | ConvertFrom-Json` in PowerShell 7. This displays passwords. Avoid recording, screen sharing and chat. Verify the encrypted copy before retiring the server file. Rotate both credentials after handover.

Cloudflare DNS access uses a separate zone-scoped token stored via `Read-Host 'ChimpMail token' -AsSecureString | Export-Clixml "$HOME/chimpmail-dns.xml"`. Never place administrator credentials in containers.

The DNS credential is encrypted in the current Windows account at $HOME/chimpmail-dns.xml. Revoke the token disclosed in chat. Live DNS and Pages do not use this management token at runtime.
