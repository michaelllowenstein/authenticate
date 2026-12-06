import { before, after } from 'node:test';
import { pool } from '../../db/pool.js';
import { runMigrations } from '../../db/migrations.js';

before(async () => {
  await runMigrations();
});
after(async () => {
  await pool.end();
}); // close the shared pg pool exactly once, after everything

import './auth.flows.test.js';
import './auth.admin.test.js';
import './auth.totp.test.js';
