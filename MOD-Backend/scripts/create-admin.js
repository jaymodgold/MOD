// Creates the first Admin from ADMIN_* settings in .env. Safe to run again: it stops if the
// username already exists. The admin must change the password at first sign-in.
import { prisma } from '../src/config/prisma.js';
import { hashPassword, passwordSchema } from '../src/utils/password.js';
import { writeAudit } from '../src/utils/audit.js';

const { ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_FIRST_NAME = 'System', ADMIN_LAST_NAME = 'Admin' } = process.env;

if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
  console.error('Set ADMIN_USERNAME and ADMIN_PASSWORD in .env first.');
  process.exit(1);
}
const check = passwordSchema.safeParse(ADMIN_PASSWORD);
if (!check.success) {
  console.error(`ADMIN_PASSWORD: ${check.error.issues.map((i) => i.message).join(' ')}`);
  process.exit(1);
}

const username = ADMIN_USERNAME.trim().toLowerCase();
try {
  if (await prisma.user.findUnique({ where: { username } })) {
    console.log(`User "${username}" already exists. Nothing changed.`);
  } else {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'ADMIN' } });
    const password_hash = await hashPassword(ADMIN_PASSWORD);
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { username, first_name: ADMIN_FIRST_NAME, last_name: ADMIN_LAST_NAME, password_hash, must_change_password: true },
      });
      await tx.user_role.create({ data: { user_id: user.id, role_id: role.id, module: 'all' } });
      await writeAudit(tx, { userId: null, action: 'create_admin', tableName: 'user', recordId: user.id, changes: { username } });
    });
    console.log(`Admin "${username}" created. Sign in and change the password.`);
  }
} finally {
  await prisma.$disconnect();
}
