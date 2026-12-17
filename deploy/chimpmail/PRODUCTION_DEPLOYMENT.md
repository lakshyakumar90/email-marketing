# ChimpMail deployment

As of 16 December 2026 the frontend is published on Pages and the Sydney Lightsail instance is provisioned. See [status](PRODUCTION_STATUS.md) before attempting a release.

- [Infrastructure](INFRASTRUCTURE.md) and [domain routing](DOMAIN_CONFIGURATION.md)
- [Authentication](AUTHENTICATION.md) and [credential handling](CREDENTIALS_GUIDE.md)
- [Release procedure](DEPLOYMENT_RUNBOOK.md) and [recovery](BACKUP_AND_RESTORE.md)
- [Diagnostics](TROUBLESHOOTING.md) and [costs](MONTHLY_COSTS.md)

The workspace contains substantial pre-existing uncommitted application code. Preserve the complete reviewed release snapshot, including untracked application sources and SQL. A Git HEAD archive would omit required files. Do not publish local environment files or the working tree.

