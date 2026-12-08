/**
 * One-off database change for the check-in rework (Dec 2026):
 *   - Attendance: renames day_11_july / day_12_july / day_13_july → day1 / day2 / day3 (data kept)
 *   - Attendance: adds day1At / day2At / day3At (time each person was first marked present)
 *   - ConferenceEdition: adds checkinOpenDay (the QR check-in on/off switch)
 *
 * DO NOT use `prisma db push` for this change. Prisma can't tell a rename from a
 * replacement: it would drop the old day columns (deleting every attendance
 * flag) and add empty new ones. Run this script instead; afterwards the schema
 * matches prisma/schema.prisma and `db push` has nothing left to do.
 *
 * What it does, in order:
 *   1. Copies the Attendance table to a backup table.
 *   2. In one transaction: renames the columns, adds the new ones, then compares
 *      every row against the backup. Any missing or changed row → the whole
 *      change is rolled back and the backup is kept.
 *   3. Only after the change is committed and verified, drops the backup.
 *
 * Run:
 *   node scripts/rename-attendance-columns.js          (DATABASE_URL — local/dev)
 *   node scripts/rename-attendance-columns.js --prod   (PROD_DATABASE_URL — production)
 *
 * Neon "-pooler" hosts are swapped for the direct host automatically, because
 * the pooler can't hold the table lock. Safe to re-run: finished steps are skipped.
 */

require('dotenv').config();
const { Client } = require('pg');

const BACKUP = 'Attendance_backup_before_rename';
const RENAMES = { day_11_july: 'day1', day_12_july: 'day2', day_13_july: 'day3' };
const NEW_ATTENDANCE_COLUMNS = ['day1At', 'day2At', 'day3At'];

function directUrl(raw) {
  const url = new URL(raw);
  url.hostname = url.hostname.replace('-pooler', '');
  return url.toString();
}

async function columnsOf(client, table) {
  const { rows } = await client.query(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
    [table],
  );
  return rows.map(r => r.column_name);
}

async function tableExists(client, table) {
  const { rows } = await client.query('SELECT to_regclass($1) AS t', [`"${table}"`]);
  return rows[0].t !== null;
}

async function dayCounts(client, table, [d1, d2, d3]) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS rows,
            count(*) FILTER (WHERE "${d1}")::int AS day1,
            count(*) FILTER (WHERE "${d2}")::int AS day2,
            count(*) FILTER (WHERE "${d3}")::int AS day3
       FROM "${table}"`,
  );
  return rows[0];
}

async function addNewColumns(client) {
  for (const col of NEW_ATTENDANCE_COLUMNS) {
    await client.query(`ALTER TABLE "Attendance" ADD COLUMN IF NOT EXISTS "${col}" TIMESTAMP(3)`);
  }
  await client.query('ALTER TABLE "ConferenceEdition" ADD COLUMN IF NOT EXISTS "checkinOpenDay" TEXT');
}

async function main() {
  const envVar = process.argv.includes('--prod') ? 'PROD_DATABASE_URL' : 'DATABASE_URL';
  if (!process.env[envVar]) throw new Error(`${envVar} is not set`);
  const url = directUrl(process.env[envVar]);
  const { hostname, pathname } = new URL(url);
  console.log(`Database (${envVar}): ${hostname}${pathname}\n`);

  const client = new Client({ connectionString: url });
  await client.connect();

  try {
    const cols = await columnsOf(client, 'Attendance');
    const oldPresent = Object.keys(RENAMES).filter(c => cols.includes(c));
    const newPresent = Object.values(RENAMES).filter(c => cols.includes(c));

    // ── Already renamed: just make sure the new columns exist ─────────
    if (oldPresent.length === 0 && newPresent.length === 3) {
      console.log('Day columns are already renamed — skipping the rename.');
      await addNewColumns(client);
      console.log('New columns present. Nothing else to do.');
      return;
    }
    if (oldPresent.length !== 3 || newPresent.length !== 0) {
      throw new Error(`Unexpected column state (old: ${oldPresent.join(', ') || 'none'}; new: ${newPresent.join(', ') || 'none'}). Nothing changed — inspect the table by hand.`);
    }
    if (await tableExists(client, BACKUP)) {
      throw new Error(`Backup table "${BACKUP}" already exists from an earlier run. Nothing changed — check it, drop it, then re-run.`);
    }

    // ── 1. Backup ───────────────────────────────────────────────────────
    await client.query(`CREATE TABLE "${BACKUP}" AS TABLE "Attendance"`);
    const before = await dayCounts(client, BACKUP, Object.keys(RENAMES));
    console.log(`1. Backup made: "${BACKUP}" — ${before.rows} rows (day 1: ${before.day1}, day 2: ${before.day2}, day 3: ${before.day3})`);

    // ── 2. Rename + add + verify, all-or-nothing ────────────────────────
    await client.query('BEGIN');
    try {
      await client.query("SET LOCAL lock_timeout = '15s'");
      // Hold off writes so the comparison below sees a stable table
      await client.query('LOCK TABLE "Attendance" IN EXCLUSIVE MODE');

      for (const [from, to] of Object.entries(RENAMES)) {
        await client.query(`ALTER TABLE "Attendance" RENAME COLUMN "${from}" TO "${to}"`);
      }
      await addNewColumns(client);

      // Every backup row must exist in Attendance with identical values in every
      // column (renamed columns compared to their new names).
      const backupCols = await columnsOf(client, BACKUP);
      const differs = backupCols
        .map(c => `a."${RENAMES[c] ?? c}" IS DISTINCT FROM b."${c}"`)
        .join(' OR ');
      const { rows: [check] } = await client.query(
        `SELECT count(*) FILTER (WHERE a.id IS NULL)::int AS missing,
                count(*) FILTER (WHERE a.id IS NOT NULL AND (${differs}))::int AS changed
           FROM "${BACKUP}" b LEFT JOIN "Attendance" a ON a.id = b.id`,
      );
      const after = await dayCounts(client, 'Attendance', Object.values(RENAMES));

      if (check.missing > 0 || check.changed > 0) {
        throw new Error(`Verification failed: ${check.missing} rows missing, ${check.changed} rows changed.`);
      }
      if (after.day1 < before.day1 || after.day2 < before.day2 || after.day3 < before.day3) {
        throw new Error(`Verification failed: day counts dropped (before ${JSON.stringify(before)}, after ${JSON.stringify(after)}).`);
      }

      await client.query('COMMIT');
      console.log('2. Columns renamed (day_11_july → day1, day_12_july → day2, day_13_july → day3)');
      console.log('   Added Attendance.day1At / day2At / day3At and ConferenceEdition.checkinOpenDay');
      console.log(`   Verified: all ${before.rows} backed-up rows present and identical`);
      console.log(`   Now: ${after.rows} rows (day 1: ${after.day1}, day 2: ${after.day2}, day 3: ${after.day3})`);
    } catch (err) {
      await client.query('ROLLBACK');
      console.error(`\nRolled back — the Attendance table is exactly as it was. Backup kept in "${BACKUP}".`);
      throw err;
    }

    // ── 3. Drop the backup (only reached after a verified commit) ───────
    await client.query(`DROP TABLE "${BACKUP}"`);
    console.log(`3. Backup "${BACKUP}" deleted.\n\nDone.`);
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error(`\nERROR: ${err.message}`);
  process.exit(1);
});
