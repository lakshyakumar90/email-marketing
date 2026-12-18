import { eq, sql } from 'drizzle-orm';
import type { Database } from './client';
import { senderAccounts } from './schema';

export async function reserveMailboxSend(
  db: Database,
  senderId: string,
  outboundId: string,
  cap: number,
): Promise<{ state: 'reserved' | 'duplicate' | 'inactive' } | { state: 'waiting'; nextSendAt: Date }> {
  return db.transaction(async tx => {
    const [sender] = await tx.select({
      active: senderAccounts.isActive,
      dailyLimit: senderAccounts.dailyLimit,
      workspaceId: senderAccounts.workspaceId,
      fromEmail: senderAccounts.fromEmail,
      physicalMailboxKey: senderAccounts.physicalMailboxKey,
      cooldownUntil: senderAccounts.cooldownUntil,
    }).from(senderAccounts).where(eq(senderAccounts.id, senderId)).for('update');
    if (!sender?.active) return { state: 'inactive' };
    if (sender.cooldownUntil && sender.cooldownUntil.getTime() > Date.now()) {
      return { state: 'waiting', nextSendAt: sender.cooldownUntil };
    }

    const existing = await tx.execute(sql`
      SELECT 1 FROM mailbox_send_ledger WHERE outbound_id = ${outboundId}
    `);
    if (existing.rows.length) return { state: 'duplicate' };

    const physicalKey = (sender.physicalMailboxKey ?? sender.fromEmail).trim().toLowerCase();
    // Different sender rows can represent one mailbox. Serialize the shared quota check.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${sender.workspaceId + ':' + physicalKey}, 0))`);
    const limit = Math.max(1, Math.min(cap, sender.dailyLimit));
    const window = await tx.execute<{ slot: Date }>(sql`
      SELECT coalesce(l.accepted_at, l.reserved_at) + interval '24 hours' AS slot
      FROM mailbox_send_ledger l
      JOIN sender_accounts s ON s.id = l.sender_id
      WHERE s.workspace_id = ${sender.workspaceId}
        AND coalesce(s.physical_mailbox_key, trim(lower(s.from_email))) = ${physicalKey}
        AND coalesce(l.accepted_at, l.reserved_at) > now() - interval '24 hours'
      ORDER BY coalesce(l.accepted_at, l.reserved_at) DESC
      LIMIT ${limit}
    `);
    if (window.rows.length === limit) return { state: 'waiting', nextSendAt: new Date(window.rows[limit - 1].slot) };

    const result = await tx.execute(sql`
      INSERT INTO mailbox_send_ledger (outbound_id, sender_id)
      VALUES (${outboundId}, ${senderId}) ON CONFLICT DO NOTHING RETURNING outbound_id
    `);
    if (result.rows.length) {
      await tx.update(senderAccounts).set({ lastUsedAt: new Date() }).where(eq(senderAccounts.id, senderId));
      return { state: 'reserved' };
    }
    return { state: 'duplicate' };
  });
}

export async function finishMailboxSend(db: Pick<Database, 'execute'>, outboundId: string, acceptedAt?: Date) {
  await db.execute(sql`
    UPDATE mailbox_send_ledger
    SET outcome = ${acceptedAt ? 'accepted' : 'uncertain'}, accepted_at = ${acceptedAt ?? null}
    WHERE outbound_id = ${outboundId} AND outcome = 'submitting'
  `);
}

export async function getMailboxWindow(db: Pick<Database, 'execute'>, senderId: string, cap: number) {
  const { rows } = await db.execute<{ used: number; next_slot: Date | null }>(sql`
    WITH target AS (
      SELECT workspace_id, coalesce(physical_mailbox_key, trim(lower(from_email))) AS physical_key
      FROM sender_accounts WHERE id = ${senderId}
    ),
    slots AS (
      SELECT coalesce(l.accepted_at, l.reserved_at) + interval '24 hours' AS available_at,
        row_number() OVER (ORDER BY coalesce(l.accepted_at, l.reserved_at) DESC) AS slot_number
      FROM mailbox_send_ledger l
      JOIN sender_accounts s ON s.id = l.sender_id
      JOIN target t ON t.workspace_id = s.workspace_id
        AND coalesce(s.physical_mailbox_key, trim(lower(s.from_email))) = t.physical_key
      WHERE coalesce(l.accepted_at, l.reserved_at) > now() - interval '24 hours'
    )
    SELECT count(*)::integer AS used,
      max(available_at) FILTER (WHERE slot_number = ${cap}) AS next_slot
    FROM slots
  `);
  return { used: rows[0].used, remaining: Math.max(0, cap - rows[0].used), nextSendAt: rows[0].next_slot ? new Date(rows[0].next_slot) : null };
}

export async function setMailboxCooldown(db: Pick<Database, 'execute'>, senderId: string, until: Date) {
  await db.execute(sql`
    UPDATE sender_accounts SET cooldown_until = greatest(cooldown_until, ${until}::timestamptz) WHERE id = ${senderId}
  `);
}

export async function releaseMailboxSend(db: Pick<Database, 'execute'>, outboundId: string) {
  await db.execute(sql`DELETE FROM mailbox_send_ledger WHERE outbound_id = ${outboundId} AND outcome = 'submitting'`);
}
