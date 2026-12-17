import { sql } from 'drizzle-orm';

export function executiveGrant(workspaceId: string, memberId: string, kind: 'sender' | 'template', resourceId: unknown) {
  return sql`EXISTS (
    SELECT 1 FROM executive_resource_grants g JOIN users u ON u.id = g.member_id
    WHERE g.workspace_id = ${workspaceId} AND g.member_id = ${memberId}
      AND g.kind = ${kind} AND g.resource_id = ${resourceId}
      AND u.workspace_id = g.workspace_id AND u.role = 'executive' AND u.disabled_at IS NULL
      AND u.auth_user_id IS NOT NULL
  )`;
}

export function executiveReplyScope(workspaceId: string, memberId: string) {
  return sql`EXISTS (
    SELECT 1 FROM campaign_recipients r
    JOIN campaigns c ON c.id = r.campaign_id
    JOIN leads p ON p.id = r.lead_id
    JOIN users u ON u.id = c.owner_id
    WHERE r.id = replies.recipient_id AND r.campaign_id = replies.campaign_id
      AND r.lead_id = replies.lead_id AND c.workspace_id = ${workspaceId}
      AND p.workspace_id = c.workspace_id AND p.owner_id = c.owner_id
      AND c.owner_id = ${memberId} AND p.status <> 'qualified'
      AND u.workspace_id = c.workspace_id AND u.role = 'executive'
      AND u.disabled_at IS NULL AND u.auth_user_id IS NOT NULL
  )`;
}
