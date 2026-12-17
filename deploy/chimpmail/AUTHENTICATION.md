# Authentication

The Pages client calls /api/v1. NestJS checks origin and workspace membership, then delegates credential verification to Better Auth. Sign-up is disabled. Initial provisioning creates a workspace member, a verified identity and a hashed credential in one database transaction. Passwords have a 14-character minimum. No forced first-login change was observed.

| Email | Role | Sydney API check |
|---|---|---|
| admin@chimpmail.store | admin | Member listing allowed |
| gaurav@chimpmail.store | executive | Member listing forbidden |

Both production users could read their own session, leads and campaign routes. Wrong passwords and logged-out cookies gave 401. Foreign-origin logout gave 403. Cookies had Secure, HttpOnly, SameSite Strict and Max-Age. Browser refresh, expiry, all resource grants, invitations and password recovery still need acceptance tests.

SMTP is required for invitation and recovery links. Configure AUTH_SMTP_* with a verified sender. The API uses per-sender provider credentials. There is no verified global Google or Microsoft callback configuration. Obtain dedicated provider app registrations and consent before testing. SNS requires verified topic mappings in SES_TOPIC_WORKSPACES and controlled signature and subscription tests.


## Sydney SMTP

The API alone receives AUTH_SMTP_* from its environment. The IAM user chimpmail-auth-smtp is restricted to ses:SendRawEmail in Sydney with sender no-reply@auth.chimpmail.store. TLS on port 465 authenticated with 235. The provider submitted only to the SES success simulator. AWS production access is still false. Do not rely on delivery to ordinary unverified recipients.
