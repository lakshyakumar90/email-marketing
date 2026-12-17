# Routing

Cloudflare account `7ee9029965450c03ec6dd1af7a952f61`, zone `d306b394fced1a96b3a198ff23a6bc02` was active. Project chimpmail uses main. Production API_ORIGIN was read back as https://api.chimpmail.store. Pages assets use immutable caching for hashed files. The function forwards path, query, request body and cookies, preserves manual redirects and sets no-store. It returns 503 outside app.chimpmail.store.

Initial DNS inventory was empty. Four DNS-only A records point to Sydney and app uses a proxied Pages CNAME. Zone-wide SSL settings could not be read or changed. Each origin certificate was verified over HTTPS.

| Host under chimpmail.store | Destination |
|---|---|
| app | Active Pages custom domain and CNAME to chimpmail.pages.dev |
| apex and www | Caddy static IPv4 with temporary redirect to app |
| api | Caddy to api port 4000 |
| track | Caddy to tracking port 4001, avoid cache and challenges |
| auth and bounce | Six DKIM CNAMEs for apex and auth, bounce MX and SPF, monitoring DMARC at _dmarc |

Verify origin certificates before proxying. Require strict TLS for proxied origins. Check HTTPS, cookies, uploads, redirect behavior, DNS and cache headers on each live host. Do not enable broad cache or security exceptions.

## Sydney release

The static IPv4 is 13.237.46.147 (chimpmail-ip). Custom domains are active. Confirm all existing records first. Avoid publishing a second SPF record. Sydney SES created auth.chimpmail.store for transactional mail. Both identities have successful DKIM verification. Retrieve the current values with the command below before configuration.

~~~powershell
aws sesv2 get-email-identity --email-identity auth.chimpmail.store --profile chimpmail --region ap-southeast-2 --query DkimAttributes
~~~

A custom MAIL FROM for this identity would need to be under auth.chimpmail.store. The parent identity uses verified bounce.chimpmail.store with priority 10 MX to feedback-smtp.ap-southeast-2.amazonses.com. No outbound email is authorized by this deployment.

