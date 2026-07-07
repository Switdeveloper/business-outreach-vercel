import { Pool } from '@neondatabase/serverless';

let pool;

function getPool() {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.POSTGRES_URL });
  }
  return pool;
}

export async function query(text, params = []) {
  const client = await getPool().connect();
  try {
    return await client.query(text, params);
  } finally {
    client.release();
  }
}

export async function getSettings() {
  const { rows } = await query('SELECT * FROM settings');
  const data = {};
  for (const row of rows) data[row.key] = row.value;
  return data;
}

export async function saveSetting(key, value) {
  await query(
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
    [key, value]
  );
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS scrapes (
  id SERIAL PRIMARY KEY,
  status VARCHAR(20) DEFAULT 'pending',
  category VARCHAR(200) NOT NULL,
  city VARCHAR(200) NOT NULL,
  country VARCHAR(10) NOT NULL,
  max_results INTEGER DEFAULT 20,
  apify_run_id VARCHAR(100) DEFAULT '',
  total_leads INTEGER DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  scrape_id INTEGER NOT NULL REFERENCES scrapes(id) ON DELETE CASCADE,
  name VARCHAR(300) DEFAULT '',
  email VARCHAR(300) DEFAULT '',
  phone VARCHAR(100) DEFAULT '',
  website VARCHAR(500) DEFAULT '',
  rating REAL DEFAULT 0,
  address TEXT DEFAULT '',
  profile_json JSONB DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  scrape_id INTEGER NOT NULL REFERENCES scrapes(id) ON DELETE CASCADE,
  provider VARCHAR(20) DEFAULT 'openrouter',
  model_used VARCHAR(200) DEFAULT '',
  webhook_url VARCHAR(500) DEFAULT '',
  custom_instructions TEXT DEFAULT '',
  content TEXT DEFAULT '',
  subject VARCHAR(500) DEFAULT '',
  status VARCHAR(20) DEFAULT 'draft',
  error TEXT DEFAULT '',
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS task_progress (
  id SERIAL PRIMARY KEY,
  task_type VARCHAR(50) NOT NULL,
  ref_id INTEGER DEFAULT 0,
  total INTEGER DEFAULT 0,
  completed INTEGER DEFAULT 0,
  failed INTEGER DEFAULT 0,
  status VARCHAR(20) DEFAULT 'running',
  error TEXT DEFAULT ''
);
`;

export async function initDB() {
  for (const stmt of SCHEMA_SQL.split(';').filter(s => s.trim())) {
    try { await query(stmt); } catch (e) { /* may already exist */ }
  }
}
