DROP TABLE IF EXISTS activity_logs, quotation_items, quotations, load_items,
  load_calculations, survey_photos, site_surveys, customer_sites, customers,
  leads, products, product_categories, users, roles, warehouses, branches CASCADE;

CREATE TABLE branches (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  address TEXT,
  phone VARCHAR(50),
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE warehouses (
  id BIGSERIAL PRIMARY KEY,
  branch_id BIGINT REFERENCES branches(id),
  name VARCHAR(150) NOT NULL,
  address TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE roles (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  branch_id BIGINT REFERENCES branches(id),
  role_id BIGINT REFERENCES roles(id),
  name VARCHAR(150) NOT NULL,
  email VARCHAR(150) UNIQUE NOT NULL,
  phone VARCHAR(50),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN DEFAULT TRUE,
  last_login_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE leads (
  id BIGSERIAL PRIMARY KEY,
  lead_no VARCHAR(50) UNIQUE NOT NULL,
  customer_name VARCHAR(150) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  address TEXT,
  township VARCHAR(100),
  customer_type VARCHAR(50),
  lead_source VARCHAR(50),
  interested_system VARCHAR(50),
  monthly_electricity_bill NUMERIC(14,2),
  current_problem TEXT,
  assigned_salesperson_id BIGINT REFERENCES users(id),
  next_followup_date DATE,
  status VARCHAR(50) DEFAULT 'New',
  lost_reason VARCHAR(120),
  notes TEXT,
  created_by BIGINT REFERENCES users(id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE customers (
  id BIGSERIAL PRIMARY KEY,
  customer_no VARCHAR(50) UNIQUE NOT NULL,
  lead_id BIGINT REFERENCES leads(id),
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  email VARCHAR(150),
  address TEXT,
  township VARCHAR(100),
  customer_type VARCHAR(50),
  tax_id VARCHAR(100),
  contact_person VARCHAR(150),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE customer_sites (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id) ON DELETE CASCADE,
  site_name VARCHAR(150),
  address TEXT NOT NULL,
  township VARCHAR(100),
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE site_surveys (
  id BIGSERIAL PRIMARY KEY,
  survey_no VARCHAR(50) UNIQUE NOT NULL,
  lead_id BIGINT REFERENCES leads(id),
  customer_id BIGINT REFERENCES customers(id),
  site_address TEXT NOT NULL,
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  survey_date DATE NOT NULL,
  survey_engineer_id BIGINT REFERENCES users(id),
  roof_type VARCHAR(100),
  roof_area NUMERIC(12,2),
  roof_direction VARCHAR(50),
  shading_condition VARCHAR(50),
  building_floors INTEGER,
  meter_type VARCHAR(50),
  main_breaker_capacity NUMERIC(12,2),
  earthing_condition VARCHAR(50),
  generator_available BOOLEAN DEFAULT FALSE,
  required_backup_hours NUMERIC(8,2),
  daytime_load_estimate NUMERIC(12,2),
  nighttime_load_estimate NUMERIC(12,2),
  engineer_notes TEXT,
  status VARCHAR(50) DEFAULT 'Draft',
  created_by BIGINT REFERENCES users(id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE survey_photos (
  id BIGSERIAL PRIMARY KEY,
  survey_id BIGINT REFERENCES site_surveys(id) ON DELETE CASCADE,
  file_url TEXT NOT NULL,
  caption TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE load_calculations (
  id BIGSERIAL PRIMARY KEY,
  calculation_no VARCHAR(50) UNIQUE NOT NULL,
  lead_id BIGINT REFERENCES leads(id),
  survey_id BIGINT REFERENCES site_surveys(id),
  peak_sun_hours NUMERIC(8,2) DEFAULT 4.5,
  system_efficiency NUMERIC(5,2) DEFAULT 0.80,
  battery_dod NUMERIC(5,2) DEFAULT 0.80,
  inverter_safety_factor NUMERIC(5,2) DEFAULT 1.25,
  panel_wattage NUMERIC(10,2) DEFAULT 550,
  backup_hours NUMERIC(8,2) DEFAULT 4,
  night_load_watt NUMERIC(12,2) DEFAULT 0,
  total_daily_kwh NUMERIC(12,2),
  peak_load_watt NUMERIC(12,2),
  recommended_solar_kw NUMERIC(12,2),
  recommended_panel_qty INTEGER,
  recommended_inverter_kw NUMERIC(12,2),
  recommended_battery_kwh NUMERIC(12,2),
  estimated_monthly_generation_kwh NUMERIC(12,2),
  created_by BIGINT REFERENCES users(id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE load_items (
  id BIGSERIAL PRIMARY KEY,
  calculation_id BIGINT REFERENCES load_calculations(id) ON DELETE CASCADE,
  appliance_name VARCHAR(150) NOT NULL,
  quantity NUMERIC(10,2) NOT NULL,
  wattage NUMERIC(10,2) NOT NULL,
  usage_hours_per_day NUMERIC(8,2) NOT NULL,
  total_watt NUMERIC(12,2),
  daily_wh NUMERIC(12,2)
);

CREATE TABLE product_categories (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL UNIQUE
);

CREATE TABLE products (
  id BIGSERIAL PRIMARY KEY,
  sku VARCHAR(100) UNIQUE NOT NULL,
  name VARCHAR(200) NOT NULL,
  category_id BIGINT REFERENCES product_categories(id),
  brand VARCHAR(100),
  model VARCHAR(100),
  specification TEXT,
  unit VARCHAR(50) DEFAULT 'pcs',
  cost_price NUMERIC(14,2) DEFAULT 0,
  selling_price NUMERIC(14,2) DEFAULT 0,
  warranty_months INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE quotations (
  id BIGSERIAL PRIMARY KEY,
  quotation_no VARCHAR(50) UNIQUE NOT NULL,
  lead_id BIGINT REFERENCES leads(id),
  customer_id BIGINT REFERENCES customers(id),
  survey_id BIGINT REFERENCES site_surveys(id),
  calculation_id BIGINT REFERENCES load_calculations(id),
  customer_name VARCHAR(150),
  customer_phone VARCHAR(50),
  site_address TEXT,
  system_type VARCHAR(50),
  system_capacity_kw NUMERIC(12,2),
  quotation_date DATE NOT NULL,
  valid_until DATE,
  prepared_by BIGINT REFERENCES users(id),
  approved_by BIGINT REFERENCES users(id),
  subtotal NUMERIC(14,2) DEFAULT 0,
  discount_amount NUMERIC(14,2) DEFAULT 0,
  tax_percent NUMERIC(5,2) DEFAULT 0,
  tax_amount NUMERIC(14,2) DEFAULT 0,
  grand_total NUMERIC(14,2) DEFAULT 0,
  total_cost NUMERIC(14,2) DEFAULT 0,
  estimated_margin NUMERIC(14,2) DEFAULT 0,
  payment_terms TEXT,
  warranty_terms TEXT,
  notes TEXT,
  status VARCHAR(50) DEFAULT 'Draft',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE quotation_items (
  id BIGSERIAL PRIMARY KEY,
  quotation_id BIGINT REFERENCES quotations(id) ON DELETE CASCADE,
  product_id BIGINT REFERENCES products(id),
  description TEXT NOT NULL,
  unit VARCHAR(50),
  quantity NUMERIC(12,2) NOT NULL,
  unit_price NUMERIC(14,2) NOT NULL,
  unit_cost NUMERIC(14,2) DEFAULT 0,
  line_total NUMERIC(14,2) DEFAULT 0
);

CREATE TABLE activity_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id),
  entity_type VARCHAR(100),
  entity_id BIGINT,
  action VARCHAR(100),
  detail TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_leads_status ON leads(status);
CREATE INDEX idx_leads_sales ON leads(assigned_salesperson_id);
CREATE INDEX idx_surveys_lead ON site_surveys(lead_id);
CREATE INDEX idx_quotations_status ON quotations(status);
CREATE INDEX idx_quotation_items_q ON quotation_items(quotation_id);
