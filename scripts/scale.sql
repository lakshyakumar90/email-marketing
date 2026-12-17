\set ON_ERROR_STOP on
\timing on
BEGIN;
INSERT INTO workspaces(name,slug) VALUES ('Scale','scale-fixture') RETURNING id AS ws \gset
INSERT INTO templates(workspace_id,name,subject,html_content) VALUES (:'ws','Scale','Test','Test') RETURNING id AS tpl \gset
INSERT INTO campaigns(workspace_id,name,template_id,status) VALUES (:'ws','Scale',:'tpl','paused') RETURNING id AS cid \gset
WITH identities AS (
 INSERT INTO contact_identities(canonical_email)
 SELECT gen_random_uuid()::text || '@example.invalid' FROM generate_series(1,200000)
 RETURNING id,canonical_email
), contacts AS (
 INSERT INTO leads(workspace_id,email,identity_id)
 SELECT :'ws',canonical_email,id FROM identities RETURNING id
)
INSERT INTO campaign_recipients(campaign_id,lead_id,scheduled_send_at,next_attempt_at)
SELECT :'cid',id,now(),CASE WHEN row_number() OVER () <= 190000 THEN now()+interval '1 day' END FROM contacts;
INSERT INTO tracking_events(workspace_id,campaign_id,recipient_id,event_type)
SELECT :'ws',:'cid',id,'open' FROM campaign_recipients WHERE campaign_id=:'cid';
ANALYZE campaign_recipients;
EXPLAIN (ANALYZE,BUFFERS)
SELECT id,lead_id FROM campaign_recipients WHERE campaign_id=:'cid' AND status='queued'
AND greatest(coalesce(scheduled_send_at,created_at),next_attempt_at)<=now()
ORDER BY greatest(coalesce(scheduled_send_at,created_at),next_attempt_at),id LIMIT 25;
ROLLBACK;
