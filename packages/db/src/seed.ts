import { createDbClient, leads, listLeads, lists, templates, warmupPlans, workspaces } from './index';

async function seed() {
  const dbUrl =
    process.env.DATABASE_URL ?? 'postgresql://mailforge:mailforge_secret@localhost:5432/mailforge';
  const { db, pool } = createDbClient(dbUrl);

  const [ws] = await db
    .insert(workspaces)
    .values({
      id: '00000000-0000-0000-0000-000000000001',
      name: 'MailForge Production Workspace',
      slug: 'mailforge-prod',
    })
    .onConflictDoNothing()
    .returning();

  const workspaceId = ws?.id ?? '00000000-0000-0000-0000-000000000001';

  const [webList, seoList] = await db
    .insert(lists)
    .values([
      { workspaceId, name: 'Web Development Agencies', description: 'Founders & CTOs needing custom web engineering' },
      { workspaceId, name: 'SEO & Growth Leads', description: 'SaaS and e-commerce teams scaling organic search' },
    ])
    .returning();

  const insertedLeads = await db
    .insert(leads)
    .values([
      {
        workspaceId,
        email: 'alex@acme-web.io',
        firstName: 'Alex',
        lastName: 'Rivera',
        company: 'Acme Web Studio',
        website: 'https://acme-web.io',
        phone: '+1-415-555-0192',
        customFields: { niche: 'Web Development', city: 'San Francisco' },
      },
      {
        workspaceId,
        email: 'priya@rankboost.co',
        firstName: 'Priya',
        lastName: 'Nair',
        company: 'RankBoost SEO',
        website: 'https://rankboost.co',
        phone: '+91-98110-55102',
        customFields: { niche: 'SEO', city: 'Bengaluru' },
      },
    ])
    .onConflictDoNothing()
    .returning();

  if (insertedLeads.length > 0 && webList && seoList) {
    await db
      .insert(listLeads)
      .values([
        { listId: webList.id, leadId: insertedLeads[0].id },
        { listId: seoList.id, leadId: insertedLeads[0].id },
        { listId: seoList.id, leadId: insertedLeads[1]?.id ?? insertedLeads[0].id },
      ])
      .onConflictDoNothing();
  }

  await db.insert(warmupPlans).values([
    {
      workspaceId,
      name: 'Conservative Cold Inbox (5 -> 50)',
      isShared: true,
      startDailyCap: 5,
      dailyIncrement: 3,
      maxDailyCap: 50,
      customSchedule: [
        { day: 1, maxSends: 5 },
        { day: 2, maxSends: 8 },
        { day: 3, maxSends: 10 },
        { day: 7, maxSends: 20 },
        { day: 14, maxSends: 35 },
        { day: 21, maxSends: 50 },
      ],
    },
  ]);

  await db.insert(templates).values([
    {
      workspaceId,
      name: 'Web Performance Audit Pitch',
      subject: 'Quick Core Web Vitals note for {{business_name}}',
      editorMode: 'visual',
      htmlContent:
        '<p>Hi {{first_name | default: "there"}},</p><p>I ran a quick audit on <strong>{{domain}}</strong> and saved the notes at /audit/{{business_slug}}.</p>',
    },
  ]);

  console.log(`Seeded workspace ${workspaceId} with lists, leads, warmup plan, and starter template.`);
  await pool.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
