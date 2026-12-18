const express = require('express');
const { getDb } = require('../db/database');
const { EMISSION_FACTORS } = require('../utils/emissionFactors');
const {
  queryCategoryRecords,
  createRecord,
  updateRecord,
  deleteRecord,
  getDashboardData,
  getCoachData,
  getReportsData
} = require('../services/ecoService');

const router = express.Router();

function wrap(handler) {
  return (req, res, next) => {
    try {
      handler(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

router.get('/health', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS users FROM users').get();
  res.json({ status: 'ok', database: 'sqlite', users: row.users });
});

router.get('/factors', (req, res) => {
  res.json(EMISSION_FACTORS);
});

router.get(
  '/users',
  wrap((req, res) => {
    const db = getDb();
    const users = db.prepare('SELECT * FROM users ORDER BY id ASC').all();
    res.json({ users });
  })
);

router.post(
  '/users',
  wrap((req, res) => {
    const { name, email, dailyTargetKg = 10, householdSize = 1 } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'User name is required.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    const target = Number(dailyTargetKg);
    const household = Number(householdSize);
    if (!Number.isFinite(target) || target <= 0 || target > 1000) {
      return res.status(400).json({ error: 'Daily target must be between 0.1 and 1000 kg CO2e.' });
    }
    if (!Number.isInteger(household) || household < 1 || household > 50) {
      return res.status(400).json({ error: 'Household size must be an integer between 1 and 50.' });
    }

    const db = getDb();
    try {
      const result = db
        .prepare(
          'INSERT INTO users (name, email, daily_target_kg, household_size) VALUES (?, ?, ?, ?)'
        )
        .run(String(name).trim(), String(email).trim().toLowerCase(), target, household);
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
      res.status(201).json({ user });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      throw err;
    }
  })
);

router.put(
  '/users/:id',
  wrap((req, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const name = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
    const dailyTarget =
      req.body.dailyTargetKg !== undefined ? Number(req.body.dailyTargetKg) : existing.daily_target_kg;
    const householdSize =
      req.body.householdSize !== undefined ? Number(req.body.householdSize) : existing.household_size;

    if (!name) {
      return res.status(400).json({ error: 'Name cannot be empty.' });
    }
    if (!Number.isFinite(dailyTarget) || dailyTarget <= 0 || dailyTarget > 1000) {
      return res.status(400).json({ error: 'Daily target must be between 0.1 and 1000 kg CO2e.' });
    }
    if (!Number.isInteger(householdSize) || householdSize < 1 || householdSize > 50) {
      return res.status(400).json({ error: 'Household size must be an integer between 1 and 50.' });
    }

    db.prepare(
      'UPDATE users SET name = ?, daily_target_kg = ?, household_size = ? WHERE id = ?'
    ).run(name, dailyTarget, householdSize, id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    res.json({ user: updated });
  })
);

router.get(
  '/dashboard',
  wrap((req, res) => {
    const { userId = 1, startDate, endDate } = req.query;
    const data = getDashboardData({ userId, startDate, endDate });
    res.json(data);
  })
);

router.get(
  '/records/:category',
  wrap((req, res) => {
    const { category } = req.params;
    const { userId = 1, startDate, endDate, search } = req.query;
    const records = queryCategoryRecords(category, { userId, startDate, endDate, search });
    res.json({ category, records });
  })
);

router.post(
  '/records/:category',
  wrap((req, res) => {
    const { category } = req.params;
    const result = createRecord(category, req.body);
    res.status(201).json(result);
  })
);

router.put(
  '/records/:category/:id',
  wrap((req, res) => {
    const { category, id } = req.params;
    const result = updateRecord(category, id, req.body);
    res.json(result);
  })
);

router.delete(
  '/records/:category/:id',
  wrap((req, res) => {
    const { category, id } = req.params;
    const result = deleteRecord(category, id);
    res.json(result);
  })
);

router.get(
  '/coach',
  wrap((req, res) => {
    const { userId = 1, startDate, endDate } = req.query;
    const data = getCoachData({ userId, startDate, endDate });
    res.json(data);
  })
);

router.get(
  '/reports',
  wrap((req, res) => {
    const { userId = 1, period = 'daily', startDate, endDate } = req.query;
    const data = getReportsData({ userId, period, startDate, endDate });
    res.json(data);
  })
);

router.get(
  '/history',
  wrap((req, res) => {
    const { userId = 1, category, startDate, endDate, limit = 100 } = req.query;
    const db = getDb();
    const clauses = ['user_id = ?'];
    const params = [Number(userId)];

    if (category && category !== 'all') {
      clauses.push('category = ?');
      params.push(category);
    }
    if (startDate) {
      clauses.push('record_date >= ?');
      params.push(startDate);
    }
    if (endDate) {
      clauses.push('record_date <= ?');
      params.push(endDate);
    }
    params.push(Math.min(500, Math.max(1, Number(limit) || 100)));

    const history = db
      .prepare(
        `SELECT * FROM emission_history WHERE ${clauses.join(' AND ')} ORDER BY record_date DESC, id DESC LIMIT ?`
      )
      .all(...params);
    res.json({ history });
  })
);

module.exports = router;
