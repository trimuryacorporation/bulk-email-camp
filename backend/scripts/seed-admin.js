const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');
const backendEnv = path.resolve(__dirname, '../.env');
const projectEnv = path.resolve(__dirname, '../../.env');
dotenv.config({ path: fs.existsSync(backendEnv) ? backendEnv : projectEnv });

const { connectDatabase } = require('../src/database');
const { User } = require('../src/models');
const bcrypt = require('bcryptjs');

async function main() {
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || process.env.ADMIN_EMAIL)?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || 'Platform Administrator';
  if (!email || !password || password.length < 8) {
    throw new Error('Set an admin email and password of at least 8 characters.');
  }
  await connectDatabase();
  const passwordHash = await bcrypt.hash(password, 12);
  await User.updateOne(
    { email },
    { $set: { role: 'SUPER_ADMIN' }, $setOnInsert: { email, name, passwordHash } },
    { upsert: true },
  );
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => require('mongoose').disconnect());
