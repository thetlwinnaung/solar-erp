require('dotenv').config();
const jwt = require('jsonwebtoken');
const { one, query } = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev_secret';

const PERMISSIONS = {
  'users.manage': ['Owner', 'System Admin'],
  'leads.read': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson', 'Survey Engineer', 'Accountant', 'Installation Supervisor'],
  'leads.write': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson'],
  'survey.read': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson', 'Survey Engineer', 'Installation Supervisor'],
  'survey.write': ['Owner', 'System Admin', 'Sales Manager', 'Survey Engineer'],
  'survey.approve': ['Owner', 'System Admin', 'Installation Supervisor', 'Sales Manager'],
  'calc.write': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson', 'Survey Engineer', 'Installation Supervisor'],
  'product.read': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson', 'Accountant', 'Warehouse Officer', 'Survey Engineer', 'Installation Supervisor'],
  'product.write': ['Owner', 'System Admin', 'Accountant', 'Warehouse Officer'],
  'quotation.read': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson', 'Accountant', 'Installation Supervisor'],
  'quotation.write': ['Owner', 'System Admin', 'Sales Manager', 'Salesperson'],
  'quotation.approve': ['Owner', 'System Admin', 'Sales Manager'],
  'cost.view': ['Owner', 'System Admin', 'Sales Manager', 'Accountant']
};

function sign(user) {
  return jwt.sign(
    { id: user.id, role: user.role_name, name: user.name },
    SECRET,
    { expiresIn: '12h' }
  );
}

async function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required' });
  try {
    const payload = jwt.verify(token, SECRET);
    const user = await one(
      `SELECT u.id, u.name, u.email, u.is_active, r.name AS role_name
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
      [payload.id]
    );
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'User is not active' });
    }
    req.user = user;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Session expired, please login again' });
  }
}

function can(user, permission) {
  const roles = PERMISSIONS[permission] || [];
  return roles.includes(user.role_name);
}

function require_(permission) {
  return (req, res, next) => {
    if (!can(req.user, permission)) {
      return res.status(403).json({ error: 'You do not have permission for this action' });
    }
    next();
  };
}

async function log(userId, entityType, entityId, action, detail) {
  await query(
    `INSERT INTO activity_logs (user_id, entity_type, entity_id, action, detail)
     VALUES ($1,$2,$3,$4,$5)`,
    [userId, entityType, entityId, action, detail || null]
  );
}

module.exports = { sign, authRequired, can, require_, log, PERMISSIONS };
