import 'reflect-metadata';
import { createDbClient, users, workspaces } from '@mailforge/db';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { provisionVerifiedCredential } from './common/identity-auth';
import { hashPassword, verifyPassword } from './modules/auth.module';

async function bootstrapAdmin() {
  const config = z.object({
    DATABASE_URL: z.string().min(1),
    MAILFORGE_ADMIN_WORKSPACE: z.string().uuid(),
    MAILFORGE_ADMIN_EMAIL: z.string().trim().email().transform(value => value.toLowerCase()),
    MAILFORGE_ADMIN_NAME: z.string().trim().min(2).max(120),
    MAILFORGE_ADMIN_PASSWORD: z.string().min(14).max(128),
  }).safeParse(process.env);
  if (!config.success) throw new Error('Invalid admin bootstrap configuration');

  const settings = config.data;
  const { db, pool } = createDbClient(settings.DATABASE_URL);
  try {
    await db.transaction(async tx => {
      const [workspace] = await tx.select({ id: workspaces.id }).from(workspaces)
        .where(eq(workspaces.id, settings.MAILFORGE_ADMIN_WORKSPACE)).for('update');
      if (!workspace) throw new Error('Workspace does not exist');
      const administrators = await tx.select().from(users)
        .where(and(eq(users.workspaceId, workspace.id), inArray(users.role, ['owner', 'admin'])));
      if (administrators.length) {
        const existing = administrators.find(member => member.email === settings.MAILFORGE_ADMIN_EMAIL);
        if (process.env.MAILFORGE_ADMIN_MIGRATE !== '1' || !existing || existing.authUserId ||
            !verifyPassword(settings.MAILFORGE_ADMIN_PASSWORD, existing.passwordHash)) {
          throw new Error('Workspace already has an administrator');
        }
        await provisionVerifiedCredential(tx, existing, settings.MAILFORGE_ADMIN_PASSWORD);
        return;
      }

      const [created] = await tx.insert(users).values({
        workspaceId: workspace.id,
        email: settings.MAILFORGE_ADMIN_EMAIL,
        name: settings.MAILFORGE_ADMIN_NAME,
        passwordHash: hashPassword(settings.MAILFORGE_ADMIN_PASSWORD),
        role: 'admin',
      }).onConflictDoNothing().returning();
      if (!created) throw new Error('Email is already registered');
      await provisionVerifiedCredential(tx, created, settings.MAILFORGE_ADMIN_PASSWORD);
    });
    console.log('Administrator identity provisioned');
  } finally {
    await pool.end();
  }
}

void bootstrapAdmin().catch((error: unknown) => {
  const message = error instanceof Error && [
    'Invalid admin bootstrap configuration',
    'Workspace does not exist',
    'Workspace already has an administrator',
    'Email is already registered',
  ].includes(error.message) ? error.message : 'Database operation failed';
  console.error(message);
  process.exitCode = 1;
});

