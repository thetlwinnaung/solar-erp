require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function query(text, params) {
  const res = await pool.query(text, params);
  return res;
}

async function one(text, params) {
  const res = await pool.query(text, params);
  return res.rows[0] || null;
}

async function many(text, params) {
  const res = await pool.query(text, params);
  return res.rows;
}

async function nextNo(prefix, table, column) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-%`;
  const row = await one(
    `SELECT COUNT(*)::int AS c FROM ${table} WHERE ${column} LIKE $1`,
    [like]
  );
  const seq = String((row ? row.c : 0) + 1).padStart(4, '0');
  return `${prefix}-${year}-${seq}`;
}

module.exports = { pool, query, one, many, nextNo };