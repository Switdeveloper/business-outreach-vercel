import { sql } from '@vercel/postgres';

export async function query(text, params = []) {
  const result = await sql.query(text, params);
  return result;
}

export async function getSettings() {
  const { rows } = await sql`SELECT * FROM settings`;
  const data = {};
  for (const row of rows) {
    data[row.key] = row.value;
  }
  return data;
}

export async function saveSetting(key, value) {
  await sql`
    INSERT INTO settings (key, value)
    VALUES (${key}, ${value})
    ON CONFLICT (key) DO UPDATE SET value = ${value}
  `;
}

export async function initDB() {
  const fs = require('fs');
  const path = require('path');
  const schema = fs.readFileSync(path.join(process.cwd(), 'sql', 'schema.sql'), 'utf8');
  const statements = schema.split(';').filter(s => s.trim());
  for (const stmt of statements) {
    try {
      await sql.query(stmt);
    } catch (e) {
      // table may already exist
    }
  }
}
