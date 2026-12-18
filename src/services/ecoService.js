const { getDb } = require('../db/database');
const {
  calculateTransportationEmission,
  calculateElectricityEmission,
  calculateWaterEmission,
  calculateWasteEmission
} = require('../utils/emissionFactors');
const {
  computeSustainabilityScore,
  generateSustainabilityRecommendations
} = require('../utils/sustainabilityEngine');

const TABLE_BY_CATEGORY = {
  transportation: 'transportation_records',
  electricity: 'electricity_records',
  water: 'water_records',
  waste: 'waste_records'
};

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function offsetIsoDate(daysAgo) {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  now.setDate(now.getDate() - daysAgo);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return false;
  }
  const parsed = new Date(`${str}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === str;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function getUserById(userId = 1) {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(userId));
  if (!user) {
    const err = new Error(`User ${userId} not found.`);
    err.status = 404;
    throw err;
  }
  return user;
}

function queryCategoryRecords(category, { userId = 1, startDate, endDate, search } = {}) {
  const table = TABLE_BY_CATEGORY[category];
  if (!table) {
    const err = new Error(`Invalid category: ${category}`);
    err.status = 400;
    throw err;
  }

  const db = getDb();
  const clauses = ['user_id = ?'];
  const params = [Number(userId)];

  if (startDate) {
    if (!isValidIsoDate(startDate)) {
      const err = new Error('Invalid startDate format. Use YYYY-MM-DD.');
      err.status = 400;
      throw err;
    }
    clauses.push('record_date >= ?');
    params.push(startDate);
  }
  if (endDate) {
    if (!isValidIsoDate(endDate)) {
      const err = new Error('Invalid endDate format. Use YYYY-MM-DD.');
      err.status = 400;
      throw err;
    }
    clauses.push('record_date <= ?');
    params.push(endDate);
  }

  let rows = db
    .prepare(`SELECT * FROM ${table} WHERE ${clauses.join(' AND ')} ORDER BY record_date DESC, id DESC`)
    .all(...params);

  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    rows = rows.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
  }

  return rows;
}

function fetchAllRecords(userId = 1, filters = {}) {
  return {
    transportation: queryCategoryRecords('transportation', { userId, ...filters }),
    electricity: queryCategoryRecords('electricity', { userId, ...filters }),
    water: queryCategoryRecords('water', { userId, ...filters }),
    waste: queryCategoryRecords('waste', { userId, ...filters })
  };
}

function computeCalculation(category, payload) {
  switch (category) {
    case 'transportation': {
      const calc = calculateTransportationEmission({
        vehicleType: payload.vehicleType,
        fuelType: payload.fuelType,
        distanceKm: payload.distanceKm
      });
      return {
        calc,
        summary: `${calc.breakdown.vehicleLabel} (${calc.breakdown.fuelLabel}) - ${payload.distanceKm} km`
      };
    }
    case 'electricity': {
      const calc = calculateElectricityEmission({
        kwh: payload.kwh,
        sourceType: payload.sourceType || 'grid_standard'
      });
      return {
        calc,
        summary: `${calc.breakdown.sourceLabel} - ${payload.kwh} kWh`
      };
    }
    case 'water': {
      const calc = calculateWaterEmission({
        liters: payload.liters,
        usageType: payload.usageType || 'standard'
      });
      return {
        calc,
        summary: `${calc.breakdown.usageLabel} - ${payload.liters} L`
      };
    }
    case 'waste': {
      const calc = calculateWasteEmission({
        category: payload.wasteCategory || payload.category,
        weightKg: payload.weightKg
      });
      return {
        calc,
        summary: `${calc.breakdown.categoryLabel} - ${payload.weightKg} kg`
      };
    }
    default: {
      const err = new Error(`Invalid category: ${category}`);
      err.status = 400;
      throw err;
    }
  }
}

function createRecord(category, payload) {
  const userId = Number(payload.userId || 1);
  getUserById(userId);

  const recordDate = payload.recordDate || todayIso();
  if (!isValidIsoDate(recordDate)) {
    const err = new Error('Please provide a valid date in YYYY-MM-DD format.');
    err.status = 400;
    throw err;
  }

  let computed;
  try {
    computed = computeCalculation(category, payload);
  } catch (e) {
    e.status = 400;
    throw e;
  }

  const { calc, summary } = computed;
  const notes = typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 300) : '';
  const db = getDb();

  db.exec('BEGIN TRANSACTION;');
  try {
    let recordId;
    if (category === 'transportation') {
      const res = db
        .prepare(
          `INSERT INTO transportation_records (user_id, record_date, vehicle_type, fuel_type, distance_km, emission_factor, co2e_kg, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          recordDate,
          payload.vehicleType,
          payload.fuelType,
          Number(payload.distanceKm),
          calc.factor,
          calc.co2eKg,
          notes
        );
      recordId = Number(res.lastInsertRowid);
    } else if (category === 'electricity') {
      const res = db
        .prepare(
          `INSERT INTO electricity_records (user_id, record_date, kwh, source_type, emission_factor, co2e_kg, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          recordDate,
          Number(payload.kwh),
          payload.sourceType || 'grid_standard',
          calc.factor,
          calc.co2eKg,
          notes
        );
      recordId = Number(res.lastInsertRowid);
    } else if (category === 'water') {
      const res = db
        .prepare(
          `INSERT INTO water_records (user_id, record_date, liters, usage_type, emission_factor, co2e_kg, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          recordDate,
          Number(payload.liters),
          payload.usageType || 'standard',
          calc.factor,
          calc.co2eKg,
          notes
        );
      recordId = Number(res.lastInsertRowid);
    } else if (category === 'waste') {
      const wasteCat = payload.wasteCategory || payload.category;
      const res = db
        .prepare(
          `INSERT INTO waste_records (user_id, record_date, category, weight_kg, emission_factor, co2e_kg, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(userId, recordDate, wasteCat, Number(payload.weightKg), calc.factor, calc.co2eKg, notes);
      recordId = Number(res.lastInsertRowid);
    }

    db.prepare(
      `INSERT INTO emission_history (user_id, category, record_id, record_date, action, co2e_kg, delta_kg, summary, calculation_breakdown)
       VALUES (?, ?, ?, ?, 'CREATE', ?, ?, ?, ?)`
    ).run(userId, category, recordId, recordDate, calc.co2eKg, calc.co2eKg, summary, calc.formula);

    db.exec('COMMIT;');

    const table = TABLE_BY_CATEGORY[category];
    const record = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(recordId);
    const dashboard = getDashboardData({ userId });
    return { record, calculation: calc, dashboard };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function updateRecord(category, id, payload) {
  const table = TABLE_BY_CATEGORY[category];
  if (!table) {
    const err = new Error(`Invalid category: ${category}`);
    err.status = 400;
    throw err;
  }

  const db = getDb();
  const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id));
  if (!existing) {
    const err = new Error(`Record #${id} not found in ${category}.`);
    err.status = 404;
    throw err;
  }

  const recordDate = payload.recordDate || existing.record_date;
  if (!isValidIsoDate(recordDate)) {
    const err = new Error('Please provide a valid date in YYYY-MM-DD format.');
    err.status = 400;
    throw err;
  }

  const mergedPayload = { ...payload };
  if (category === 'transportation') {
    mergedPayload.vehicleType = payload.vehicleType ?? existing.vehicle_type;
    mergedPayload.fuelType = payload.fuelType ?? existing.fuel_type;
    mergedPayload.distanceKm = payload.distanceKm ?? existing.distance_km;
  } else if (category === 'electricity') {
    mergedPayload.kwh = payload.kwh ?? existing.kwh;
    mergedPayload.sourceType = payload.sourceType ?? existing.source_type;
  } else if (category === 'water') {
    mergedPayload.liters = payload.liters ?? existing.liters;
    mergedPayload.usageType = payload.usageType ?? existing.usage_type;
  } else if (category === 'waste') {
    mergedPayload.wasteCategory = payload.wasteCategory ?? payload.category ?? existing.category;
    mergedPayload.weightKg = payload.weightKg ?? existing.weight_kg;
  }

  let computed;
  try {
    computed = computeCalculation(category, mergedPayload);
  } catch (e) {
    e.status = 400;
    throw e;
  }

  const { calc, summary } = computed;
  const notes =
    payload.notes !== undefined
      ? String(payload.notes).trim().slice(0, 300)
      : existing.notes;
  const deltaKg = round4(calc.co2eKg - existing.co2e_kg);

  db.exec('BEGIN TRANSACTION;');
  try {
    if (category === 'transportation') {
      db.prepare(
        `UPDATE transportation_records
         SET record_date = ?, vehicle_type = ?, fuel_type = ?, distance_km = ?, emission_factor = ?, co2e_kg = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        recordDate,
        mergedPayload.vehicleType,
        mergedPayload.fuelType,
        Number(mergedPayload.distanceKm),
        calc.factor,
        calc.co2eKg,
        notes,
        existing.id
      );
    } else if (category === 'electricity') {
      db.prepare(
        `UPDATE electricity_records
         SET record_date = ?, kwh = ?, source_type = ?, emission_factor = ?, co2e_kg = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        recordDate,
        Number(mergedPayload.kwh),
        mergedPayload.sourceType,
        calc.factor,
        calc.co2eKg,
        notes,
        existing.id
      );
    } else if (category === 'water') {
      db.prepare(
        `UPDATE water_records
         SET record_date = ?, liters = ?, usage_type = ?, emission_factor = ?, co2e_kg = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        recordDate,
        Number(mergedPayload.liters),
        mergedPayload.usageType,
        calc.factor,
        calc.co2eKg,
        notes,
        existing.id
      );
    } else if (category === 'waste') {
      db.prepare(
        `UPDATE waste_records
         SET record_date = ?, category = ?, weight_kg = ?, emission_factor = ?, co2e_kg = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        recordDate,
        mergedPayload.wasteCategory,
        Number(mergedPayload.weightKg),
        calc.factor,
        calc.co2eKg,
        notes,
        existing.id
      );
    }

    db.prepare(
      `INSERT INTO emission_history (user_id, category, record_id, record_date, action, co2e_kg, delta_kg, summary, calculation_breakdown)
       VALUES (?, ?, ?, ?, 'UPDATE', ?, ?, ?, ?)`
    ).run(existing.user_id, category, existing.id, recordDate, calc.co2eKg, deltaKg, summary, calc.formula);

    db.exec('COMMIT;');
    const updated = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(existing.id);
    const dashboard = getDashboardData({ userId: existing.user_id });
    return { record: updated, calculation: calc, dashboard };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function deleteRecord(category, id) {
  const table = TABLE_BY_CATEGORY[category];
  if (!table) {
    const err = new Error(`Invalid category: ${category}`);
    err.status = 400;
    throw err;
  }

  const db = getDb();
  const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id));
  if (!existing) {
    const err = new Error(`Record #${id} not found in ${category}.`);
    err.status = 404;
    throw err;
  }

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(existing.id);
    db.prepare(
      `INSERT INTO emission_history (user_id, category, record_id, record_date, action, co2e_kg, delta_kg, summary, calculation_breakdown)
       VALUES (?, ?, ?, ?, 'DELETE', 0, ?, ?, ?)`
    ).run(
      existing.user_id,
      category,
      existing.id,
      existing.record_date,
      round4(-existing.co2e_kg),
      `Deleted ${category} record #${existing.id} (${existing.co2e_kg} kg CO2e)`,
      `Removed ${existing.co2e_kg} kg CO2e from ${existing.record_date}`
    );

    db.exec('COMMIT;');
    const dashboard = getDashboardData({ userId: existing.user_id });
    return {
      deletedId: existing.id,
      category,
      removedCo2eKg: existing.co2e_kg,
      dashboard
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function sumCo2InRange(records, startDate, endDate) {
  return records
    .filter((r) => r.record_date >= startDate && r.record_date <= endDate)
    .reduce((sum, r) => sum + r.co2e_kg, 0);
}

function buildDailySeries(allRecords, startDate, endDate) {
  const map = new Map();

  // Populate continuous date slots if <= 60 days so charts look clean
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const spanDays = Math.round((end - start) / 86400000) + 1;

  if (spanDays > 0 && spanDays <= 90) {
    for (let i = 0; i < spanDays; i++) {
      const d = new Date(start);
      d.setUTCDate(start.getUTCDate() + i);
      const iso = d.toISOString().slice(0, 10);
      map.set(iso, { date: iso, transportation: 0, electricity: 0, water: 0, waste: 0, total: 0 });
    }
  }

  const addRows = (rows, key) => {
    for (const r of rows) {
      if (!map.has(r.record_date)) {
        map.set(r.record_date, {
          date: r.record_date,
          transportation: 0,
          electricity: 0,
          water: 0,
          waste: 0,
          total: 0
        });
      }
      const slot = map.get(r.record_date);
      slot[key] = round4(slot[key] + r.co2e_kg);
      slot.total = round4(slot.total + r.co2e_kg);
    }
  };

  addRows(allRecords.transportation, 'transportation');
  addRows(allRecords.electricity, 'electricity');
  addRows(allRecords.water, 'water');
  addRows(allRecords.waste, 'waste');

  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function getIsoWeekKey(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function aggregateByPeriod(dailySeries, period) {
  if (period === 'daily') {
    return dailySeries;
  }

  const buckets = new Map();
  for (const row of dailySeries) {
    const key = period === 'weekly' ? getIsoWeekKey(row.date) : row.date.slice(0, 7);
    if (!buckets.has(key)) {
      buckets.set(key, {
        date: key,
        transportation: 0,
        electricity: 0,
        water: 0,
        waste: 0,
        total: 0
      });
    }
    const b = buckets.get(key);
    b.transportation = round4(b.transportation + row.transportation);
    b.electricity = round4(b.electricity + row.electricity);
    b.water = round4(b.water + row.water);
    b.waste = round4(b.waste + row.waste);
    b.total = round4(b.total + row.total);
  }
  return Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function getDatabaseTotals(userId = 1) {
  const db = getDb();
  const uid = Number(userId);
  const sumRow = (table) =>
    db
      .prepare(
        `SELECT COALESCE(SUM(co2e_kg), 0) AS co2e_kg, COUNT(*) AS record_count
         FROM ${table}
         WHERE user_id = ?`
      )
      .get(uid);

  const tr = sumRow('transportation_records');
  const el = sumRow('electricity_records');
  const wa = sumRow('water_records');
  const ws = sumRow('waste_records');

  const totalCo2eKg = round4(tr.co2e_kg + el.co2e_kg + wa.co2e_kg + ws.co2e_kg);
  const totalCount = tr.record_count + el.record_count + wa.record_count + ws.record_count;

  return {
    totalCo2eKg,
    totalCount,
    byCategory: {
      transportation: round4(tr.co2e_kg),
      electricity: round4(el.co2e_kg),
      water: round4(wa.co2e_kg),
      waste: round4(ws.co2e_kg)
    }
  };
}

function getDashboardData({ userId = 1, startDate, endDate } = {}) {
  const user = getUserById(userId);
  const dbTotals = getDatabaseTotals(userId);
  const isFiltered = Boolean(startDate || endDate);
  const filtered = fetchAllRecords(userId, { startDate, endDate });
  const allUnfiltered = fetchAllRecords(userId);

  const today = todayIso();
  const weekStart = offsetIsoDate(6);
  const prevWeekStart = offsetIsoDate(13);
  const prevWeekEnd = offsetIsoDate(7);
  const monthStart = offsetIsoDate(29);

  const sumAll = (recs) => recs.reduce((s, r) => s + r.co2e_kg, 0);

  const transportCo2 = round4(sumAll(filtered.transportation));
  const electricityCo2 = round4(sumAll(filtered.electricity));
  const waterCo2 = round4(sumAll(filtered.water));
  const wasteCo2 = round4(sumAll(filtered.waste));
  const filteredTotalCo2 = round4(transportCo2 + electricityCo2 + waterCo2 + wasteCo2);
  const filteredCount =
    filtered.transportation.length +
    filtered.electricity.length +
    filtered.water.length +
    filtered.waste.length;

  const totalDistanceKm = round4(filtered.transportation.reduce((s, r) => s + r.distance_km, 0));
  const totalKwh = round4(filtered.electricity.reduce((s, r) => s + r.kwh, 0));
  const totalWaterLiters = round4(filtered.water.reduce((s, r) => s + r.liters, 0));
  const totalWasteKg = round4(filtered.waste.reduce((s, r) => s + r.weight_kg, 0));

  const flatAll = [
    ...allUnfiltered.transportation,
    ...allUnfiltered.electricity,
    ...allUnfiltered.water,
    ...allUnfiltered.waste
  ];

  const dailyCo2 = round4(sumCo2InRange(flatAll, today, today));
  const weeklyCo2 = round4(sumCo2InRange(flatAll, weekStart, today));
  const priorWeekCo2 = round4(sumCo2InRange(flatAll, prevWeekStart, prevWeekEnd));
  const monthlyCo2 = round4(sumCo2InRange(flatAll, monthStart, today));

  const sustainability = computeSustainabilityScore({
    user,
    transportRecords: filtered.transportation,
    electricityRecords: filtered.electricity,
    waterRecords: filtered.water,
    wasteRecords: filtered.waste,
    recent7DaysTotal: weeklyCo2,
    prior7DaysTotal: priorWeekCo2
  });

  const trendStart = startDate || offsetIsoDate(13);
  const trendEnd = endDate || today;
  const dailyTrend = buildDailySeries(filtered, trendStart, trendEnd);
  const weeklyComparison = aggregateByPeriod(
    buildDailySeries(allUnfiltered, offsetIsoDate(27), today),
    'weekly'
  );

  const db = getDb();
  const recentHistory = db
    .prepare(
      'SELECT * FROM emission_history WHERE user_id = ? ORDER BY id DESC LIMIT 8'
    )
    .all(Number(userId));

  return {
    user,
    isFiltered,
    summary: {
      totalCarbonFootprintKg: dbTotals.totalCo2eKg,
      totalRecordsCount: dbTotals.totalCount,
      filteredCarbonFootprintKg: filteredTotalCo2,
      filteredRecordsCount: filteredCount,
      dailyEmissionsKg: dailyCo2,
      weeklyEmissionsKg: weeklyCo2,
      priorWeekEmissionsKg: priorWeekCo2,
      monthlyEmissionsKg: monthlyCo2,
      transportation: {
        co2eKg: transportCo2,
        totalKm: totalDistanceKm,
        count: filtered.transportation.length
      },
      electricity: {
        co2eKg: electricityCo2,
        totalKwh,
        count: filtered.electricity.length
      },
      water: {
        co2eKg: waterCo2,
        totalLiters: totalWaterLiters,
        count: filtered.water.length
      },
      waste: {
        co2eKg: wasteCo2,
        totalWeightKg: totalWasteKg,
        count: filtered.waste.length
      }
    },
    sustainability,
    charts: {
      dailyTrend,
      categoryBreakdown: {
        transportation: transportCo2,
        electricity: electricityCo2,
        water: waterCo2,
        waste: wasteCo2
      },
      weeklyComparison
    },
    recentHistory
  };
}

function getCoachData({ userId = 1, startDate, endDate } = {}) {
  const user = getUserById(userId);
  const filtered = fetchAllRecords(userId, { startDate, endDate });
  const allUnfiltered = fetchAllRecords(userId);
  const flatAll = [
    ...allUnfiltered.transportation,
    ...allUnfiltered.electricity,
    ...allUnfiltered.water,
    ...allUnfiltered.waste
  ];

  const today = todayIso();
  const recent7DaysTotal = round4(sumCo2InRange(flatAll, offsetIsoDate(6), today));
  const prior7DaysTotal = round4(sumCo2InRange(flatAll, offsetIsoDate(13), offsetIsoDate(7)));

  const coaching = generateSustainabilityRecommendations({
    user,
    transportRecords: filtered.transportation,
    electricityRecords: filtered.electricity,
    waterRecords: filtered.water,
    wasteRecords: filtered.waste,
    recent7DaysTotal,
    prior7DaysTotal
  });

  const score = computeSustainabilityScore({
    user,
    transportRecords: filtered.transportation,
    electricityRecords: filtered.electricity,
    waterRecords: filtered.water,
    wasteRecords: filtered.waste,
    recent7DaysTotal,
    prior7DaysTotal
  });

  return { user, score, coaching };
}

function getReportsData({ userId = 1, period = 'daily', startDate, endDate } = {}) {
  if (!['daily', 'weekly', 'monthly'].includes(period)) {
    const err = new Error('Period must be daily, weekly, or monthly.');
    err.status = 400;
    throw err;
  }
  getUserById(userId);

  const effectiveStart = startDate || offsetIsoDate(29);
  const effectiveEnd = endDate || todayIso();

  const filtered = fetchAllRecords(userId, {
    startDate: effectiveStart,
    endDate: effectiveEnd
  });

  const dailySeries = buildDailySeries(filtered, effectiveStart, effectiveEnd);
  const aggregatedSeries = aggregateByPeriod(dailySeries, period);

  const totals = {
    transportation: round4(filtered.transportation.reduce((s, r) => s + r.co2e_kg, 0)),
    electricity: round4(filtered.electricity.reduce((s, r) => s + r.co2e_kg, 0)),
    water: round4(filtered.water.reduce((s, r) => s + r.co2e_kg, 0)),
    waste: round4(filtered.waste.reduce((s, r) => s + r.co2e_kg, 0))
  };
  totals.overall = round4(
    totals.transportation + totals.electricity + totals.water + totals.waste
  );

  const nonZeroBuckets = aggregatedSeries.filter((b) => b.total > 0);
  const peakBucket = nonZeroBuckets.reduce(
    (max, b) => (!max || b.total > max.total ? b : max),
    null
  );

  const db = getDb();
  const history = db
    .prepare(
      `SELECT * FROM emission_history
       WHERE user_id = ? AND record_date >= ? AND record_date <= ?
       ORDER BY record_date DESC, id DESC`
    )
    .all(Number(userId), effectiveStart, effectiveEnd);

  return {
    period,
    startDate: effectiveStart,
    endDate: effectiveEnd,
    totals,
    stats: {
      activePeriods: nonZeroBuckets.length,
      averagePerActivePeriodKg:
        nonZeroBuckets.length > 0 ? round4(totals.overall / nonZeroBuckets.length) : 0,
      peakPeriod: peakBucket ? peakBucket.date : null,
      peakPeriodKg: peakBucket ? peakBucket.total : 0,
      totalRecords:
        filtered.transportation.length +
        filtered.electricity.length +
        filtered.water.length +
        filtered.waste.length
    },
    series: aggregatedSeries,
    history
  };
}

module.exports = {
  getUserById,
  queryCategoryRecords,
  createRecord,
  updateRecord,
  deleteRecord,
  getDashboardData,
  getCoachData,
  getReportsData
};
