require('dotenv').config();
const bcrypt = require('bcryptjs');
const { query, one, pool } = require('../src/db');

const ROLES = [
  ['Owner', 'Full system access'],
  ['Sales Manager', 'Sales team and quotation management'],
  ['Salesperson', 'Lead and quotation creation'],
  ['Survey Engineer', 'Site survey and load calculation'],
  ['Accountant', 'Pricing and finance view'],
  ['Warehouse Officer', 'Product and stock view'],
  ['Installation Supervisor', 'Technical review'],
  ['System Admin', 'User and system settings']
];

const USERS = [
  ['Owner', 'owner@solarerp.local', 'Owner'],
  ['Sales Manager', 'salesmanager@solarerp.local', 'Sales Manager'],
  ['Sales One', 'sales1@solarerp.local', 'Salesperson'],
  ['Sales Two', 'sales2@solarerp.local', 'Salesperson'],
  ['Engineer One', 'engineer1@solarerp.local', 'Survey Engineer'],
  ['Engineer Two', 'engineer2@solarerp.local', 'Survey Engineer'],
  ['Accountant', 'accountant@solarerp.local', 'Accountant'],
  ['Warehouse Officer', 'warehouse@solarerp.local', 'Warehouse Officer'],
  ['Installation Supervisor', 'supervisor@solarerp.local', 'Installation Supervisor'],
  ['System Admin', 'admin@solarerp.local', 'System Admin']
];

const CATEGORIES = ['Solar Panel', 'Inverter', 'Battery', 'Mounting Structure', 'Cable',
  'Breaker', 'Combiner Box', 'Protection Device', 'Labour', 'Transportation', 'Other Accessories'];

const PRODUCTS = [
  ['PNL-550', 'Solar Panel 550W Mono', 'Solar Panel', 'pcs', 180000, 250000, 120],
  ['INV-3K', 'Hybrid Inverter 3kW', 'Inverter', 'pcs', 750000, 1050000, 60],
  ['INV-5K', 'Hybrid Inverter 5kW', 'Inverter', 'pcs', 1150000, 1600000, 60],
  ['BAT-5K', 'Lithium Battery 5kWh', 'Battery', 'pcs', 1700000, 2300000, 60],
  ['MNT-SET', 'Mounting Structure Set', 'Mounting Structure', 'set', 90000, 140000, 12],
  ['CBL-DC4', 'Solar DC Cable 4mm', 'Cable', 'meter', 2500, 4000, 12],
  ['BRK-DC', 'DC Breaker', 'Breaker', 'pcs', 25000, 40000, 12],
  ['SPD-1', 'Surge Protection Device', 'Protection Device', 'pcs', 45000, 70000, 12],
  ['LBR-INS', 'Installation Labour', 'Labour', 'job', 150000, 350000, 12],
  ['TRN-DEL', 'Transportation', 'Transportation', 'job', 50000, 100000, 0]
];

async function run() {
  for (const [name, desc] of ROLES) {
    await query(
      'INSERT INTO roles (name, description) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING',
      [name, desc]
    );
  }

  let branch = await one('SELECT id FROM branches LIMIT 1');
  if (!branch) {
    branch = await one(
      `INSERT INTO branches (name, address, phone) VALUES ('Main Branch','Main Office','09XXXXXXXXX') RETURNING id`
    );
    await query(
      `INSERT INTO warehouses (branch_id, name, address) VALUES ($1,'Main Warehouse','Main Warehouse')`,
      [branch.id]
    );
  }

  const hash = bcrypt.hashSync('ChangeMe@123', 10);
  for (const [name, email, roleName] of USERS) {
    const role = await one('SELECT id FROM roles WHERE name=$1', [roleName]);
    await query(
      `INSERT INTO users (branch_id, role_id, name, email, password_hash)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING`,
      [branch.id, role.id, name, email, hash]
    );
  }

  for (const c of CATEGORIES) {
    await query(
      'INSERT INTO product_categories (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
      [c]
    );
  }

  for (const [sku, name, cat, unit, cost, price, warranty] of PRODUCTS) {
    const c = await one('SELECT id FROM product_categories WHERE name=$1', [cat]);
    await query(
      `INSERT INTO products (sku, name, category_id, unit, cost_price, selling_price, warranty_months)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (sku) DO NOTHING`,
      [sku, name, c.id, unit, cost, price, warranty]
    );
  }

  console.log('Seed completed. Login with owner@solarerp.local / ChangeMe@123');
  await pool.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});