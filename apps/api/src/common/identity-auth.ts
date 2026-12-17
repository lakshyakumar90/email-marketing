import { randomUUID } from 'node:crypto';
import type { Database } from '@mailforge/db';
import { sql } from 'drizzle-orm';
import { sendIdentityLink } from './identity-email';
import type { Pool } from 'pg';

export async function createIdentityAuth(pool: Pool, secret: string, origin: string) {
  const { betterAuth } = await import('better-auth');
  return betterAuth({
    database: pool,
    secret,
    baseURL: origin,
    basePath: '/api/v1/auth',
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: 14,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, token }) {
        try {
          await sendIdentityLink({ email: user.email, origin, purpose: 'reset', token });
        } catch {
          // Keep the reset response identical for existing and unknown accounts.
        }
      },
    },
    user: { modelName: 'auth_users' },
    account: { modelName: 'auth_accounts' },
    session: { modelName: 'auth_sessions' },
    verification: { modelName: 'auth_verifications' },
    advanced: { defaultCookieAttributes: { sameSite: 'strict' } },
  });
}

export async function provisionVerifiedCredential(
  db: Pick<Database, 'execute'>,
  member: { id: string; email: string; name: string },
  password: string,
) {
  const { hashPassword } = await import('better-auth/crypto');
  const passwordHash = await hashPassword(password);
  const identity = randomUUID();

  await db.execute(sql`
    INSERT INTO auth_users (id, email, name, "emailVerified")
    VALUES (${identity}, ${member.email}, ${member.name}, true)
  `);
  await db.execute(sql`
    INSERT INTO auth_accounts (id, "accountId", "providerId", "userId", password)
    VALUES (${randomUUID()}, ${identity}, 'credential', ${identity}, ${passwordHash})
  `);
  const linked = await db.execute(sql`
    UPDATE users SET auth_user_id = ${identity}
    WHERE id = ${member.id} AND auth_user_id IS NULL
    RETURNING id
  `);
  if (!linked.rows.length) throw new Error('Membership already has an identity');
}
