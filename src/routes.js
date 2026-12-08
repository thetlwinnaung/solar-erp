const express = require('express');
const bcrypt = require('bcryptjs');
const { one, many, query, nextNo } = require('./db');
const { sign, authRequired, can, require_, log } = require('./auth');
const { calculate, quotationTotals, round } = require('./calc');

const router = express.Router();

/* ---------- AUTH ---------- */

router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const user = await one(
    `SELECT u.*, r.name AS role_name FROM users u
     JOIN roles r ON r.id = u.role_id WHERE lower(u.email) = lower($1)`,
    [email]
  );
  if (!user || !user.is_active) {
    return res.status(401).json({ error: 'Invalid login' });
  }
  const ok = bcrypt.compareSync(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Invalid login' });

  await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
  await log(user.id, 'user', user.id, 'login', null);

  res.json({
    token: sign(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role_name }
  });
});

router.get('/auth/me', authRequired, (req, res) => {
  res.json({ id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role_name });
});

router.post('/auth/change-password', authRequired, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!new_password || new_password.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  const user = await one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!bcrypt.compareSync(current_password || '', user.password_hash)) {
    return res.status(400).json({ error: 'Current password is wrong' });
  }
  const hash = bcrypt.hashSync(new_password, 10);
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
  await log(req.user.id, 'user', req.user.id, 'change_password', null);
  res.json({ ok: true });
});

/* ---------- USERS ---------- */

router.get('/users', authRequired, async (req, res) => {
  const rows = await many(
    `SELECT u.id, u.name, u.email, u.phone, u.is_active, u.last_login_at, r.name AS role_name
     FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.id`
  );
  res.json(rows);
});

router.get('/roles', authRequired, async (req, res) => {
  res.json(await many('SELECT id, name FROM roles ORDER BY id'));
});

router.post('/users', authRequired, require_('users.manage'), async (req, res) => {
  const { name, email, phone, role_id, password } = req.body;
  if (!name || !email || !role_id || !password) {
    return res.status(400).json({ error: 'Name, email, role and password are required' });
  }
  const exists = await one('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (exists) return res.status(400).json({ error: 'Email already exists' });

  const hash = bcrypt.hashSync(password, 10);
  const row = await one(
    `INSERT INTO users (branch_id, role_id, name, email, phone, password_hash)
     VALUES (1, $1, $2, $3, $4, $5) RETURNING id`,
    [role_id, name, email, phone || null, hash]
  );
  await log(req.user.id, 'user', row.id, 'create_user', name);
  res.json({ id: row.id });
});

router.patch('/users/:id/toggle', authRequired, require_('users.manage'), async (req, res) => {
  if (Number(req.params.id) === req.user.id) {
    return res.status(400).json({ error: 'You cannot deactivate your own account' });
  }
  const row = await one(
    'UPDATE users SET is_active = NOT is_active WHERE id = $1 RETURNING is_active',
    [req.params.id]
  );
  res.json(row);
});

/* ---------- DASHBOARD ---------- */

router.get('/dashboard/summary', authRequired, async (req, res) => {
  const mine = req.user.role_name === 'Salesperson';
  const filter = mine ? 'WHERE assigned_salesperson_id = $1' : '';
  const params = mine ? [req.user.id] : [];

  const leadStats = await one(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE date_trunc('month', created_at) = date_trunc('month', CURRENT_DATE))::int AS this_month,
       COUNT(*) FILTER (WHERE status = 'Won')::int AS won,
       COUNT(*) FILTER (WHERE status = 'Lost')::int AS lost,
       COUNT(*) FILTER (WHERE next_followup_date <= CURRENT_DATE AND status NOT IN ('Won','Lost'))::int AS followups_due
     FROM leads ${filter}`,
    params
  );

  const surveyStats = await one(
    `SELECT COUNT(*) FILTER (WHERE status IN ('Draft','Submitted'))::int AS pending,
            COUNT(*) FILTER (WHERE status = 'Approved')::int AS approved
     FROM site_surveys`
  );

  const quoteStats = await one(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'Sent')::int AS sent,
            COUNT(*) FILTER (WHERE status = 'Approved')::int AS approved,
            COALESCE(SUM(grand_total) FILTER (WHERE status = 'Approved'),0) AS approved_value
     FROM quotations`
  );

  const byStatus = await many(
    `SELECT status, COUNT(*)::int AS count FROM leads ${filter} GROUP BY status ORDER BY count DESC`,
    params
  );

  const bySource = await many(
    `SELECT COALESCE(lead_source,'Unknown') AS source, COUNT(*)::int AS count
     FROM leads ${filter} GROUP BY source ORDER BY count DESC`,
    params
  );

  const followups = await many(
    `SELECT l.id, l.lead_no, l.customer_name, l.phone, l.next_followup_date, l.status
     FROM leads l
     ${mine ? 'WHERE l.assigned_salesperson_id = $1 AND' : 'WHERE'}
       l.next_followup_date <= CURRENT_DATE + 3 AND l.status NOT IN ('Won','Lost')
     ORDER BY l.next_followup_date ASC LIMIT 10`,
    params
  );

  res.json({ leadStats, surveyStats, quoteStats, byStatus, bySource, followups });
});

/* ---------- LEADS ---------- */

router.get('/leads', authRequired, require_('leads.read'), async (req, res) => {
  const { q, status } = req.query;
  const where = [];
  const params = [];

  if (req.user.role_name === 'Salesperson') {
    params.push(req.user.id);
    where.push(`l.assigned_salesperson_id = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    where.push(`(l.customer_name ILIKE $${params.length} OR l.phone ILIKE $${params.length} OR l.lead_no ILIKE $${params.length})`);
  }
  if (status) {
    params.push(status);
    where.push(`l.status = $${params.length}`);
  }

  const rows = await many(
    `SELECT l.*, u.name AS salesperson
     FROM leads l LEFT JOIN users u ON u.id = l.assigned_salesperson_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY l.created_at DESC LIMIT 300`,
    params
  );
  res.json(rows);
});

router.post('/leads', authRequired, require_('leads.write'), async (req, res) => {
  const b = req.body;
  if (!b.customer_name || !b.phone || !b.lead_source) {
    return res.status(400).json({ error: 'Customer name, phone and lead source are required' });
  }
  const leadNo = await nextNo('LEAD', 'leads', 'lead_no');
  const salesId = b.assigned_salesperson_id || req.user.id;

  const row = await one(
    `INSERT INTO leads (lead_no, customer_name, phone, address, township, customer_type,
       lead_source, interested_system, monthly_electricity_bill, current_problem,
       assigned_salesperson_id, next_followup_date, status, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'New',$13,$14) RETURNING *`,
    [leadNo, b.customer_name, b.phone, b.address, b.township, b.customer_type,
     b.lead_source, b.interested_system, b.monthly_electricity_bill || null,
     b.current_problem, salesId, b.next_followup_date || null, b.notes, req.user.id]
  );
  await log(req.user.id, 'lead', row.id, 'create', leadNo);
  res.json(row);
});

router.get('/leads/:id', authRequired, require_('leads.read'), async (req, res) => {
  const lead = await one(
    `SELECT l.*, u.name AS salesperson FROM leads l
     LEFT JOIN users u ON u.id = l.assigned_salesperson_id WHERE l.id = $1`,
    [req.params.id]
  );
  if (!lead) return res.status(404).json({ error: 'Lead not found' });

  const surveys = await many(
    'SELECT id, survey_no, survey_date, status FROM site_surveys WHERE lead_id = $1 ORDER BY id DESC',
    [req.params.id]
  );
  const quotations = await many(
    'SELECT id, quotation_no, quotation_date, grand_total, status FROM quotations WHERE lead_id = $1 ORDER BY id DESC',
    [req.params.id]
  );
  const logs = await many(
    `SELECT a.action, a.detail, a.created_at, u.name AS user_name
     FROM activity_logs a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.entity_type = 'lead' AND a.entity_id = $1 ORDER BY a.id DESC LIMIT 20`,
    [req.params.id]
  );
  res.json({ lead, surveys, quotations, logs });
});

router.put('/leads/:id', authRequired, require_('leads.write'), async (req, res) => {
  const b = req.body;
  const row = await one(
    `UPDATE leads SET customer_name=$1, phone=$2, address=$3, township=$4, customer_type=$5,
       lead_source=$6, interested_system=$7, monthly_electricity_bill=$8, current_problem=$9,
       assigned_salesperson_id=$10, next_followup_date=$11, notes=$12, updated_at=NOW()
     WHERE id=$13 RETURNING *`,
    [b.customer_name, b.phone, b.address, b.township, b.customer_type, b.lead_source,
     b.interested_system, b.monthly_electricity_bill || null, b.current_problem,
     b.assigned_salesperson_id || null, b.next_followup_date || null, b.notes, req.params.id]
  );
  await log(req.user.id, 'lead', req.params.id, 'update', null);
  res.json(row);
});

router.patch('/leads/:id/status', authRequired, require_('leads.write'), async (req, res) => {
  const { status, lost_reason, next_followup_date } = req.body;
  const allowed = ['New', 'Contacted', 'Qualified', 'Site Survey Scheduled', 'Survey Completed',
    'Quotation Prepared', 'Quotation Sent', 'Negotiation', 'Won', 'Lost'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (status === 'Lost' && !lost_reason) {
    return res.status(400).json({ error: 'Lost reason is required' });
  }
  const row = await one(
    `UPDATE leads SET status=$1, lost_reason=$2, next_followup_date=COALESCE($3, next_followup_date),
       updated_at=NOW() WHERE id=$4 RETURNING *`,
    [status, status === 'Lost' ? lost_reason : null, next_followup_date || null, req.params.id]
  );
  await log(req.user.id, 'lead', req.params.id, 'status', status);
  res.json(row);
});

router.post('/leads/:id/convert', authRequired, require_('leads.write'), async (req, res) => {
  const lead = await one('SELECT * FROM leads WHERE id = $1', [req.params.id]);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });

  const existing = await one('SELECT * FROM customers WHERE lead_id = $1', [lead.id]);
  if (existing) return res.json(existing);

  const customerNo = await nextNo('CUS', 'customers', 'customer_no');
  const customer = await one(
    `INSERT INTO customers (customer_no, lead_id, name, phone, address, township, customer_type)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [customerNo, lead.id, lead.customer_name, lead.phone, lead.address, lead.township, lead.customer_type]
  );
  await query(
    `INSERT INTO customer_sites (customer_id, site_name, address, township)
     VALUES ($1,'Main Site',$2,$3)`,
    [customer.id, lead.address || 'N/A', lead.township]
  );
  await query("UPDATE leads SET status='Won', updated_at=NOW() WHERE id=$1", [lead.id]);
  await log(req.user.id, 'lead', lead.id, 'convert_customer', customerNo);
  res.json(customer);
});

router.get('/customers', authRequired, require_('leads.read'), async (req, res) => {
  res.json(await many('SELECT * FROM customers ORDER BY id DESC LIMIT 300'));
});

/* ---------- SITE SURVEYS ---------- */

router.get('/surveys', authRequired, require_('survey.read'), async (req, res) => {
  const rows = await many(
    `SELECT s.*, u.name AS engineer, l.customer_name, l.phone
     FROM site_surveys s
     LEFT JOIN users u ON u.id = s.survey_engineer_id
     LEFT JOIN leads l ON l.id = s.lead_id
     ORDER BY s.id DESC LIMIT 300`
  );
  res.json(rows);
});

router.post('/surveys', authRequired, require_('survey.write'), async (req, res) => {
  const b = req.body;
  const required = ['lead_id', 'site_address', 'survey_date', 'roof_type', 'meter_type', 'shading_condition'];
  for (const f of required) {
    if (!b[f]) return res.status(400).json({ error: `${f} is required` });
  }
  const surveyNo = await nextNo('SRV', 'site_surveys', 'survey_no');
  const row = await one(
    `INSERT INTO site_surveys (survey_no, lead_id, site_address, latitude, longitude, survey_date,
       survey_engineer_id, roof_type, roof_area, roof_direction, shading_condition, building_floors,
       meter_type, main_breaker_capacity, earthing_condition, generator_available,
       required_backup_hours, daytime_load_estimate, nighttime_load_estimate, engineer_notes,
       status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'Draft',$21)
     RETURNING *`,
    [surveyNo, b.lead_id, b.site_address, b.latitude || null, b.longitude || null, b.survey_date,
     b.survey_engineer_id || req.user.id, b.roof_type, b.roof_area || null, b.roof_direction,
     b.shading_condition, b.building_floors || null, b.meter_type, b.main_breaker_capacity || null,
     b.earthing_condition, b.generator_available === true, b.required_backup_hours || null,
     b.daytime_load_estimate || null, b.nighttime_load_estimate || null, b.engineer_notes, req.user.id]
  );
  await query("UPDATE leads SET status='Site Survey Scheduled', updated_at=NOW() WHERE id=$1 AND status IN ('New','Contacted','Qualified')", [b.lead_id]);
  await log(req.user.id, 'survey', row.id, 'create', surveyNo);
  res.json(row);
});

router.get('/surveys/:id', authRequired, require_('survey.read'), async (req, res) => {
  const survey = await one(
    `SELECT s.*, l.customer_name, l.phone FROM site_surveys s
     LEFT JOIN leads l ON l.id = s.lead_id WHERE s.id = $1`,
    [req.params.id]
  );
  if (!survey) return res.status(404).json({ error: 'Survey not found' });
  const photos = await many('SELECT * FROM survey_photos WHERE survey_id = $1', [req.params.id]);
  res.json({ survey, photos });
});

router.patch('/surveys/:id/status', authRequired, async (req, res) => {
  const { status } = req.body;
  const allowed = ['Draft', 'Submitted', 'Approved', 'Revision Required'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if ((status === 'Approved' || status === 'Revision Required') && !can(req.user, 'survey.approve')) {
    return res.status(403).json({ error: 'You cannot approve surveys' });
  }
  if (status === 'Submitted' && !can(req.user, 'survey.write')) {
    return res.status(403).json({ error: 'You cannot submit surveys' });
  }
  const row = await one('UPDATE site_surveys SET status=$1 WHERE id=$2 RETURNING *', [status, req.params.id]);
  if (status === 'Approved' && row.lead_id) {
    await query("UPDATE leads SET status='Survey Completed', updated_at=NOW() WHERE id=$1", [row.lead_id]);
  }
  await log(req.user.id, 'survey', req.params.id, 'status', status);
  res.json(row);
});

router.post('/surveys/:id/photos', authRequired, require_('survey.write'), async (req, res) => {
  const { file_url, caption } = req.body;
  if (!file_url) return res.status(400).json({ error: 'Photo link is required' });
  const row = await one(
    'INSERT INTO survey_photos (survey_id, file_url, caption) VALUES ($1,$2,$3) RETURNING *',
    [req.params.id, file_url, caption || null]
  );
  res.json(row);
});

/* ---------- SOLAR CALCULATOR ---------- */

router.post('/calculations/preview', authRequired, require_('calc.write'), (req, res) => {
  res.json(calculate(req.body));
});

router.post('/calculations', authRequired, require_('calc.write'), async (req, res) => {
  const b = req.body;
  if (!b.items || !b.items.length) {
    return res.status(400).json({ error: 'At least one load item is required' });
  }
  for (const i of b.items) {
    if (!i.appliance_name) return res.status(400).json({ error: 'Appliance name is required' });
    if (Number(i.quantity) <= 0 || Number(i.wattage) <= 0) {
      return res.status(400).json({ error: 'Quantity and wattage must be greater than 0' });
    }
    if (Number(i.usage_hours_per_day) < 0 || Number(i.usage_hours_per_day) > 24) {
      return res.status(400).json({ error: 'Usage hours must be between 0 and 24' });
    }
  }

  const r = calculate(b);
  const calcNo = await nextNo('CALC', 'load_calculations', 'calculation_no');
  const row = await one(
    `INSERT INTO load_calculations (calculation_no, lead_id, survey_id, peak_sun_hours, system_efficiency,
       battery_dod, inverter_safety_factor, panel_wattage, backup_hours, night_load_watt,
       total_daily_kwh, peak_load_watt, recommended_solar_kw, recommended_panel_qty,
       recommended_inverter_kw, recommended_battery_kwh, estimated_monthly_generation_kwh, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [calcNo, b.lead_id || null, b.survey_id || null, r.peak_sun_hours, r.system_efficiency,
     r.battery_dod, r.inverter_safety_factor, r.panel_wattage, r.backup_hours, r.night_load_watt,
     r.total_daily_kwh, r.peak_load_watt, r.recommended_solar_kw, r.recommended_panel_qty,
     r.recommended_inverter_kw, r.recommended_battery_kwh, r.estimated_monthly_generation_kwh, req.user.id]
  );

  for (const i of r.items) {
    await query(
      `INSERT INTO load_items (calculation_id, appliance_name, quantity, wattage,
         usage_hours_per_day, total_watt, daily_wh) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [row.id, i.appliance_name, i.quantity, i.wattage, i.usage_hours_per_day, i.total_watt, i.daily_wh]
    );
  }
  await log(req.user.id, 'calculation', row.id, 'create', calcNo);
  res.json({ calculation: row, items: r.items });
});

router.get('/calculations', authRequired, require_('calc.write'), async (req, res) => {
  res.json(await many(
    `SELECT c.*, l.customer_name FROM load_calculations c
     LEFT JOIN leads l ON l.id = c.lead_id ORDER BY c.id DESC LIMIT 200`
  ));
});

router.get('/calculations/:id', authRequired, require_('calc.write'), async (req, res) => {
  const calculation = await one('SELECT * FROM load_calculations WHERE id=$1', [req.params.id]);
  if (!calculation) return res.status(404).json({ error: 'Calculation not found' });
  const items = await many('SELECT * FROM load_items WHERE calculation_id=$1 ORDER BY id', [req.params.id]);
  res.json({ calculation, items });
});

/* ---------- PRODUCTS ---------- */

router.get('/products', authRequired, require_('product.read'), async (req, res) => {
  const rows = await many(
    `SELECT p.*, c.name AS category FROM products p
     LEFT JOIN product_categories c ON c.id = p.category_id
     WHERE p.is_active = TRUE ORDER BY c.name, p.name`
  );
  const showCost = can(req.user, 'cost.view');
  res.json(rows.map((r) => (showCost ? r : { ...r, cost_price: null })));
});

router.get('/product-categories', authRequired, require_('product.read'), async (req, res) => {
  res.json(await many('SELECT * FROM product_categories ORDER BY name'));
});

router.post('/products', authRequired, require_('product.write'), async (req, res) => {
  const b = req.body;
  if (!b.sku || !b.name || !b.category_id) {
    return res.status(400).json({ error: 'SKU, name and category are required' });
  }
  if (Number(b.selling_price) < 0 || Number(b.cost_price) < 0) {
    return res.status(400).json({ error: 'Price cannot be negative' });
  }
  const row = await one(
    `INSERT INTO products (sku, name, category_id, brand, model, specification, unit,
       cost_price, selling_price, warranty_months)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [b.sku, b.name, b.category_id, b.brand, b.model, b.specification, b.unit || 'pcs',
     b.cost_price || 0, b.selling_price || 0, b.warranty_months || 0]
  );
  await log(req.user.id, 'product', row.id, 'create', b.sku);
  res.json(row);
});

router.put('/products/:id', authRequired, require_('product.write'), async (req, res) => {
  const b = req.body;
  const row = await one(
    `UPDATE products SET name=$1, brand=$2, model=$3, specification=$4, unit=$5,
       cost_price=$6, selling_price=$7, warranty_months=$8, is_active=$9 WHERE id=$10 RETURNING *`,
    [b.name, b.brand, b.model, b.specification, b.unit, b.cost_price || 0,
     b.selling_price || 0, b.warranty_months || 0, b.is_active !== false, req.params.id]
  );
  await log(req.user.id, 'product', req.params.id, 'update', null);
  res.json(row);
});

/* ---------- QUOTATIONS ---------- */

const DISCOUNT_LIMIT_PERCENT = 5;

router.get('/quotations', authRequired, require_('quotation.read'), async (req, res) => {
  const rows = await many(
    `SELECT q.*, u.name AS prepared_by_name FROM quotations q
     LEFT JOIN users u ON u.id = q.prepared_by ORDER BY q.id DESC LIMIT 300`
  );
  res.json(rows);
});

router.post('/quotations', authRequired, require_('quotation.write'), async (req, res) => {
  const b = req.body;
  if (!b.items || !b.items.length) {
    return res.status(400).json({ error: 'At least one quotation item is required' });
  }
  if (!b.customer_name) return res.status(400).json({ error: 'Customer name is required' });
  for (const i of b.items) {
    if (Number(i.quantity) <= 0) return res.status(400).json({ error: 'Quantity must be greater than 0' });
    if (Number(i.unit_price) < 0) return res.status(400).json({ error: 'Unit price cannot be negative' });
  }

  const t = quotationTotals(b.items, b.discount_amount, b.tax_percent);
  if (t.grandTotal <= 0) return res.status(400).json({ error: 'Grand total must be greater than 0' });

  const discountPercent = t.subtotal > 0 ? (t.discount / t.subtotal) * 100 : 0;
  if (discountPercent > DISCOUNT_LIMIT_PERCENT && !can(req.user, 'quotation.approve')) {
    return res.status(400).json({
      error: `Discount above ${DISCOUNT_LIMIT_PERCENT}% needs manager approval`
    });
  }

  const quotationNo = await nextNo('QT', 'quotations', 'quotation_no');
  const q = await one(
    `INSERT INTO quotations (quotation_no, lead_id, customer_id, survey_id, calculation_id,
       customer_name, customer_phone, site_address, system_type, system_capacity_kw,
       quotation_date, valid_until, prepared_by, subtotal, discount_amount, tax_percent,
       tax_amount, grand_total, total_cost, estimated_margin, payment_terms, warranty_terms, notes, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CURRENT_DATE,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,'Draft')
     RETURNING *`,
    [quotationNo, b.lead_id || null, b.customer_id || null, b.survey_id || null, b.calculation_id || null,
     b.customer_name, b.customer_phone, b.site_address, b.system_type, b.system_capacity_kw || null,
     b.valid_until || null, req.user.id, t.subtotal, t.discount, t.taxPct, t.taxAmount,
     t.grandTotal, t.totalCost, t.margin,
     b.payment_terms || '50% deposit, 40% before installation, 10% after handover',
     b.warranty_terms || 'Panel 10 years, Inverter 5 years, Battery 2 years, Installation 1 year',
     b.notes || null]
  );

  for (const i of t.lines) {
    await query(
      `INSERT INTO quotation_items (quotation_id, product_id, description, unit, quantity,
         unit_price, unit_cost, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [q.id, i.product_id, i.description, i.unit, i.quantity, i.unit_price, i.unit_cost, i.line_total]
    );
  }
  if (b.lead_id) {
    await query("UPDATE leads SET status='Quotation Prepared', updated_at=NOW() WHERE id=$1", [b.lead_id]);
  }
  await log(req.user.id, 'quotation', q.id, 'create', quotationNo);
  res.json(q);
});

router.get('/quotations/:id', authRequired, require_('quotation.read'), async (req, res) => {
  const quotation = await one(
    `SELECT q.*, u.name AS prepared_by_name FROM quotations q
     LEFT JOIN users u ON u.id = q.prepared_by WHERE q.id=$1`,
    [req.params.id]
  );
  if (!quotation) return res.status(404).json({ error: 'Quotation not found' });
  const items = await many('SELECT * FROM quotation_items WHERE quotation_id=$1 ORDER BY id', [req.params.id]);
  if (!can(req.user, 'cost.view')) {
    quotation.total_cost = null;
    quotation.estimated_margin = null;
  }
  res.json({ quotation, items });
});

router.patch('/quotations/:id/status', authRequired, async (req, res) => {
  const { status } = req.body;
  const allowed = ['Draft', 'Sent', 'Approved', 'Rejected', 'Expired'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (['Approved', 'Rejected'].includes(status) && !can(req.user, 'quotation.approve')) {
    return res.status(403).json({ error: 'You cannot approve or reject quotations' });
  }
  if (status === 'Sent' && !can(req.user, 'quotation.write')) {
    return res.status(403).json({ error: 'You cannot send quotations' });
  }

  const row = await one(
    `UPDATE quotations SET status=$1, approved_by = CASE WHEN $1='Approved' THEN $2 ELSE approved_by END
     WHERE id=$3 RETURNING *`,
    [status, req.user.id, req.params.id]
  );
  if (row.lead_id && status === 'Sent') {
    await query("UPDATE leads SET status='Quotation Sent', updated_at=NOW() WHERE id=$1", [row.lead_id]);
  }
  if (row.lead_id && status === 'Approved') {
    await query("UPDATE leads SET status='Won', updated_at=NOW() WHERE id=$1", [row.lead_id]);
  }
  await log(req.user.id, 'quotation', req.params.id, 'status', status);
  res.json(row);
});

router.get('/quotations/:id/print', authRequired, require_('quotation.read'), async (req, res) => {
  const q = await one('SELECT * FROM quotations WHERE id=$1', [req.params.id]);
  if (!q) return res.status(404).send('Quotation not found');
  const items = await many('SELECT * FROM quotation_items WHERE quotation_id=$1 ORDER BY id', [req.params.id]);
  const cur = process.env.CURRENCY || 'MMK';
  const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

  const rows = items.map((i, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td>${i.description}</td>
      <td class="r">${Number(i.quantity)}</td>
      <td>${i.unit || ''}</td>
      <td class="r">${money(i.unit_price)}</td>
      <td class="r">${money(i.line_total)}</td>
    </tr>`).join('');

  res.send(`<!doctype html>
<html><head><meta charset="utf-8"><title>${q.quotation_no}</title>
<style>
body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px;font-size:13px}
h1{font-size:20px;margin:0 0 4px}
.head{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:12px;margin-bottom:16px}
.muted{color:#555}
table{width:100%;border-collapse:collapse;margin-top:12px}
th,td{border:1px solid #bbb;padding:7px 8px;text-align:left}
th{background:#f1f1f1}
.r{text-align:right}
.totals{width:320px;margin-left:auto;margin-top:12px}
.sec{margin-top:18px}
.sign{display:flex;justify-content:space-between;margin-top:56px}
.sign div{width:40%;border-top:1px solid #333;padding-top:6px;text-align:center}
@media print{.noprint{display:none}}
</style></head>
<body>
<div class="head">
  <div>
    <h1>${process.env.COMPANY_NAME || 'Solar Company'}</h1>
    <div class="muted">${process.env.COMPANY_ADDRESS || ''}</div>
    <div class="muted">Phone: ${process.env.COMPANY_PHONE || ''}</div>
  </div>
  <div class="r">
    <h1>QUOTATION</h1>
    <div><b>${q.quotation_no}</b></div>
    <div class="muted">Date: ${new Date(q.quotation_date).toLocaleDateString()}</div>
    <div class="muted">Valid until: ${q.valid_until ? new Date(q.valid_until).toLocaleDateString() : '-'}</div>
  </div>
</div>

<div><b>Customer:</b> ${q.customer_name || '-'}</div>
<div><b>Phone:</b> ${q.customer_phone || '-'}</div>
<div><b>Site:</b> ${q.site_address || '-'}</div>
<div><b>System:</b> ${q.system_type || '-'} ${q.system_capacity_kw ? q.system_capacity_kw + ' kW' : ''}</div>

<table>
  <thead><tr><th>No.</th><th>Description</th><th class="r">Qty</th><th>Unit</th>
  <th class="r">Unit Price (${cur})</th><th class="r">Amount (${cur})</th></tr></thead>
  <tbody>${rows}</tbody>
</table>

<table class="totals">
  <tr><td>Subtotal</td><td class="r">${money(q.subtotal)}</td></tr>
  <tr><td>Discount</td><td class="r">${money(q.discount_amount)}</td></tr>
  <tr><td>Tax (${Number(q.tax_percent)}%)</td><td class="r">${money(q.tax_amount)}</td></tr>
  <tr><th>Grand Total</th><th class="r">${money(q.grand_total)} ${cur}</th></tr>
</table>

<div class="sec"><b>Payment Terms:</b> ${q.payment_terms || '-'}</div>
<div class="sec"><b>Warranty:</b> ${q.warranty_terms || '-'}</div>
<div class="sec"><b>Notes:</b> ${q.notes || '-'}</div>
<div class="sec muted">Exclusions: civil work, grid application fee, structural strengthening unless stated above.</div>

<div class="sign"><div>Prepared By</div><div>Customer Acceptance</div></div>
<p class="noprint"><button onclick="window.print()">Print / Save as PDF</button></p>
</body></html>`);
});

module.exports = router;