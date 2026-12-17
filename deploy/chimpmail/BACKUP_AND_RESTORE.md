# Backup and restore

From /opt/chimpmail/deploy/chimpmail run `sh backup.sh`. The custom-format archive is listed before publication and local files expire after roughly 14 days. The cron template schedules a daily backup. Local dumps are sensitive and unencrypted. Keep the directory root-only. A manual Windows DPAPI backup was verified on 16 December. Run ./deploy/chimpmail/backup-windows.ps1 from PowerShell 7 for a fresh encrypted copy on this Windows user account. No recurring off-host transfer is configured.

Before production use, transfer encrypted archives to a separate authorized system. Escrow the original .env separately, including CREDENTIALS_ENCRYPTION_KEY. A database dump does not contain the encryption key, server roles, Redis AOF or Caddy state. Include those in the recovery plan and reconcile pending sends against the delivery ledger before workers resume.

Use `sh restore.sh backups/FILENAME.dump` to create a separate restore_check database. Verify migrations, counts, membership and decryption with isolated services and external sending disabled. Budget disk for a second copy. The script never switches traffic. For disaster recovery stop writers, retain the original volume, validate an isolated replacement and switch only after reconciliation. The Windows recovery archive is under $HOME/.ssh/chimpmail-sydney/recovery-20261216-173030.dpapi. Use System.Security.Cryptography.ProtectedData.Unprotect with CurrentUser to obtain a gzip tar containing the database dump and .env in a restricted recovery environment. A same-host restore was rehearsed. Off-host recovery remains unverified.

The post-SMTP encrypted backup is recovery-20261216-174551.dpapi under the same Windows directory. Prefer this copy for recovery.
