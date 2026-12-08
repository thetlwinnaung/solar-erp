const API = '/api';
let token = localStorage.getItem('erp_token') || '';
let me = null;
let productCache = [];

/* ---------- helpers ---------- */

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(options.headers || {})
    }
  });
  if (res.status === 401) {
    logout();
    throw new Error('Session expired');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s === null || s === undefined ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const dt = (d) => (d ? new Date(d).toLocaleDateString() : '-');

function toast(msg, isError) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.background = isError ? '#d93025' : '#16202c';
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 2600);
}

function statusTag(s) {
  const green = ['Won', 'Approved', 'Qualified'];
  const red = ['Lost', 'Rejected', 'Revision Required', 'Expired'];
  const amber = ['Negotiation', 'Submitted', 'Sent', 'Quotation Sent'];
  const cls = green.includes(s) ? 'green' : red.includes(s) ? 'red' : amber.includes(s) ? 'amber' : '';
  return `<span class="tag ${cls}">${esc(s)}</span>`;
}

function logout() {
  token = '';
  me = null;
  localStorage.removeItem('erp_token');
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
}

/* ---------- login ---------- */

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginError').textContent = '';
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: $('#email').value, password: $('#password').value })
    });
    token = data.token;
    localStorage.setItem('erp_token', token);
    await boot();
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
});

$('#logoutBtn').addEventListener('click', logout);
$('#menuBtn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

async function boot() {
  me = await api('/auth/me');
  $('#userName').textContent = me.name;
  $('#userRole').textContent = me.role;
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  if (!location.hash) location.hash = '#/dashboard';
  route();
}

/* ---------- router ---------- */

const routes = {
  '/dashboard': viewDashboard,
  '/leads': viewLeads,
  '/lead': viewLeadDetail,
  '/customers': viewCustomers,
  '/surveys': viewSurveys,
  '/calculator': viewCalculator,
  '/quotations': viewQuotations,
  '/quotation': viewQuotationDetail,
  '/products': viewProducts,
  '/users': viewUsers,
  '/account': viewAccount
};

async function route() {
  if (!me) return;
  const hash = location.hash.replace('#', '') || '/dashboard';
  const [path, id] = hash.split('/').filter(Boolean).reduce((acc, p, i) => {
    if (i === 0) acc[0] = '/' + p; else acc[1] = p;
    return acc;
  }, ['/dashboard', null]);

  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('href') === '#' + path);
  });
  $('#sidebar').classList.remove('open');

  const fn = routes[path] || viewDashboard;
  $('#view').innerHTML = '<p class="muted">Loading...</p>';
  try {
    await fn(id);
  } catch (err) {
    $('#view').innerHTML = `<div class="card"><p class="error">${esc(err.message)}</p></div>`;
  }
}

window.addEventListener('hashchange', route);

/* ---------- dashboard ---------- */

async function viewDashboard() {
  const d = await api('/dashboard/summary');
  const s = d.leadStats, q = d.quoteStats, sv = d.surveyStats;

  $('#view').innerHTML = `
    <h2>Dashboard</h2>
    <div class="grid cards">
      ${stat('Total Leads', s.total)}
      ${stat('This Month', s.this_month)}
      ${stat('Follow-ups Due', s.followups_due)}
      ${stat('Won', s.won)}
      ${stat('Lost', s.lost)}
      ${stat('Surveys Pending', sv.pending)}
      ${stat('Quotations Sent', q.sent)}
      ${stat('Approved Value', money(q.approved_value))}
    </div>

    <div class="grid two" style="margin-top:16px">
      <div class="card">
        <h3>Leads by Status</h3>
        <table><tbody>
          ${d.byStatus.map((r) => `<tr><td>${statusTag(r.status)}</td><td class="r">${r.count}</td></tr>`).join('') || '<tr><td>No data</td></tr>'}
        </tbody></table>
      </div>
      <div class="card">
        <h3>Leads by Source</h3>
        <table><tbody>
          ${d.bySource.map((r) => `<tr><td>${esc(r.source)}</td><td class="r">${r.count}</td></tr>`).join('') || '<tr><td>No data</td></tr>'}
        </tbody></table>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <h3>Follow-ups (next 3 days)</h3>
      <table>
        <thead><tr><th>Lead</th><th>Customer</th><th>Phone</th><th>Date</th><th>Status</th></tr></thead>
        <tbody>
          ${d.followups.map((f) => `<tr>
            <td><a href="#/lead/${f.id}">${esc(f.lead_no)}</a></td>
            <td>${esc(f.customer_name)}</td><td>${esc(f.phone)}</td>
            <td>${dt(f.next_followup_date)}</td><td>${statusTag(f.status)}</td></tr>`).join('')
            || '<tr><td colspan="5" class="muted">No follow-ups due</td></tr>'}
        </tbody>
      </table>
    </div>`;
}

function stat(label, value) {
  return `<div class="stat"><div class="l">${label}</div><div class="n">${value}</div></div>`;
}

/* ---------- leads ---------- */

const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Site Survey Scheduled', 'Survey Completed',
  'Quotation Prepared', 'Quotation Sent', 'Negotiation', 'Won', 'Lost'];
const LOST_REASONS = ['Price too high', 'Not ready yet', 'Chose competitor',
  'Location not serviceable', 'Wrong inquiry', 'Cannot contact', 'No budget', 'Other'];

async function viewLeads() {
  const leads = await api('/leads');
  $('#view').innerHTML = `
    <h2>Leads</h2>
    <div class="toolbar">
      <input id="leadSearch" placeholder="Search name or phone">
      <select id="leadStatusFilter"><option value="">All status</option>
        ${LEAD_STATUSES.map((s) => `<option>${s}</option>`).join('')}</select>
      <button class="btn" id="searchBtn">Search</button>
      <button class="btn primary" id="newLeadBtn">New Lead</button>
    </div>
    <div id="leadForm"></div>
    <div id="leadTable">${leadTable(leads)}</div>`;

  $('#searchBtn').onclick = async () => {
    const q = $('#leadSearch').value;
    const st = $('#leadStatusFilter').value;
    const rows = await api(`/leads?q=${encodeURIComponent(q)}&status=${encodeURIComponent(st)}`);
    $('#leadTable').innerHTML = leadTable(rows);
  };
  $('#newLeadBtn').onclick = showLeadForm;
}

function leadTable(rows) {
  return `<table>
    <thead><tr><th>Lead No.</th><th>Customer</th><th>Phone</th><th>Township</th>
      <th>Source</th><th>Status</th><th>Salesperson</th><th>Follow-up</th></tr></thead>
    <tbody>${rows.map((l) => `<tr>
      <td><a href="#/lead/${l.id}">${esc(l.lead_no)}</a></td>
      <td>${esc(l.customer_name)}</td><td>${esc(l.phone)}</td>
      <td>${esc(l.township)}</td><td>${esc(l.lead_source)}</td>
      <td>${statusTag(l.status)}</td><td>${esc(l.salesperson)}</td>
      <td>${dt(l.next_followup_date)}</td></tr>`).join('')
      || '<tr><td colspan="8" class="muted">No leads</td></tr>'}
    </tbody></table>`;
}

function showLeadForm() {
  $('#leadForm').innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3>New Lead</h3>
      <div class="row">
        <div><label>Customer Name</label><input id="lf_name"></div>
        <div><label>Phone</label><input id="lf_phone"></div>
        <div><label>Township</label><input id="lf_township"></div>
      </div>
      <label>Address</label><textarea id="lf_address"></textarea>
      <div class="row">
        <div><label>Customer Type</label><select id="lf_type"><option>Residential</option><option>Commercial</option><option>Industrial</option></select></div>
        <div><label>Lead Source</label><select id="lf_source"><option>Facebook</option><option>Phone</option><option>Referral</option><option>Walk-in</option><option>Website</option><option>Other</option></select></div>
        <div><label>Interested System</label><select id="lf_system"><option>Hybrid</option><option>Off-grid</option><option>On-grid</option><option>Backup only</option></select></div>
      </div>
      <div class="row">
        <div><label>Monthly Electricity Bill</label><input id="lf_bill" type="number"></div>
        <div><label>Next Follow-up Date</label><input id="lf_followup" type="date"></div>
      </div>
      <label>Current Problem</label><textarea id="lf_problem"></textarea>
      <label>Notes</label><textarea id="lf_notes"></textarea>
      <button class="btn primary" id="saveLead">Save Lead</button>
      <button class="btn" onclick="document.querySelector('#leadForm').innerHTML=''">Cancel</button>
    </div>`;

  $('#saveLead').onclick = async () => {
    try {
      await api('/leads', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: $('#lf_name').value,
          phone: $('#lf_phone').value,
          township: $('#lf_township').value,
          address: $('#lf_address').value,
          customer_type: $('#lf_type').value,
          lead_source: $('#lf_source').value,
          interested_system: $('#lf_system').value,
          monthly_electricity_bill: $('#lf_bill').value,
          next_followup_date: $('#lf_followup').value,
          current_problem: $('#lf_problem').value,
          notes: $('#lf_notes').value
        })
      });
      toast('Lead saved');
      viewLeads();
    } catch (e) {
      toast(e.message, true);
    }
  };
}

async function viewLeadDetail(id) {
  const data = await api('/leads/' + id);
  const l = data.lead;
  $('#view').innerHTML = `
    <h2>${esc(l.customer_name)} <span class="muted">${esc(l.lead_no)}</span></h2>
    <div class="grid two">
      <div class="card">
        <h3>Lead Information</h3>
        <table><tbody>
          <tr><td>Phone</td><td>${esc(l.phone)}</td></tr>
          <tr><td>Address</td><td>${esc(l.address)}</td></tr>
          <tr><td>Township</td><td>${esc(l.township)}</td></tr>
          <tr><td>Customer Type</td><td>${esc(l.customer_type)}</td></tr>
          <tr><td>Source</td><td>${esc(l.lead_source)}</td></tr>
          <tr><td>Interested System</td><td>${esc(l.interested_system)}</td></tr>
          <tr><td>Monthly Bill</td><td>${money(l.monthly_electricity_bill)}</td></tr>
          <tr><td>Status</td><td>${statusTag(l.status)}</td></tr>
          <tr><td>Salesperson</td><td>${esc(l.salesperson)}</td></tr>
          <tr><td>Next Follow-up</td><td>${dt(l.next_followup_date)}</td></tr>
        </tbody></table>
      </div>
      <div class="card">
        <h3>Actions</h3>
        <label>Change Status</label>
        <select id="ld_status">${LEAD_STATUSES.map((s) => `<option ${s === l.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <label>Lost Reason</label>
        <select id="ld_lost"><option value="">-</option>${LOST_REASONS.map((s) => `<option>${s}</option>`).join('')}</select>
        <label>Next Follow-up Date</label>
        <input id="ld_follow" type="date">
        <button class="btn primary" id="updateStatus" style="margin-top:10px">Update Status</button>
        <button class="btn" id="convertCustomer" style="margin-top:10px">Convert to Customer</button>
        <button class="btn" id="quickSurvey" style="margin-top:10px">Create Site Survey</button>
        <button class="btn" id="quickCalc" style="margin-top:10px">Open Calculator</button>
      </div>
    </div>

    <div class="grid two" style="margin-top:16px">
      <div class="card">
        <h3>Site Surveys</h3>
        <table><thead><tr><th>No.</th><th>Date</th><th>Status</th></tr></thead>
        <tbody>${data.surveys.map((s) => `<tr><td>${esc(s.survey_no)}</td><td>${dt(s.survey_date)}</td><td>${statusTag(s.status)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No survey</td></tr>'}</tbody></table>
      </div>
      <div class="card">
        <h3>Quotations</h3>
        <table><thead><tr><th>No.</th><th>Date</th><th>Total</th><th>Status</th></tr></thead>
        <tbody>${data.quotations.map((q) => `<tr><td><a href="#/quotation/${q.id}">${esc(q.quotation_no)}</a></td><td>${dt(q.quotation_date)}</td><td>${money(q.grand_total)}</td><td>${statusTag(q.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No quotation</td></tr>'}</tbody></table>
      </div>
    </div>`;

  $('#updateStatus').onclick = async () => {
    try {
      await api(`/leads/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: $('#ld_status').value,
          lost_reason: $('#ld_lost').value,
          next_followup_date: $('#ld_follow').value
        })
      });
      toast('Status updated');
      viewLeadDetail(id);
    } catch (e) {
      toast(e.message, true);
    }
  };

  $('#convertCustomer').onclick = async () => {
    try {
      await api(`/leads/${id}/convert`, { method: 'POST' });
      toast('Converted to customer');
      viewLeadDetail(id);
    } catch (e) {
      toast(e.message, true);
    }
  };

  $('#quickSurvey').onclick = () => {
    location.hash = '#/surveys';
    setTimeout(() => localStorage.setItem('quick_survey_lead', id), 20);
  };

  $('#quickCalc').onclick = () => {
    localStorage.setItem('quick_calc_lead', id);
    location.hash = '#/calculator';
  };
}

/* ---------- customers ---------- */

async function viewCustomers() {
  const rows = await api('/customers');
  $('#view').innerHTML = `
    <h2>Customers</h2>
    <table>
      <thead><tr><th>No.</th><th>Name</th><th>Phone</th><th>Township</th><th>Type</th><th>Created</th></tr></thead>
      <tbody>${rows.map((c) => `<tr>
        <td>${esc(c.customer_no)}</td>
        <td>${esc(c.name)}</td>
        <td>${esc(c.phone)}</td>
        <td>${esc(c.township)}</td>
        <td>${esc(c.customer_type)}</td>
        <td>${dt(c.created_at)}</td>
      </tr>`).join('') || '<tr><td colspan="6" class="muted">No customers</td></tr>'}</tbody>
    </table>`;
}

/* ---------- surveys ---------- */

async function viewSurveys() {
  const surveys = await api('/surveys');
  const leads = await api('/leads');
  const users = await api('/users');
  const engineers = users.filter((u) => ['Survey Engineer', 'Owner', 'System Admin'].includes(u.role_name));
  const quickLead = localStorage.getItem('quick_survey_lead') || '';
  localStorage.removeItem('quick_survey_lead');

  $('#view').innerHTML = `
    <h2>Site Surveys</h2>
    <div class="toolbar">
      <button class="btn primary" id="newSurveyBtn">New Survey</button>
    </div>
    <div id="surveyForm"></div>
    <table>
      <thead><tr><th>No.</th><th>Customer</th><th>Phone</th><th>Date</th><th>Engineer</th><th>Roof</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${surveys.map((s) => `<tr>
        <td>${esc(s.survey_no)}</td><td>${esc(s.customer_name)}</td><td>${esc(s.phone)}</td>
        <td>${dt(s.survey_date)}</td><td>${esc(s.engineer)}</td><td>${esc(s.roof_type)}</td>
        <td>${statusTag(s.status)}</td>
        <td>
          <button class="btn small" onclick="surveyStatus(${s.id},'Submitted')">Submit</button>
          <button class="btn small" onclick="surveyStatus(${s.id},'Approved')">Approve</button>
        </td>
      </tr>`).join('') || '<tr><td colspan="8" class="muted">No surveys</td></tr>'}</tbody>
    </table>`;

  $('#newSurveyBtn').onclick = () => showSurveyForm(leads, engineers, quickLead);
  if (quickLead) showSurveyForm(leads, engineers, quickLead);
}

function showSurveyForm(leads, engineers, quickLead) {
  $('#surveyForm').innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3>New Site Survey</h3>
      <div class="row">
        <div><label>Lead</label><select id="sf_lead">${leads.map((l) => `<option value="${l.id}" ${String(l.id) === String(quickLead) ? 'selected' : ''}>${esc(l.lead_no)} - ${esc(l.customer_name)}</option>`).join('')}</select></div>
        <div><label>Survey Date</label><input id="sf_date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div><label>Engineer</label><select id="sf_eng">${engineers.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></div>
      </div>
      <label>Site Address</label><textarea id="sf_addr"></textarea>
      <div class="row">
        <div><label>Roof Type</label><select id="sf_roof"><option>RC slab</option><option>Metal sheet</option><option>Tile roof</option><option>Ground mount</option><option>Other</option></select></div>
        <div><label>Roof Area sq ft</label><input id="sf_area" type="number"></div>
        <div><label>Roof Direction</label><select id="sf_dir"><option>South</option><option>North</option><option>East</option><option>West</option><option>Mixed</option><option>Unknown</option></select></div>
      </div>
      <div class="row">
        <div><label>Shading</label><select id="sf_shade"><option>Low</option><option>Medium</option><option>High</option></select></div>
        <div><label>Meter Type</label><select id="sf_meter"><option>Single-phase</option><option>Three-phase</option></select></div>
        <div><label>Main Breaker A</label><input id="sf_breaker" type="number"></div>
      </div>
      <div class="row">
        <div><label>Backup Hours</label><input id="sf_backup" type="number" step="0.1"></div>
        <div><label>Daytime Load W</label><input id="sf_day" type="number"></div>
        <div><label>Nighttime Load W</label><input id="sf_night" type="number"></div>
      </div>
      <label>Engineer Notes</label><textarea id="sf_notes"></textarea>
      <button class="btn primary" id="saveSurvey">Save Survey</button>
      <button class="btn" onclick="document.querySelector('#surveyForm').innerHTML=''">Cancel</button>
    </div>`;

  $('#saveSurvey').onclick = async () => {
    try {
      const leadId = $('#sf_lead').value;
      const lead = leads.find((l) => String(l.id) === String(leadId));
      await api('/surveys', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: leadId,
          site_address: $('#sf_addr').value || lead.address || 'N/A',
          survey_date: $('#sf_date').value,
          survey_engineer_id: $('#sf_eng').value,
          roof_type: $('#sf_roof').value,
          roof_area: $('#sf_area').value,
          roof_direction: $('#sf_dir').value,
          shading_condition: $('#sf_shade').value,
          meter_type: $('#sf_meter').value,
          main_breaker_capacity: $('#sf_breaker').value,
          required_backup_hours: $('#sf_backup').value,
          daytime_load_estimate: $('#sf_day').value,
          nighttime_load_estimate: $('#sf_night').value,
          engineer_notes: $('#sf_notes').value
        })
      });
      toast('Survey saved');
      viewSurveys();
    } catch (e) {
      toast(e.message, true);
    }
  };
}

window.surveyStatus = async function (id, status) {
  try {
    await api(`/surveys/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
    toast('Survey status updated');
    viewSurveys();
  } catch (e) {
    toast(e.message, true);
  }
};

/* ---------- calculator ---------- */

async function viewCalculator() {
  const leads = await api('/leads');
  const quickLead = localStorage.getItem('quick_calc_lead') || '';
  localStorage.removeItem('quick_calc_lead');

  $('#view').innerHTML = `
    <h2>Solar Calculator</h2>
    <div class="card">
      <div class="row">
        <div><label>Lead</label><select id="calc_lead"><option value="">No lead</option>${leads.map((l) => `<option value="${l.id}" ${String(l.id) === String(quickLead) ? 'selected' : ''}>${esc(l.lead_no)} - ${esc(l.customer_name)}</option>`).join('')}</select></div>
        <div><label>Peak Sun Hours</label><input id="calc_sun" type="number" step="0.1" value="4.5"></div>
        <div><label>Efficiency</label><input id="calc_eff" type="number" step="0.01" value="0.8"></div>
      </div>
      <div class="row">
        <div><label>Panel Wattage</label><input id="calc_panel" type="number" value="550"></div>
        <div><label>Backup Hours</label><input id="calc_backup" type="number" step="0.1" value="4"></div>
        <div><label>Night Load Watt</label><input id="calc_night" type="number" value="1000"></div>
      </div>
      <h3 style="margin-top:14px">Load Items</h3>
      <table id="loadTable">
        <thead><tr><th>Appliance</th><th>Qty</th><th>Watt</th><th>Hours/day</th><th></th></tr></thead>
        <tbody id="loadBody"></tbody>
      </table>
      <button class="btn" id="addLoad" style="margin-top:10px">Add Load</button>
      <button class="btn primary" id="previewCalc" style="margin-top:10px">Calculate</button>
      <button class="btn" id="saveCalc" style="margin-top:10px">Save Calculation</button>
    </div>
    <div id="calcResult" style="margin-top:16px"></div>`;

  $('#addLoad').onclick = addLoadRow;
  $('#previewCalc').onclick = previewCalculation;
  $('#saveCalc').onclick = saveCalculation;

  [['LED Light', 10, 20, 6], ['Fan', 5, 60, 8], ['TV', 1, 120, 5], ['Refrigerator', 1, 200, 10]].forEach((i) => addLoadRow(i));
}

function addLoadRow(vals) {
  const v = vals || ['', 1, 100, 4];
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input class="li_name" value="${esc(v[0])}"></td>
    <td><input class="li_qty" type="number" step="0.1" value="${esc(v[1])}"></td>
    <td><input class="li_watt" type="number" step="0.1" value="${esc(v[2])}"></td>
    <td><input class="li_hours" type="number" step="0.1" value="${esc(v[3])}"></td>
    <td><button class="btn small danger">Remove</button></td>`;
  tr.querySelector('button').onclick = () => tr.remove();
  $('#loadBody').appendChild(tr);
}

function calcPayload() {
  const items = [...document.querySelectorAll('#loadBody tr')].map((tr) => ({
    appliance_name: tr.querySelector('.li_name').value,
    quantity: tr.querySelector('.li_qty').value,
    wattage: tr.querySelector('.li_watt').value,
    usage_hours_per_day: tr.querySelector('.li_hours').value
  }));
  return {
    lead_id: $('#calc_lead').value || null,
    peak_sun_hours: $('#calc_sun').value,
    system_efficiency: $('#calc_eff').value,
    panel_wattage: $('#calc_panel').value,
    battery_dod: 0.8,
    inverter_safety_factor: 1.25,
    backup_hours: $('#calc_backup').value,
    night_load_watt: $('#calc_night').value,
    items
  };
}

async function previewCalculation() {
  try {
    const r = await api('/calculations/preview', { method: 'POST', body: JSON.stringify(calcPayload()) });
    renderCalcResult(r);
  } catch (e) {
    toast(e.message, true);
  }
}

async function saveCalculation() {
  try {
    const r = await api('/calculations', { method: 'POST', body: JSON.stringify(calcPayload()) });
    toast('Calculation saved');
    renderCalcResult({ ...r.calculation, items: r.items });
  } catch (e) {
    toast(e.message, true);
  }
}

function renderCalcResult(r) {
  $('#calcResult').innerHTML = `
    <div class="grid cards">
      ${stat('Daily Consumption', `${r.total_daily_kwh} kWh`)}
      ${stat('Peak Load', `${money(r.peak_load_watt)} W`)}
      ${stat('Solar Size', `${r.recommended_solar_kw} kW`)}
      ${stat('Panel Qty', r.recommended_panel_qty)}
      ${stat('Inverter', `${r.recommended_inverter_kw} kW`)}
      ${stat('Battery', `${r.recommended_battery_kwh} kWh`)}
      ${stat('Monthly Generation', `${r.estimated_monthly_generation_kwh} kWh`)}
    </div>`;
}

/* ---------- quotations ---------- */

async function viewQuotations() {
  const rows = await api('/quotations');
  const leads = await api('/leads');
  productCache = await api('/products');

  $('#view').innerHTML = `
    <h2>Quotations</h2>
    <div class="toolbar"><button class="btn primary" id="newQuoteBtn">New Quotation</button></div>
    <div id="quoteForm"></div>
    <table>
      <thead><tr><th>No.</th><th>Customer</th><th>Date</th><th>System</th><th>Total</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${rows.map((q) => `<tr>
        <td><a href="#/quotation/${q.id}">${esc(q.quotation_no)}</a></td>
        <td>${esc(q.customer_name)}</td><td>${dt(q.quotation_date)}</td>
        <td>${esc(q.system_type || '')} ${q.system_capacity_kw ? q.system_capacity_kw + 'kW' : ''}</td>
        <td class="r">${money(q.grand_total)}</td><td>${statusTag(q.status)}</td>
        <td><a class="btn small" target="_blank" href="/api/quotations/${q.id}/print">Print</a></td>
      </tr>`).join('') || '<tr><td colspan="7" class="muted">No quotations</td></tr>'}</tbody>
    </table>`;

  $('#newQuoteBtn').onclick = () => showQuoteForm(leads);
}

function showQuoteForm(leads) {
  $('#quoteForm').innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3>New Quotation</h3>
      <div class="row">
        <div><label>Lead</label><select id="q_lead"><option value="">No lead</option>${leads.map((l) => `<option value="${l.id}">${esc(l.lead_no)} - ${esc(l.customer_name)}</option>`).join('')}</select></div>
        <div><label>Customer Name</label><input id="q_name"></div>
        <div><label>Phone</label><input id="q_phone"></div>
      </div>
      <label>Site Address</label><textarea id="q_addr"></textarea>
      <div class="row">
        <div><label>System Type</label><select id="q_type"><option>Hybrid</option><option>Off-grid</option><option>On-grid</option><option>Backup only</option></select></div>
        <div><label>System Capacity kW</label><input id="q_kw" type="number" step="0.1"></div>
        <div><label>Valid Until</label><input id="q_valid" type="date"></div>
      </div>
      <h3 style="margin-top:14px">Items</h3>
      <table><thead><tr><th>Product</th><th>Description</th><th>Qty</th><th>Unit</th><th>Price</th><th></th></tr></thead><tbody id="q_items"></tbody></table>
      <button class="btn" id="addQItem" style="margin-top:10px">Add Item</button>
      <div class="row">
        <div><label>Discount Amount</label><input id="q_discount" type="number" value="0"></div>
        <div><label>Tax %</label><input id="q_tax" type="number" value="0"></div>
      </div>
      <label>Payment Terms</label><textarea id="q_pay">50% deposit, 40% before installation, 10% after handover</textarea>
      <label>Warranty Terms</label><textarea id="q_warranty">Panel 10 years, Inverter 5 years, Battery 2 years, Installation 1 year</textarea>
      <button class="btn primary" id="saveQuote">Save Quotation</button>
      <button class="btn" onclick="document.querySelector('#quoteForm').innerHTML=''">Cancel</button>
    </div>`;

  $('#q_lead').onchange = () => {
    const l = leads.find((x) => String(x.id) === $('#q_lead').value);
    if (l) {
      $('#q_name').value = l.customer_name || '';
      $('#q_phone').value = l.phone || '';
      $('#q_addr').value = l.address || '';
    }
  };
  $('#addQItem').onclick = () => addQuoteItem();
  $('#saveQuote').onclick = saveQuote;

  addQuoteItem(productCache[0]);
}

function addQuoteItem(product) {
  const p = product || {};
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><select class="qi_product"><option value="">Custom</option>
      ${productCache.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
    </select></td>
    <td><input class="qi_desc" value="${esc(p.name || '')}"></td>
    <td><input class="qi_qty" type="number" step="0.1" value="1"></td>
    <td><input class="qi_unit" value="${esc(p.unit || 'pcs')}"></td>
    <td><input class="qi_price" type="number" value="${esc(p.selling_price || 0)}"></td>
    <td><button class="btn small danger">Remove</button></td>`;
  tr.querySelector('.qi_product').onchange = (e) => {
    const sel = productCache.find((x) => String(x.id) === e.target.value);
    if (sel) {
      tr.querySelector('.qi_desc').value = sel.name;
      tr.querySelector('.qi_unit').value = sel.unit || 'pcs';
      tr.querySelector('.qi_price').value = sel.selling_price || 0;
    }
  };
  tr.querySelector('button').onclick = () => tr.remove();
  $('#q_items').appendChild(tr);
}

async function saveQuote() {
  try {
    const items = [...document.querySelectorAll('#q_items tr')].map((tr) => {
      const productId = tr.querySelector('.qi_product').value;
      const product = productCache.find((p) => String(p.id) === productId);
      return {
        product_id: productId || null,
        description: tr.querySelector('.qi_desc').value,
        unit: tr.querySelector('.qi_unit').value,
        quantity: tr.querySelector('.qi_qty').value,
        unit_price: tr.querySelector('.qi_price').value,
        unit_cost: product ? product.cost_price || 0 : 0
      };
    });
    const q = await api('/quotations', {
      method: 'POST',
      body: JSON.stringify({
        lead_id: $('#q_lead').value || null,
        customer_name: $('#q_name').value,
        customer_phone: $('#q_phone').value,
        site_address: $('#q_addr').value,
        system_type: $('#q_type').value,
        system_capacity_kw: $('#q_kw').value,
        valid_until: $('#q_valid').value || null,
        discount_amount: $('#q_discount').value,
        tax_percent: $('#q_tax').value,
        payment_terms: $('#q_pay').value,
        warranty_terms: $('#q_warranty').value,
        items
      })
    });
    toast('Quotation saved');
    location.hash = '#/quotation/' + q.id;
  } catch (e) {
    toast(e.message, true);
  }
}

async function viewQuotationDetail(id) {
  const data = await api('/quotations/' + id);
  const q = data.quotation;
  $('#view').innerHTML = `
    <h2>${esc(q.quotation_no)} ${statusTag(q.status)}</h2>
    <div class="toolbar">
      <a class="btn" target="_blank" href="/api/quotations/${id}/print">Print / Save PDF</a>
      <button class="btn" onclick="quoteStatus(${id},'Sent')">Mark Sent</button>
      <button class="btn primary" onclick="quoteStatus(${id},'Approved')">Approve</button>
      <button class="btn danger" onclick="quoteStatus(${id},'Rejected')">Reject</button>
    </div>
    <div class="grid two">
      <div class="card">
        <h3>Customer</h3>
        <table><tbody>
          <tr><td>Name</td><td>${esc(q.customer_name)}</td></tr>
          <tr><td>Phone</td><td>${esc(q.customer_phone)}</td></tr>
          <tr><td>Site</td><td>${esc(q.site_address)}</td></tr>
          <tr><td>System</td><td>${esc(q.system_type)} ${q.system_capacity_kw || ''} kW</td></tr>
          <tr><td>Date</td><td>${dt(q.quotation_date)}</td></tr>
          <tr><td>Valid Until</td><td>${dt(q.valid_until)}</td></tr>
        </tbody></table>
      </div>
      <div class="card">
        <h3>Total</h3>
        <table><tbody>
          <tr><td>Subtotal</td><td class="r">${money(q.subtotal)}</td></tr>
          <tr><td>Discount</td><td class="r">${money(q.discount_amount)}</td></tr>
          <tr><td>Tax</td><td class="r">${money(q.tax_amount)}</td></tr>
          <tr><th>Grand Total</th><th class="r">${money(q.grand_total)}</th></tr>
          ${q.estimated_margin !== null ? `<tr><td>Estimated Margin</td><td class="r">${money(q.estimated_margin)}</td></tr>` : ''}
        </tbody></table>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <h3>Items</h3>
      <table><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th class="r">Price</th><th class="r">Amount</th></tr></thead>
      <tbody>${data.items.map((i) => `<tr>
        <td>${esc(i.description)}</td><td>${Number(i.quantity)}</td><td>${esc(i.unit)}</td>
        <td class="r">${money(i.unit_price)}</td><td class="r">${money(i.line_total)}</td>
      </tr>`).join('')}</tbody></table>
    </div>`;
}

window.quoteStatus = async function (id, status) {
  try {
    await api(`/quotations/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
    toast('Quotation status updated');
    viewQuotationDetail(id);
  } catch (e) {
    toast(e.message, true);
  }
};

/* ---------- products ---------- */

async function viewProducts() {
  const rows = await api('/products');
  const cats = await api('/product-categories');
  $('#view').innerHTML = `
    <h2>Products</h2>
    <div class="toolbar"><button class="btn primary" id="newProductBtn">New Product</button></div>
    <div id="productForm"></div>
    <table>
      <thead><tr><th>SKU</th><th>Name</th><th>Category</th><th>Unit</th><th class="r">Cost</th><th class="r">Selling</th><th>Warranty</th></tr></thead>
      <tbody>${rows.map((p) => `<tr>
        <td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${esc(p.unit)}</td>
        <td class="r">${p.cost_price === null ? '-' : money(p.cost_price)}</td>
        <td class="r">${money(p.selling_price)}</td><td>${p.warranty_months || 0} months</td>
      </tr>`).join('')}</tbody>
    </table>`;

  $('#newProductBtn').onclick = () => showProductForm(cats);
}

function showProductForm(cats) {
  $('#productForm').innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3>New Product</h3>
      <div class="row">
        <div><label>SKU</label><input id="p_sku"></div>
        <div><label>Name</label><input id="p_name"></div>
        <div><label>Category</label><select id="p_cat">${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      </div>
      <div class="row">
        <div><label>Unit</label><input id="p_unit" value="pcs"></div>
        <div><label>Cost Price</label><input id="p_cost" type="number" value="0"></div>
        <div><label>Selling Price</label><input id="p_price" type="number" value="0"></div>
        <div><label>Warranty Months</label><input id="p_warranty" type="number" value="0"></div>
      </div>
      <label>Specification</label><textarea id="p_spec"></textarea>
      <button class="btn primary" id="saveProduct">Save Product</button>
      <button class="btn" onclick="document.querySelector('#productForm').innerHTML=''">Cancel</button>
    </div>`;

  $('#saveProduct').onclick = async () => {
    try {
      await api('/products', {
        method: 'POST',
        body: JSON.stringify({
          sku: $('#p_sku').value,
          name: $('#p_name').value,
          category_id: $('#p_cat').value,
          unit: $('#p_unit').value,
          cost_price: $('#p_cost').value,
          selling_price: $('#p_price').value,
          warranty_months: $('#p_warranty').value,
          specification: $('#p_spec').value
        })
      });
      toast('Product saved');
      viewProducts();
    } catch (e) {
      toast(e.message, true);
    }
  };
}

/* ---------- users ---------- */

async function viewUsers() {
  const rows = await api('/users');
  const roles = await api('/roles');
  $('#view').innerHTML = `
    <h2>Users</h2>
    <div class="toolbar"><button class="btn primary" id="newUserBtn">New User</button></div>
    <div id="userForm"></div>
    <table>
      <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th><th>Last Login</th><th>Action</th></tr></thead>
      <tbody>${rows.map((u) => `<tr>
        <td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.role_name)}</td>
        <td>${u.is_active ? statusTag('Active') : statusTag('Inactive')}</td>
        <td>${u.last_login_at ? new Date(u.last_login_at).toLocaleString() : '-'}</td>
        <td><button class="btn small" onclick="toggleUser(${u.id})">Toggle</button></td>
      </tr>`).join('')}</tbody>
    </table>`;

  $('#newUserBtn').onclick = () => showUserForm(roles);
}

function showUserForm(roles) {
  $('#userForm').innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3>New User</h3>
      <div class="row">
        <div><label>Name</label><input id="u_name"></div>
        <div><label>Email</label><input id="u_email"></div>
        <div><label>Phone</label><input id="u_phone"></div>
      </div>
      <div class="row">
        <div><label>Role</label><select id="u_role">${roles.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></div>
        <div><label>Password</label><input id="u_password" value="ChangeMe@123"></div>
      </div>
      <button class="btn primary" id="saveUser">Save User</button>
      <button class="btn" onclick="document.querySelector('#userForm').innerHTML=''">Cancel</button>
    </div>`;

  $('#saveUser').onclick = async () => {
    try {
      await api('/users', {
        method: 'POST',
        body: JSON.stringify({
          name: $('#u_name').value,
          email: $('#u_email').value,
          phone: $('#u_phone').value,
          role_id: $('#u_role').value,
          password: $('#u_password').value
        })
      });
      toast('User saved');
      viewUsers();
    } catch (e) {
      toast(e.message, true);
    }
  };
}

window.toggleUser = async function (id) {
  try {
    await api(`/users/${id}/toggle`, { method: 'PATCH' });
    toast('User updated');
    viewUsers();
  } catch (e) {
    toast(e.message, true);
  }
};

/* ---------- account ---------- */

function viewAccount() {
  $('#view').innerHTML = `
    <h2>My Account</h2>
    <div class="card" style="max-width:480px">
      <p><b>Name:</b> ${esc(me.name)}</p>
      <p><b>Email:</b> ${esc(me.email)}</p>
      <p><b>Role:</b> ${esc(me.role)}</p>
      <h3>Change Password</h3>
      <label>Current Password</label><input id="acc_current" type="password">
      <label>New Password</label><input id="acc_new" type="password">
      <button class="btn primary" id="changePassword">Change Password</button>
    </div>`;

  $('#changePassword').onclick = async () => {
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: $('#acc_current').value,
          new_password: $('#acc_new').value
        })
      });
      toast('Password changed');
    } catch (e) {
      toast(e.message, true);
    }
  };
}

/* ---------- boot ---------- */

if (token) {
  boot().catch(() => logout());
}