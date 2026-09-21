// One-off setup script — creates the first Trustline admin login, and (if a client
// named "Dhanam Auto Stores" already exists from before logins existed) a staff login
// for it too. Run once via: railway run node prisma/seed-admin.js
// Uses plain CommonJS + bcryptjs directly so it needs no extra build step.
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function upsertUser({ email, password, name, role, clientId }) {
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.upsert({
    where: { email },
    update: { passwordHash, name, role, clientId: clientId ?? null },
    create: { email, passwordHash, name, role, clientId: clientId ?? null },
  });
  console.log(`✔ ${role} login ready: ${user.email}`);
}

async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@trustline.in';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminPassword) {
    console.error('Set SEED_ADMIN_PASSWORD (and optionally SEED_ADMIN_EMAIL) before running this script.');
    process.exit(1);
  }

  await upsertUser({
    email: adminEmail,
    password: adminPassword,
    name: 'Trustline Admin',
    role: 'SUPER_ADMIN',
  });

  const existingClient = await prisma.client.findFirst({ where: { name: 'Dhanam Auto Stores' } });
  if (existingClient) {
    const staffPassword = process.env.SEED_STAFF_PASSWORD || adminPassword;
    await upsertUser({
      email: process.env.SEED_STAFF_EMAIL || 'staff@dhanamauto.in',
      password: staffPassword,
      name: 'Dhanam Auto Stores Staff',
      role: 'CLIENT_STAFF',
      clientId: existingClient.id,
    });
  } else {
    console.log('No "Dhanam Auto Stores" client found — skipping staff login (create clients from /admin instead).');
  }
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
