// One-off: add ab_tests.before_periods for time-series launch parity.
// Usage: node apps/server/scripts/add_ab_tests_before_periods.mjs
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const c = await mysql.createConnection({
  host: process.env.ARGOS_DB_HOST,
  user: process.env.ARGOS_DB_USER,
  password: process.env.ARGOS_DB_PASSWORD,
  database: process.env.ARGOS_DB_NAME,
  port: Number(process.env.ARGOS_DB_PORT || 3306),
});

const [cols] = await c.query("SHOW COLUMNS FROM ab_tests LIKE 'before_periods'");
if (cols.length) {
  console.log('before_periods already exists');
} else {
  await c.query(
    'ALTER TABLE ab_tests ADD COLUMN before_periods JSON NULL AFTER forecast_enabled',
  );
  console.log('Added before_periods column');
}
await c.end();
