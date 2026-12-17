$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$root = Split-Path -Parent $PSScriptRoot
$tag = [Guid]::NewGuid().ToString('N').Substring(0, 10)
$source = "mailforge_workflow_test_legacy_$tag"
$target = "mailforge_workflow_test_upgrade_$tag"
$backup = "/tmp/mailforge-rollout-$tag.dump"
$container = 'mailforge-postgres'
$owner = '11111111-1111-4111-8111-111111111111'
$fixturePassword = [Guid]::NewGuid().ToString('N')
$legacyHash = $fixturePassword | node -e "const c=require('node:crypto');const p=require('node:fs').readFileSync(0,'utf8').trim();const s=c.randomBytes(16).toString('hex');process.stdout.write(s+':'+c.scryptSync(p,s,64).toString('hex'))"

Push-Location $root
try {
  $fixtureCredentials = node -e "const {encryptSecret}=require('@mailforge/shared');const key=process.env.CREDENTIALS_ENCRYPTION_KEY||'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';process.stdout.write(encryptSecret(JSON.stringify({host:'127.0.0.1',port:1025,secure:false}),key))"
} finally {
  Pop-Location
}

docker exec $container createdb -U mailforge $source
docker exec $container createdb -U mailforge $target
Get-Content -Raw (Join-Path $root 'packages/db/sql/init.sql') |
  docker exec -i $container psql -X -U mailforge -d $source -v ON_ERROR_STOP=1 | Out-Null

@"
INSERT INTO workspaces (id,name,slug)
VALUES ('$owner','Rollout rehearsal','rollout-rehearsal');
INSERT INTO users (workspace_id,email,password_hash,name,role)
VALUES ('$owner','rollout-admin@example.test','$legacyHash','Rollout Admin','admin');
INSERT INTO leads (workspace_id,email) VALUES
('$owner','sent@example.test'),('$owner','queued@example.test');
INSERT INTO lists (workspace_id,name) VALUES ('$owner','Legacy list');
INSERT INTO list_leads (list_id,lead_id)
SELECT l.id,p.id FROM lists l JOIN leads p USING (workspace_id);
INSERT INTO sender_accounts (workspace_id,provider,from_name,from_email,encrypted_credentials)
VALUES ('$owner','smtp','Rollout test','relay@example.test','$fixtureCredentials');
INSERT INTO templates (workspace_id,name,subject,html_content)
VALUES ('$owner','Rollout template','Fixture','<p>Fixture</p>');
INSERT INTO campaigns (workspace_id,name,template_id,status,sender_ids,target_all_leads,sent_count,total_recipients)
SELECT t.workspace_id,'Rollout campaign',t.id,'paused',jsonb_build_array(s.id),true,1,2
FROM templates t JOIN sender_accounts s USING (workspace_id);
INSERT INTO campaign_recipients (campaign_id,lead_id,sender_id,status,sent_at,message_id_header)
SELECT c.id,p.id,s.id,CASE WHEN p.email='sent@example.test' THEN 'sent' ELSE 'queued' END,
  CASE WHEN p.email='sent@example.test' THEN now()-interval '1 hour' END,
  CASE WHEN p.email='sent@example.test' THEN '<rollout-message@example.test>' END
FROM campaigns c JOIN leads p USING (workspace_id) JOIN sender_accounts s USING (workspace_id);
INSERT INTO replies (workspace_id,lead_id,campaign_id,recipient_id,sender_id,from_email,subject,body_text,is_read)
SELECT c.workspace_id,p.id,c.id,r.id,r.sender_id,p.email,'Fixture','Fixture',true
FROM campaign_recipients r JOIN leads p ON p.id=r.lead_id JOIN campaigns c ON c.id=r.campaign_id
WHERE r.status='sent';
"@ | docker exec -i $container psql -X -U mailforge -d $source -v ON_ERROR_STOP=1 | Out-Null

function Read-CoreFixture($database) {
  docker exec $container psql -X -U mailforge -d $database -Atq -c "SELECT jsonb_build_object(
    'leads',(SELECT jsonb_agg(id ORDER BY id) FROM leads),
    'memberships',(SELECT jsonb_agg(jsonb_build_array(list_id,lead_id) ORDER BY list_id,lead_id) FROM list_leads),
    'replies',(SELECT jsonb_agg(id ORDER BY id) FROM replies),
    'campaigns',(SELECT jsonb_agg(jsonb_build_array(id,status,sent_count) ORDER BY id) FROM campaigns),
    'recipients',(SELECT jsonb_agg(jsonb_build_array(id,status,sender_id,sent_at,message_id_header) ORDER BY id) FROM campaign_recipients));"
}

$core = Read-CoreFixture $source
docker exec $container pg_dump -U mailforge -Fc -f $backup $source
docker exec $container pg_restore -U mailforge --exit-on-error -d $target $backup
if ((Read-CoreFixture $target) -ne $core) { throw 'The backup restore changed the fixture data.' }

$migrationPath = Join-Path $root 'packages/db/sql'
$migrations = @('init.sql') + (Get-ChildItem $migrationPath -Filter '0*.sql' | Sort-Object Name | ForEach-Object Name)
foreach ($pass in 1,2) {
  $migrations | ForEach-Object { Get-Content -Raw (Join-Path $migrationPath $_) } |
    docker exec -i $container psql -X -U mailforge -d $target -v ON_ERROR_STOP=1 | Out-Null
  if ((Read-CoreFixture $target) -ne $core) { throw "Migration pass $pass changed the fixture data." }
}
$count = docker exec $container psql -X -U mailforge -d $target -Atq -c "SELECT
  (SELECT count(*) FROM mailbox_send_ledger m JOIN campaign_recipients r
    ON m.outbound_id='campaign-'||r.id AND m.sender_id=r.sender_id AND m.accepted_at=r.sent_at
    WHERE m.outcome='accepted'),
  (SELECT count(*) FROM reply_read_states WHERE is_read),
  (SELECT count(*) FROM leads WHERE owner_id IS NULL),
  (SELECT count(*) FROM campaign_recipients WHERE status='queued');"
if ($count -ne '1|1|2|1') { throw "Unexpected backfill counts: $count" }

$env:DATABASE_URL = "postgresql://mailforge:mailforge_secret@127.0.0.1:5434/$target"
$env:MAILFORGE_ADMIN_WORKSPACE = $owner
$env:MAILFORGE_ADMIN_EMAIL = 'rollout-admin@example.test'
$env:MAILFORGE_ADMIN_NAME = 'Rollout Admin'
$env:MAILFORGE_ADMIN_PASSWORD = $fixturePassword
$env:MAILFORGE_ADMIN_MIGRATE = '1'
try {
  node (Join-Path $root 'apps/api/dist/bootstrap-admin.js')
  Push-Location $root
  try {
@"
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createDbClient } = require('@mailforge/db');
const { createIdentityAuth } = require('./apps/api/dist/common/identity-auth');
(async () => {
  const { pool } = createDbClient(process.env.DATABASE_URL);
  try {
    const auth = await createIdentityAuth(pool, randomBytes(32).toString('hex'), 'http://localhost:5173');
    const login = await auth.api.signInEmail({
      body: { email: process.env.MAILFORGE_ADMIN_EMAIL, password: process.env.MAILFORGE_ADMIN_PASSWORD },
    });
    assert.equal(login.user.emailVerified, true);
    assert.equal(login.user.email, process.env.MAILFORGE_ADMIN_EMAIL);
  } finally { await pool.end(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
"@ | node
  } finally {
    Pop-Location
  }
} finally {
  Remove-Item Env:MAILFORGE_ADMIN_PASSWORD
}
$linked = docker exec $container psql -X -U mailforge -d $target -Atq -c 'SELECT count(*) FROM users u JOIN auth_users i ON i.id=u.auth_user_id WHERE i."emailVerified";'
if ($linked -ne '1') { throw 'Legacy identity was not verified and linked.' }
Write-Output "Rollout rehearsal passed. Source $source. Restored and migrated $target. Backup $backup."
