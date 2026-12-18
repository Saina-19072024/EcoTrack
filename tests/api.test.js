const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const {
  calculateTransportationEmission,
  calculateElectricityEmission,
  calculateWaterEmission,
  calculateWasteEmission
} = require('../src/utils/emissionFactors');
const { createApp } = require('../src/server');
const { closeDb, getDb } = require('../src/db/database');

async function requestJson(baseUrl, method, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function runTests() {
  console.log('1. Testing emission factor calculations...');
  const tCalc = calculateTransportationEmission({
    vehicleType: 'car',
    fuelType: 'petrol',
    distanceKm: 25
  });
  assert.equal(tCalc.co2eKg, 4.8);
  assert.equal(tCalc.factor, 0.192);

  const eCalc = calculateElectricityEmission({ kwh: 10, sourceType: 'grid_standard' });
  assert.equal(eCalc.co2eKg, 4.75);

  const wCalc = calculateWaterEmission({ liters: 1000, usageType: 'standard' });
  assert.equal(wCalc.co2eKg, 0.344);

  const wstCalc = calculateWasteEmission({ category: 'plastic', weightKg: 5 });
  assert.equal(wstCalc.co2eKg, 2.9);

  assert.throws(() =>
    calculateTransportationEmission({ vehicleType: 'car', fuelType: 'petrol', distanceKm: -5 })
  );
  console.log('   ✓ Emission calculations and validation passed.');

  // Use isolated temp DB for automated test suite
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecotrack-test-'));
  const testDbPath = path.join(tmpDir, 'test.db');

  let server;
  let baseUrl;

  const startServer = () =>
    new Promise((resolve) => {
      const app = createApp(testDbPath);
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

  const stopServer = () =>
    new Promise((resolve) => {
      server.close(() => {
        closeDb();
        resolve();
      });
    });

  try {
    await startServer();
    console.log('2. Verifying SQLite tables and seed data...');
    const db = getDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => r.name);
    for (const required of [
      'users',
      'transportation_records',
      'electricity_records',
      'water_records',
      'waste_records',
      'emission_history'
    ]) {
      assert.ok(tables.includes(required), `Missing table ${required}`);
    }

    const health = await requestJson(baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.users, 1);

    const factors = await requestJson(baseUrl, 'GET', '/api/factors');
    assert.equal(factors.status, 200);
    assert.ok(factors.data.transportation.vehicles.car);
    console.log('   ✓ Database schema, health, and factors verified.');

    console.log('3. Testing CRUD operations across all 4 categories + validation...');
    const beforeDash = await requestJson(baseUrl, 'GET', '/api/dashboard?userId=1');
    assert.equal(beforeDash.status, 200);
    const initialTotal = beforeDash.data.summary.totalCarbonFootprintKg;
    assert.equal(initialTotal, 0);
    assert.ok(beforeDash.data.sustainability.score >= 0);

    // Invalid input check
    const badTransport = await requestJson(baseUrl, 'POST', '/api/records/transportation', {
      userId: 1,
      recordDate: '2026-12-15',
      vehicleType: 'car',
      fuelType: 'petrol',
      distanceKm: -10
    });
    assert.equal(badTransport.status, 400);

    // Create Transportation (100 km * 0.192 = 19.2 kg)
    const createTr = await requestJson(baseUrl, 'POST', '/api/records/transportation', {
      userId: 1,
      recordDate: '2026-12-15',
      vehicleType: 'car',
      fuelType: 'petrol',
      distanceKm: 100,
      notes: 'API test trip'
    });
    assert.equal(createTr.status, 201);
    assert.equal(createTr.data.record.co2e_kg, 19.2);
    const trId = createTr.data.record.id;

    // Update Transportation (50 km * 0.053 electric = 2.65 kg)
    const updateTr = await requestJson(baseUrl, 'PUT', `/api/records/transportation/${trId}`, {
      vehicleType: 'car',
      fuelType: 'electric',
      distanceKm: 50,
      notes: 'Updated EV trip'
    });
    assert.equal(updateTr.status, 200);
    assert.equal(updateTr.data.record.co2e_kg, 2.65);

    // Create Electricity, Water, Waste
    const createEl = await requestJson(baseUrl, 'POST', '/api/records/electricity', {
      userId: 1,
      recordDate: '2026-12-15',
      kwh: 20,
      sourceType: 'grid_standard',
      notes: 'API test meter'
    });
    assert.equal(createEl.status, 201);
    assert.equal(createEl.data.record.co2e_kg, 9.5);

    const createWa = await requestJson(baseUrl, 'POST', '/api/records/water', {
      userId: 1,
      recordDate: '2026-12-15',
      liters: 500,
      usageType: 'standard'
    });
    assert.equal(createWa.status, 201);
    assert.equal(createWa.data.record.co2e_kg, 0.172);

    const createWs = await requestJson(baseUrl, 'POST', '/api/records/waste', {
      userId: 1,
      recordDate: '2026-12-15',
      wasteCategory: 'plastic',
      weightKg: 4
    });
    assert.equal(createWs.status, 201);
    assert.equal(createWs.data.record.co2e_kg, 2.32);

    // Verify dashboard automatically reflects additions
    const afterCreateDash = await requestJson(baseUrl, 'GET', '/api/dashboard?userId=1');
    const expectedIncrease = 2.65 + 9.5 + 0.172 + 2.32;
    assert.ok(
      Math.abs(afterCreateDash.data.summary.totalCarbonFootprintKg - (initialTotal + expectedIncrease)) < 0.001
    );

    // Verify AI Coach & Reports & History
    const coach = await requestJson(baseUrl, 'GET', '/api/coach?userId=1');
    assert.equal(coach.status, 200);
    assert.ok(coach.data.coaching.recommendations.length > 0);
    assert.ok(coach.data.coaching.topDriver.co2eKg > 0);

    const report = await requestJson(baseUrl, 'GET', '/api/reports?userId=1&period=weekly');
    assert.equal(report.status, 200);
    assert.ok(report.data.series.length > 0);
    assert.ok(report.data.history.length > 0);

    // Delete Electricity, Water, Waste, Transportation
    assert.equal((await requestJson(baseUrl, 'DELETE', `/api/records/electricity/${createEl.data.record.id}`)).status, 200);
    assert.equal((await requestJson(baseUrl, 'DELETE', `/api/records/water/${createWa.data.record.id}`)).status, 200);
    assert.equal((await requestJson(baseUrl, 'DELETE', `/api/records/waste/${createWs.data.record.id}`)).status, 200);

    // Leave trId in DB to verify persistence across server restart!
    console.log('   ✓ CRUD, validation, dashboard aggregation, coach, and reports passed.');

    console.log('4. Testing SQLite persistence across server restart...');
    await stopServer();
    await startServer();

    const afterRestartRecords = await requestJson(baseUrl, 'GET', '/api/records/transportation?userId=1');
    const persisted = afterRestartRecords.data.records.find((r) => r.id === trId);
    assert.ok(persisted, 'Record should persist after server restart');
    assert.equal(persisted.co2e_kg, 2.65);
    assert.equal(persisted.notes, 'Updated EV trip');

    // Clean up persisted test record
    assert.equal((await requestJson(baseUrl, 'DELETE', `/api/records/transportation/${trId}`)).status, 200);

    // Test user creation and profile update
    const newUser = await requestJson(baseUrl, 'POST', '/api/users', {
      name: 'Test Analyst',
      email: 'analyst@ecotrack.test',
      dailyTargetKg: 7.5,
      householdSize: 3
    });
    assert.equal(newUser.status, 201);
    const updUser = await requestJson(baseUrl, 'PUT', `/api/users/${newUser.data.user.id}`, {
      dailyTargetKg: 8.0
    });
    assert.equal(updUser.status, 200);
    assert.equal(updUser.data.user.daily_target_kg, 8.0);
    console.log('   ✓ Persistence across server restart and user profile endpoints passed.');

    console.log('\nALL ECOTRACK AUTOMATED TESTS PASSED SUCCESSFULLY!');
  } finally {
    if (server) await stopServer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
