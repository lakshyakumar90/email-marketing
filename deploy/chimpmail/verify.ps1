$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (Get-ChildItem Env: | Where-Object Name -match '^(AWS_(ACCESS|SECRET|SESSION|ENDPOINT|WEB_IDENTITY|CONFIG_FILE|SHARED_CREDENTIALS)|CLOUDFLARE_|CF_API_|WRANGLER_PROFILE)') {
  throw 'Use a shell without provider overrides'
}
Push-Location "$PSScriptRoot/../.."
try {
  $identity = aws sts get-caller-identity --profile chimpmail --region ap-southeast-2 | ConvertFrom-Json
  if ($identity.Account -ne '733385857130') {throw 'Unexpected AWS account'}
  $token = wrangler auth token --profile chimpmail 2>$null | Select-Object -Last 1
  if (!$token) {throw 'Missing Wrangler token'}
  $headers = @{Authorization="Bearer $token"}
  $zone = (Invoke-RestMethod 'https://api.cloudflare.com/client/v4/zones?name=chimpmail.store' -Headers $headers).result[0]
  if ($zone.id -ne 'd306b394fced1a96b3a198ff23a6bc02' -or $zone.account.id -ne '7ee9029965450c03ec6dd1af7a952f61' -or $zone.status -ne 'active') {throw 'Unexpected zone'}
  wrangler pages project list --profile chimpmail
  aws lightsail get-instances --profile chimpmail --region ap-southeast-2 --query 'instances[].name'
  aws lightsail get-static-ips --profile chimpmail --region ap-southeast-2
  aws sesv2 get-account --profile chimpmail --region ap-southeast-2
} finally {
  Remove-Variable token,headers -ErrorAction SilentlyContinue
  Pop-Location
}

