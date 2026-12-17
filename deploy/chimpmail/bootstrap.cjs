const {createDbClient, users, workspaces} = require('@mailforge/db');
const {provisionVerifiedCredential} = require('../../apps/api/dist/common/identity-auth');
const {randomBytes} = require('node:crypto');
const {writeFileSync} = require('node:fs');

async function bootstrap() {
  const url = new URL(process.env.DATABASE_URL);
  if (url.hostname !== 'postgres' || url.pathname !== '/mailforge') throw Error('Unexpected database');
  const {db,pool} = createDbClient(url.href);
  try {
    const accounts = [
      ['admin','ChimpMail Admin',process.env.INITIAL_ADMIN_EMAIL],
      ['executive','Executive',process.env.INITIAL_EXECUTIVE_EMAIL],
    ];
    if (accounts.some(([, , email]) => !email)) throw Error('Set INITIAL_ADMIN_EMAIL and INITIAL_EXECUTIVE_EMAIL');
    await db.transaction(async tx => {
      if ((await tx.select({id:workspaces.id}).from(workspaces).limit(1)).length)
        throw Error('Only for an empty installation');
      const [workspace] = await tx.insert(workspaces).values({name:'ChimpMail',slug:'chimpmail'}).returning();
      const credentials = {};
      for (const [role,name,email] of accounts) {
        const password = randomBytes(24).toString('base64url');
        const [user] = await tx.insert(users).values({workspaceId:workspace.id,role,name,email,passwordHash:''}).returning();
        await provisionVerifiedCredential(tx,user,password);
        credentials[email] = password;
      }
      writeFileSync('/run/initial/accounts.json',JSON.stringify(credentials),{flag:'wx',mode:0o600});
    });
  } finally { await pool.end(); }
}
bootstrap().catch(() => {console.error('Account setup failed. Check database and private output directory.');process.exitCode=1});
