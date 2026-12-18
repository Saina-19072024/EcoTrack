(() => {
  const state = {
    userId: 1,
    users: [],
    factors: null,
    activeView: 'overview',
    activeCategory: 'transportation',
    editingRecordId: null,
    pendingDelete: null,
    trendMode: 'bar',
    dashFilter: { startDate: '', endDate: '' },
    reportPeriod: 'daily',
    reportFilter: { startDate: '', endDate: '' },
    lastDashboardData: null,
    lastReportData: null,
    currentRecords: []
  };

  const VIEW_META = {
    overview: {
      title: 'Carbon Footprint Overview',
      subtitle: 'Real-time emission telemetry backed by SQLite storage'
    },
    tracker: {
      title: 'Track Carbon Emissions',
      subtitle: 'Log, edit, and calculate emissions with documented factors'
    },
    coach: {
      title: 'AI Sustainability Coach',
      subtitle: 'Personalized recommendations computed from your actual records'
    },
    reports: {
      title: 'Analytics & Reports',
      subtitle: 'Daily, weekly, and monthly trends with audit history'
    },
    settings: {
      title: 'Profile & Emission Factors',
      subtitle: 'Manage carbon targets and inspect calculation methodology'
    }
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function todayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function offsetIso(daysAgo) {
    const now = new Date();
    now.setDate(now.getDate() - daysAgo);
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function fmtKg(val, decimals = 2) {
    return `${Number(val || 0).toFixed(decimals)} kg`;
  }

  function showToast(message, isError = false) {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${isError ? 'error' : ''}`;
    toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4200);
  }

  function setActiveView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
    const target = $(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    const meta = VIEW_META[viewName] || VIEW_META.overview;
    $('pageTitle').textContent = meta.title;
    $('pageSubtitle').textContent = meta.subtitle;

    // Close mobile sidebar
    $('sidebar').classList.remove('open');
    $('sidebarOverlay').classList.remove('open');

    if (viewName === 'overview') loadDashboard();
    if (viewName === 'tracker') loadTrackerRecords();
    if (viewName === 'coach') loadCoach();
    if (viewName === 'reports') loadReports();
    if (viewName === 'settings') populateSettings();
  }

  /* ---------------- INITIALIZATION ---------------- */
  async function init() {
    try {
      const [factors, usersRes] = await Promise.all([
        window.EcoApi.getFactors(),
        window.EcoApi.getUsers()
      ]);
      state.factors = factors;
      state.users = usersRes.users;
      if (state.users.length > 0) {
        state.userId = state.users[0].id;
      }

      renderUserSelect();
      populateFactorSelects();
      renderFactorsReference();

      $('recordDateInput').value = todayIso();
      $('reportStartDate').value = offsetIso(29);
      $('reportEndDate').value = todayIso();
      state.reportFilter = {
        startDate: $('reportStartDate').value,
        endDate: $('reportEndDate').value
      };

      bindEvents();
      switchTrackerCategory('transportation');
      await loadDashboard();
    } catch (err) {
      showToast(`Initialization failed: ${err.message}`, true);
    }
  }

  function renderUserSelect() {
    const select = $('activeUserSelect');
    select.innerHTML = state.users
      .map((u) => `<option value="${u.id}">${escapeHtml(u.name)}</option>`)
      .join('');
    select.value = String(state.userId);
    updateSidebarUserChip();
  }

  function updateSidebarUserChip() {
    const user = state.users.find((u) => u.id === Number(state.userId));
    if (!user) return;
    const initials = user.name
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] || '')
      .join('')
      .toUpperCase();
    $('sidebarAvatar').textContent = initials || 'ET';
    $('sidebarUserName').textContent = user.name;
    $('sidebarUserTarget').textContent = `Target: ${user.daily_target_kg} kg/day`;
  }

  function populateFactorSelects() {
    const f = state.factors;
    if (!f) return;

    const vehicleSelect = $('vehicleTypeSelect');
    vehicleSelect.innerHTML = Object.entries(f.transportation.vehicles)
      .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
      .join('');
    populateFuelOptions(vehicleSelect.value);

    $('electricitySourceSelect').innerHTML = Object.entries(f.electricity.sources)
      .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)} (${v.factor} kg/kWh)</option>`)
      .join('');

    $('waterUsageSelect').innerHTML = Object.entries(f.water.usageTypes)
      .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)} (${v.factor} kg/L)</option>`)
      .join('');

    $('wasteCategorySelect').innerHTML = Object.entries(f.waste.categories)
      .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)} (${v.factor} kg/kg)</option>`)
      .join('');
  }

  function populateFuelOptions(vehicleType, selectedFuel) {
    const vehicle = state.factors?.transportation?.vehicles?.[vehicleType];
    const fuelSelect = $('fuelTypeSelect');
    if (!vehicle) return;
    fuelSelect.innerHTML = Object.entries(vehicle.fuels)
      .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)} (${v.factor} kg/km)</option>`)
      .join('');
    if (selectedFuel && vehicle.fuels[selectedFuel]) {
      fuelSelect.value = selectedFuel;
    }
  }

  /* ---------------- EVENT BINDING ---------------- */
  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => setActiveView(btn.dataset.view));
    });

    $('mobileMenuBtn').addEventListener('click', () => {
      $('sidebar').classList.toggle('open');
      $('sidebarOverlay').classList.toggle('open');
    });

    $('sidebarOverlay').addEventListener('click', () => {
      $('sidebar').classList.remove('open');
      $('sidebarOverlay').classList.remove('open');
    });

    $('quickLogBtn').addEventListener('click', () => {
      setActiveView('tracker');
    });

    $('viewAllHistoryBtn').addEventListener('click', () => {
      setActiveView('reports');
    });

    $('activeUserSelect').addEventListener('change', async (e) => {
      state.userId = Number(e.target.value);
      updateSidebarUserChip();
      cancelEditMode();
      await refreshActiveView();
      showToast('Switched active user profile.');
    });

    // Dashboard category jump cards
    document.querySelectorAll('.cat-card[data-jump-category]').forEach((card) => {
      card.addEventListener('click', () => {
        switchTrackerCategory(card.dataset.jumpCategory);
        setActiveView('tracker');
      });
    });

    // Dashboard preset date filters
    document.querySelectorAll('#view-overview .preset-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#view-overview .preset-pills .pill-btn').forEach((b) =>
          b.classList.remove('active')
        );
        btn.classList.add('active');
        const range = btn.dataset.range;
        if (range === 'all') {
          state.dashFilter = { startDate: '', endDate: '' };
          $('dashStartDate').value = '';
          $('dashEndDate').value = '';
        } else {
          const days = Number(range);
          const start = offsetIso(days - 1);
          const end = todayIso();
          state.dashFilter = { startDate: start, endDate: end };
          $('dashStartDate').value = start;
          $('dashEndDate').value = end;
        }
        loadDashboard();
      });
    });

    $('dashApplyFilterBtn').addEventListener('click', () => {
      const start = $('dashStartDate').value;
      const end = $('dashEndDate').value;
      if (start && end && start > end) {
        showToast('Start date cannot be after end date.', true);
        return;
      }
      document.querySelectorAll('#view-overview .preset-pills .pill-btn').forEach((b) =>
        b.classList.remove('active')
      );
      state.dashFilter = { startDate: start, endDate: end };
      loadDashboard();
    });

    $('dashResetFilterBtn').addEventListener('click', () => {
      $('dashStartDate').value = '';
      $('dashEndDate').value = '';
      state.dashFilter = { startDate: '', endDate: '' };
      document.querySelectorAll('#view-overview .preset-pills .pill-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.range === 'all');
      });
      loadDashboard();
    });

    $('trendBarBtn').addEventListener('click', () => {
      state.trendMode = 'bar';
      $('trendBarBtn').classList.add('active');
      $('trendLineBtn').classList.remove('active');
      if (state.lastDashboardData) {
        window.EcoCharts.renderDashTrend(
          'dashTrendChart',
          state.lastDashboardData.charts.dailyTrend,
          'bar'
        );
      }
    });

    $('trendLineBtn').addEventListener('click', () => {
      state.trendMode = 'line';
      $('trendLineBtn').classList.add('active');
      $('trendBarBtn').classList.remove('active');
      if (state.lastDashboardData) {
        window.EcoCharts.renderDashTrend(
          'dashTrendChart',
          state.lastDashboardData.charts.dailyTrend,
          'line'
        );
      }
    });

    // Tracker tabs
    document.querySelectorAll('.tracker-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTrackerCategory(btn.dataset.category);
        loadTrackerRecords();
      });
    });

    // Live calculation preview listeners
    $('vehicleTypeSelect').addEventListener('change', (e) => {
      populateFuelOptions(e.target.value);
      updateCalculationPreview();
    });

    [
      'fuelTypeSelect',
      'distanceKmInput',
      'kwhInput',
      'electricitySourceSelect',
      'waterLitersInput',
      'waterUsageSelect',
      'wasteCategorySelect',
      'wasteWeightInput'
    ].forEach((id) => {
      $(id).addEventListener('input', updateCalculationPreview);
      $(id).addEventListener('change', updateCalculationPreview);
    });

    $('emissionForm').addEventListener('submit', handleRecordSubmit);
    $('cancelEditBtn').addEventListener('click', cancelEditMode);
    $('resetFormBtn').addEventListener('click', () => {
      cancelEditMode();
      resetCategoryInputs();
      updateCalculationPreview();
    });

    $('recordSearchInput').addEventListener('input', () => {
      renderTrackerTable(state.currentRecords);
    });

    // Delete modal actions
    $('cancelDeleteBtn').addEventListener('click', closeDeleteModal);
    $('confirmDeleteBtn').addEventListener('click', confirmDeleteRecord);

    // Coach
    $('refreshCoachBtn').addEventListener('click', loadCoach);

    // Reports
    document.querySelectorAll('#reportPeriodGroup .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#reportPeriodGroup .pill-btn').forEach((b) =>
          b.classList.remove('active')
        );
        btn.classList.add('active');
        state.reportPeriod = btn.dataset.period;
        loadReports();
      });
    });

    $('runReportBtn').addEventListener('click', () => {
      const start = $('reportStartDate').value;
      const end = $('reportEndDate').value;
      if (start && end && start > end) {
        showToast('Report start date cannot be after end date.', true);
        return;
      }
      state.reportFilter = { startDate: start, endDate: end };
      loadReports();
    });

    $('historyCategoryFilter').addEventListener('change', loadFilteredHistory);
    $('exportCsvBtn').addEventListener('click', exportReportCsv);

    // Settings
    $('profileForm').addEventListener('submit', handleProfileUpdate);
    $('newUserForm').addEventListener('submit', handleCreateUser);
  }

  async function refreshActiveView() {
    if (state.activeView === 'overview') await loadDashboard();
    else if (state.activeView === 'tracker') await loadTrackerRecords();
    else if (state.activeView === 'coach') await loadCoach();
    else if (state.activeView === 'reports') await loadReports();
    else if (state.activeView === 'settings') populateSettings();
  }

  /* ---------------- DASHBOARD ---------------- */
  async function loadDashboard() {
    try {
      const data = await window.EcoApi.getDashboard({
        userId: state.userId,
        startDate: state.dashFilter.startDate,
        endDate: state.dashFilter.endDate
      });
      state.lastDashboardData = data;
      renderDashboard(data);
    } catch (err) {
      showToast(`Failed to load dashboard: ${err.message}`, true);
    }
  }

  function renderDashboard(data) {
    const { summary, sustainability, charts, recentHistory } = data;
    const totalRecords =
      summary.transportation.count +
      summary.electricity.count +
      summary.water.count +
      summary.waste.count;

    $('kpiTotalCo2').textContent = `${summary.totalCarbonFootprintKg.toFixed(2)} kg CO2e`;
    $('kpiTotalRecords').textContent = `${totalRecords} database record(s)`;

    $('kpiDailyCo2').textContent = `${summary.dailyEmissionsKg.toFixed(2)} kg CO2e`;
    $('kpiDailyAvg').textContent = `Avg: ${sustainability.dailyAverageKg.toFixed(2)} kg/day`;

    $('kpiWeeklyCo2').textContent = `${summary.weeklyEmissionsKg.toFixed(2)} kg CO2e`;
    $('kpiPriorWeekCo2').textContent = `Prior 7D: ${summary.priorWeekEmissionsKg.toFixed(2)} kg CO2e`;

    const deltaBadge = $('kpiWeeklyDeltaBadge');
    if (summary.priorWeekEmissionsKg > 0) {
      const pct =
        ((summary.weeklyEmissionsKg - summary.priorWeekEmissionsKg) /
          summary.priorWeekEmissionsKg) *
        100;
      const sign = pct > 0 ? '+' : '';
      deltaBadge.textContent = `${sign}${pct.toFixed(1)}% vs prior`;
      deltaBadge.className = `kpi-badge ${pct <= 0 ? 'badge-green' : 'badge-amber'}`;
    } else {
      deltaBadge.textContent = '7 Days';
      deltaBadge.className = 'kpi-badge badge-slate';
    }

    $('kpiMonthlyCo2').textContent = `${summary.monthlyEmissionsKg.toFixed(2)} kg CO2e`;
    $('kpiMonthlyTarget').textContent = `Daily goal: ${data.user.daily_target_kg} kg CO2e`;

    // Category cards
    $('catTransportCo2').textContent = `${summary.transportation.co2eKg.toFixed(2)} kg CO2e`;
    $('catTransportMeta').textContent = `${summary.transportation.totalKm.toFixed(1)} km · ${summary.transportation.count} log(s)`;

    $('catElectricityCo2').textContent = `${summary.electricity.co2eKg.toFixed(2)} kg CO2e`;
    $('catElectricityMeta').textContent = `${summary.electricity.totalKwh.toFixed(1)} kWh · ${summary.electricity.count} log(s)`;

    $('catWaterLiters').textContent = `${summary.water.totalLiters.toFixed(0)} L`;
    $('catWaterMeta').textContent = `${summary.water.co2eKg.toFixed(3)} kg CO2e · ${summary.water.count} log(s)`;

    $('catWasteKg').textContent = `${summary.waste.totalWeightKg.toFixed(1)} kg`;
    $('catWasteMeta').textContent = `${summary.waste.co2eKg.toFixed(2)} kg CO2e · ${summary.waste.count} log(s)`;

    // Sustainability Score Ring
    const score = sustainability.score;
    const circumference = 314.16;
    const ring = $('scoreRingFill');
    if (score === null) {
      $('scoreNumber').textContent = '--';
      ring.style.strokeDashoffset = circumference;
    } else {
      $('scoreNumber').textContent = String(score);
      ring.style.strokeDashoffset = String(circumference - (score / 100) * circumference);
      ring.style.stroke = score >= 70 ? '#10b981' : score >= 50 ? '#f59e0b' : '#ef4444';
    }

    $('scoreGradePill').textContent = sustainability.grade;
    $('scoreStatusLabel').textContent = sustainability.status;
    $('scoreSummaryText').textContent = sustainability.summary;

    const mobPct = Math.round(sustainability.factors.lowCarbonMobilityShare);
    const wstPct = Math.round(sustainability.factors.wasteDiversionRate);
    const clnPct = Math.round(sustainability.factors.cleanEnergyShare);
    $('metricMobilityPct').textContent = `${mobPct}%`;
    $('barMobility').style.width = `${mobPct}%`;
    $('metricWastePct').textContent = `${wstPct}%`;
    $('barWaste').style.width = `${wstPct}%`;
    $('metricCleanPct').textContent = `${clnPct}%`;
    $('barClean').style.width = `${clnPct}%`;

    // Charts
    window.EcoCharts.renderDashTrend('dashTrendChart', charts.dailyTrend, state.trendMode);
    window.EcoCharts.renderCategoryDoughnut('dashCategoryChart', charts.categoryBreakdown);
    window.EcoCharts.renderWeeklyComparison('dashWeeklyChart', charts.weeklyComparison);

    // Recent History
    const tbody = $('recentHistoryBody');
    if (!recentHistory.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="muted-text">No emission history recorded yet.</td></tr>';
    } else {
      tbody.innerHTML = recentHistory
        .map(
          (row) => `
          <tr>
            <td>${escapeHtml(row.record_date)}</td>
            <td><span class="kpi-badge badge-slate">${escapeHtml(row.category)}</span></td>
            <td>${escapeHtml(row.action)}</td>
            <td>${escapeHtml(row.summary)}</td>
            <td><span class="formula-pill">${escapeHtml(row.calculation_breakdown)}</span></td>
            <td class="text-right"><strong>${Number(row.co2e_kg).toFixed(3)}</strong></td>
          </tr>
        `
        )
        .join('');
    }
  }

  /* ---------------- TRACKER (CRUD + LIVE CALCULATION) ---------------- */
  function switchTrackerCategory(category) {
    state.activeCategory = category;
    cancelEditMode();

    document.querySelectorAll('.tracker-tabs .tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.category === category);
    });

    document.querySelectorAll('.cat-field').forEach((el) => {
      el.classList.toggle('hidden', el.dataset.cat !== category);
    });

    const labels = {
      transportation: 'Transportation',
      electricity: 'Electricity',
      water: 'Water Consumption',
      waste: 'Waste Generation'
    };
    $('trackerFormTitle').textContent = `Log ${labels[category]} Emission`;
    $('trackerTableTitle').textContent = `${labels[category]} Records`;
    clearFormError();
    updateCalculationPreview();
  }

  function showFormError(msg) {
    const box = $('formErrorBanner');
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  function clearFormError() {
    const box = $('formErrorBanner');
    box.textContent = '';
    box.classList.add('hidden');
  }

  function updateCalculationPreview() {
    const f = state.factors;
    if (!f) return;
    const cat = state.activeCategory;
    let factor = 0;
    let qty = 0;
    let unit = '';
    let factorUnit = '';
    let source = '';

    if (cat === 'transportation') {
      const v = $('vehicleTypeSelect').value;
      const fuel = $('fuelTypeSelect').value;
      factor = f.transportation.vehicles?.[v]?.fuels?.[fuel]?.factor ?? 0;
      qty = Number($('distanceKmInput').value);
      unit = 'km';
      factorUnit = 'kg CO2e/km';
      source = f.transportation.source;
    } else if (cat === 'electricity') {
      const src = $('electricitySourceSelect').value || 'grid_standard';
      factor = f.electricity.sources?.[src]?.factor ?? 0.475;
      qty = Number($('kwhInput').value);
      unit = 'kWh';
      factorUnit = 'kg CO2e/kWh';
      source = f.electricity.source;
    } else if (cat === 'water') {
      const usage = $('waterUsageSelect').value || 'standard';
      factor = f.water.usageTypes?.[usage]?.factor ?? 0.000344;
      qty = Number($('waterLitersInput').value);
      unit = 'L';
      factorUnit = 'kg CO2e/L';
      source = f.water.source;
    } else if (cat === 'waste') {
      const wCat = $('wasteCategorySelect').value || 'general_landfill';
      factor = f.waste.categories?.[wCat]?.factor ?? 0.45;
      qty = Number($('wasteWeightInput').value);
      unit = 'kg';
      factorUnit = 'kg CO2e/kg';
      source = f.waste.source;
    }

    const validQty = Number.isFinite(qty) && qty >= 0 ? qty : 0;
    const co2 = validQty * factor;
    const decimals = cat === 'water' ? 4 : 3;

    $('calcPreviewResult').textContent = `${co2.toFixed(decimals)} kg CO2e`;
    $('calcPreviewFormula').textContent = `${validQty} ${unit} × ${factor} ${factorUnit} = ${co2.toFixed(decimals)} kg CO2e`;
    $('calcPreviewSource').textContent = `Source: ${source}`;
  }

  function resetCategoryInputs() {
    $('recordDateInput').value = todayIso();
    $('distanceKmInput').value = '';
    $('kwhInput').value = '';
    $('waterLitersInput').value = '';
    $('wasteWeightInput').value = '';
    $('notesInput').value = '';
    clearFormError();
  }

  function cancelEditMode() {
    state.editingRecordId = null;
    $('cancelEditBtn').classList.add('hidden');
    $('submitRecordBtn').textContent = 'Save Record';
    const labels = {
      transportation: 'Transportation',
      electricity: 'Electricity',
      water: 'Water Consumption',
      waste: 'Waste Generation'
    };
    $('trackerFormTitle').textContent = `Log ${labels[state.activeCategory]} Emission`;
    clearFormError();
  }

  function validateAndBuildPayload() {
    const recordDate = $('recordDateInput').value;
    if (!recordDate) {
      return { error: 'Please select a valid date.' };
    }

    const notes = $('notesInput').value.trim();
    const cat = state.activeCategory;

    if (cat === 'transportation') {
      const distanceKm = Number($('distanceKmInput').value);
      if ($('distanceKmInput').value === '' || !Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > 100000) {
        return { error: 'Please enter a valid distance between 0 and 100,000 km.' };
      }
      return {
        payload: {
          userId: state.userId,
          recordDate,
          vehicleType: $('vehicleTypeSelect').value,
          fuelType: $('fuelTypeSelect').value,
          distanceKm,
          notes
        }
      };
    }

    if (cat === 'electricity') {
      const kwh = Number($('kwhInput').value);
      if ($('kwhInput').value === '' || !Number.isFinite(kwh) || kwh < 0 || kwh > 1000000) {
        return { error: 'Please enter a valid electricity value between 0 and 1,000,000 kWh.' };
      }
      return {
        payload: {
          userId: state.userId,
          recordDate,
          kwh,
          sourceType: $('electricitySourceSelect').value,
          notes
        }
      };
    }

    if (cat === 'water') {
      const liters = Number($('waterLitersInput').value);
      if ($('waterLitersInput').value === '' || !Number.isFinite(liters) || liters < 0 || liters > 10000000) {
        return { error: 'Please enter valid water consumption between 0 and 10,000,000 liters.' };
      }
      return {
        payload: {
          userId: state.userId,
          recordDate,
          liters,
          usageType: $('waterUsageSelect').value,
          notes
        }
      };
    }

    if (cat === 'waste') {
      const weightKg = Number($('wasteWeightInput').value);
      if ($('wasteWeightInput').value === '' || !Number.isFinite(weightKg) || weightKg < 0 || weightKg > 100000) {
        return { error: 'Please enter valid waste weight between 0 and 100,000 kg.' };
      }
      return {
        payload: {
          userId: state.userId,
          recordDate,
          wasteCategory: $('wasteCategorySelect').value,
          weightKg,
          notes
        }
      };
    }

    return { error: 'Unknown category' };
  }

  async function handleRecordSubmit(e) {
    e.preventDefault();
    clearFormError();

    const { payload, error } = validateAndBuildPayload();
    if (error) {
      showFormError(error);
      return;
    }

    try {
      const cat = state.activeCategory;
      if (state.editingRecordId) {
        const res = await window.EcoApi.updateRecord(cat, state.editingRecordId, payload);
        showToast(`Updated ${cat} entry (${res.calculation.co2eKg.toFixed(3)} kg CO2e).`);
      } else {
        const res = await window.EcoApi.createRecord(cat, payload);
        showToast(`Saved ${cat} entry (${res.calculation.co2eKg.toFixed(3)} kg CO2e).`);
      }

      cancelEditMode();
      resetCategoryInputs();
      updateCalculationPreview();
      await loadTrackerRecords();
      // Keep dashboard metrics synchronized in background
      loadDashboard();
    } catch (err) {
      showFormError(err.message);
      showToast(err.message, true);
    }
  }

  async function loadTrackerRecords() {
    try {
      const res = await window.EcoApi.getRecords(state.activeCategory, { userId: state.userId });
      state.currentRecords = res.records || [];
      renderTrackerTable(state.currentRecords);
    } catch (err) {
      showToast(`Failed to load records: ${err.message}`, true);
    }
  }

  function renderTrackerTable(records) {
    const query = $('recordSearchInput').value.trim().toLowerCase();
    const filtered = query
      ? records.filter((r) => JSON.stringify(r).toLowerCase().includes(query))
      : records;

    $('trackerTableCount').textContent = `${filtered.length} record(s)`;

    const cat = state.activeCategory;
    const thead = $('trackerTableHead');
    const tbody = $('trackerTableBody');

    const headers = {
      transportation: ['Date', 'Vehicle / Fuel', 'Distance', 'Factor', 'CO2e (kg)', 'Notes', 'Actions'],
      electricity: ['Date', 'Source', 'Usage', 'Factor', 'CO2e (kg)', 'Notes', 'Actions'],
      water: ['Date', 'Usage Type', 'Volume', 'Factor', 'CO2e (kg)', 'Notes', 'Actions'],
      waste: ['Date', 'Category', 'Weight', 'Factor', 'CO2e (kg)', 'Notes', 'Actions']
    };

    thead.innerHTML = `<tr>${headers[cat]
      .map((h, i) => `<th class="${i === 4 ? 'text-right' : ''}">${h}</th>`)
      .join('')}</tr>`;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted-text">No ${cat} records found.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((r) => {
        let col2 = '';
        let col3 = '';
        if (cat === 'transportation') {
          const vLabel = state.factors?.transportation?.vehicles?.[r.vehicle_type]?.label || r.vehicle_type;
          col2 = `${escapeHtml(vLabel)} (${escapeHtml(r.fuel_type)})`;
          col3 = `${r.distance_km} km`;
        } else if (cat === 'electricity') {
          const sLabel = state.factors?.electricity?.sources?.[r.source_type]?.label || r.source_type;
          col2 = escapeHtml(sLabel);
          col3 = `${r.kwh} kWh`;
        } else if (cat === 'water') {
          const wLabel = state.factors?.water?.usageTypes?.[r.usage_type]?.label || r.usage_type;
          col2 = escapeHtml(wLabel);
          col3 = `${r.liters} L`;
        } else if (cat === 'waste') {
          const cLabel = state.factors?.waste?.categories?.[r.category]?.label || r.category;
          col2 = escapeHtml(cLabel);
          col3 = `${r.weight_kg} kg`;
        }

        return `
          <tr>
            <td>${escapeHtml(r.record_date)}</td>
            <td>${col2}</td>
            <td>${col3}</td>
            <td><span class="formula-pill">${r.emission_factor}</span></td>
            <td class="text-right"><strong>${Number(r.co2e_kg).toFixed(cat === 'water' ? 4 : 3)}</strong></td>
            <td>${escapeHtml(r.notes || '—')}</td>
            <td>
              <div class="action-btns">
                <button class="btn btn-secondary btn-sm edit-rec-btn" data-id="${r.id}" type="button">Edit</button>
                <button class="btn btn-danger btn-sm del-rec-btn" data-id="${r.id}" type="button">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.edit-rec-btn').forEach((btn) => {
      btn.addEventListener('click', () => startEditRecord(Number(btn.dataset.id)));
    });
    tbody.querySelectorAll('.del-rec-btn').forEach((btn) => {
      btn.addEventListener('click', () => openDeleteModal(cat, Number(btn.dataset.id)));
    });
  }

  function startEditRecord(id) {
    const rec = state.currentRecords.find((r) => r.id === id);
    if (!rec) return;

    state.editingRecordId = id;
    $('recordDateInput').value = rec.record_date;
    $('notesInput').value = rec.notes || '';

    const cat = state.activeCategory;
    if (cat === 'transportation') {
      $('vehicleTypeSelect').value = rec.vehicle_type;
      populateFuelOptions(rec.vehicle_type, rec.fuel_type);
      $('distanceKmInput').value = rec.distance_km;
    } else if (cat === 'electricity') {
      $('kwhInput').value = rec.kwh;
      $('electricitySourceSelect').value = rec.source_type;
    } else if (cat === 'water') {
      $('waterLitersInput').value = rec.liters;
      $('waterUsageSelect').value = rec.usage_type;
    } else if (cat === 'waste') {
      $('wasteCategorySelect').value = rec.category;
      $('wasteWeightInput').value = rec.weight_kg;
    }

    $('trackerFormTitle').textContent = `Edit ${cat} Record #${id}`;
    $('submitRecordBtn').textContent = 'Update Record';
    $('cancelEditBtn').classList.remove('hidden');
    clearFormError();
    updateCalculationPreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openDeleteModal(category, id) {
    state.pendingDelete = { category, id };
    $('deleteModalMessage').textContent = `Are you sure you want to delete ${category} record #${id}? Your dashboard totals and emission history will update automatically.`;
    $('deleteModal').classList.remove('hidden');
  }

  function closeDeleteModal() {
    state.pendingDelete = null;
    $('deleteModal').classList.add('hidden');
  }

  async function confirmDeleteRecord() {
    if (!state.pendingDelete) return;
    const { category, id } = state.pendingDelete;
    closeDeleteModal();

    try {
      await window.EcoApi.deleteRecord(category, id);
      if (state.editingRecordId === id) {
        cancelEditMode();
        resetCategoryInputs();
      }
      showToast(`Deleted ${category} record #${id}.`);
      await loadTrackerRecords();
      loadDashboard();
    } catch (err) {
      showToast(`Delete failed: ${err.message}`, true);
    }
  }

  /* ---------------- AI SUSTAINABILITY COACH ---------------- */
  async function loadCoach() {
    try {
      const data = await window.EcoApi.getCoach({ userId: state.userId });
      const { coaching } = data;

      $('coachSummaryText').textContent = coaching.insightsSummary;
      $('coachRecordsCount').textContent = String(coaching.analyzedRecords);
      $('coachTopDriver').textContent = coaching.topDriver
        ? `${coaching.topDriver.label} (${coaching.topDriver.sharePct}%)`
        : 'N/A';
      $('coachSavingsKg').textContent = `${coaching.potentialMonthlySavingsKg.toFixed(2)} kg CO2e`;

      const grid = $('coachRecommendationsGrid');
      if (!coaching.recommendations.length) {
        grid.innerHTML =
          '<article class="card"><p class="muted-text">No recommendations available yet. Add emission records in Track Emissions to receive personalized coaching.</p></article>';
        return;
      }

      grid.innerHTML = coaching.recommendations
        .map(
          (rec) => `
          <article class="card coach-card priority-${escapeHtml(rec.priority)}">
            <div class="coach-card-top">
              <span class="kpi-badge badge-slate">${escapeHtml(rec.category)}</span>
              <span class="kpi-badge ${
                rec.priority === 'high' ? 'badge-amber' : 'badge-green'
              }">${escapeHtml(rec.priority.toUpperCase())} PRIORITY</span>
            </div>
            <h3>${escapeHtml(rec.title)}</h3>
            <div class="coach-evidence"><strong>Observed Data:</strong> ${escapeHtml(rec.evidence)}</div>
            <p class="coach-action"><strong>Action Plan:</strong> ${escapeHtml(rec.action)}</p>
            <div class="coach-impact">
              <span class="muted-text">Estimated Reduction</span>
              <strong class="text-green">${escapeHtml(rec.impactLabel)}</strong>
            </div>
          </article>
        `
        )
        .join('');
    } catch (err) {
      showToast(`Failed to load AI Coach: ${err.message}`, true);
    }
  }

  /* ---------------- ANALYTICS & REPORTS ---------------- */
  async function loadReports() {
    try {
      const data = await window.EcoApi.getReports({
        userId: state.userId,
        period: state.reportPeriod,
        startDate: state.reportFilter.startDate,
        endDate: state.reportFilter.endDate
      });
      state.lastReportData = data;
      renderReports(data);
    } catch (err) {
      showToast(`Failed to generate report: ${err.message}`, true);
    }
  }

  function renderReports(data) {
    $('repTotalKg').textContent = `${data.totals.overall.toFixed(2)} kg CO2e`;
    $('repRecordCount').textContent = `${data.stats.totalRecords} record(s) in range`;
    $('repActivePeriods').textContent = String(data.stats.activePeriods);
    $('repPeriodLabel').textContent = `${data.period} bucket(s) with activity`;
    $('repAvgKg').textContent = `${data.stats.averagePerActivePeriodKg.toFixed(2)} kg`;
    $('repPeakPeriod').textContent = data.stats.peakPeriod || 'None';
    $('repPeakKg').textContent = `${data.stats.peakPeriodKg.toFixed(2)} kg CO2e`;
    $('repTrendSubtitle').textContent = `${data.period.toUpperCase()} emissions from ${data.startDate} to ${data.endDate}`;

    window.EcoCharts.renderReportTrend('reportTrendChart', data.series);
    window.EcoCharts.renderReportCategoryComparison('reportCategoryChart', data.totals);

    const summaryBody = $('reportSummaryBody');
    const nonEmpty = data.series.filter((r) => r.total > 0);
    if (!nonEmpty.length) {
      summaryBody.innerHTML =
        '<tr><td colspan="6" class="muted-text">No emissions logged in the selected date range.</td></tr>';
    } else {
      summaryBody.innerHTML = nonEmpty
        .map(
          (row) => `
          <tr>
            <td><strong>${escapeHtml(row.date)}</strong></td>
            <td class="text-right">${row.transportation.toFixed(3)}</td>
            <td class="text-right">${row.electricity.toFixed(3)}</td>
            <td class="text-right">${row.water.toFixed(4)}</td>
            <td class="text-right">${row.waste.toFixed(3)}</td>
            <td class="text-right"><strong>${row.total.toFixed(3)}</strong></td>
          </tr>
        `
        )
        .join('');
    }

    renderHistoryTable(data.history);
  }

  async function loadFilteredHistory() {
    try {
      const cat = $('historyCategoryFilter').value;
      const res = await window.EcoApi.getHistory({
        userId: state.userId,
        category: cat,
        startDate: state.reportFilter.startDate,
        endDate: state.reportFilter.endDate
      });
      renderHistoryTable(res.history || []);
    } catch (err) {
      showToast(`Failed to filter history: ${err.message}`, true);
    }
  }

  function renderHistoryTable(history) {
    const body = $('reportHistoryBody');
    if (!history.length) {
      body.innerHTML =
        '<tr><td colspan="6" class="muted-text">No history events found for this filter.</td></tr>';
      return;
    }

    body.innerHTML = history
      .map((h) => {
        const sign = h.delta_kg > 0 ? '+' : '';
        return `
          <tr>
            <td>${escapeHtml(h.record_date)}</td>
            <td><span class="kpi-badge badge-slate">${escapeHtml(h.category)}</span></td>
            <td>${escapeHtml(h.action)}</td>
            <td>${escapeHtml(h.summary)}</td>
            <td><span class="formula-pill">${escapeHtml(h.calculation_breakdown)}</span></td>
            <td class="text-right">${sign}${Number(h.delta_kg).toFixed(3)}</td>
          </tr>
        `;
      })
      .join('');
  }

  function exportReportCsv() {
    if (!state.lastReportData || !state.lastReportData.series.length) {
      showToast('No report data available to export.', true);
      return;
    }

    const lines = ['Period,Transportation_kg_CO2e,Electricity_kg_CO2e,Water_kg_CO2e,Waste_kg_CO2e,Total_kg_CO2e'];
    for (const row of state.lastReportData.series) {
      lines.push(
        `${row.date},${row.transportation},${row.electricity},${row.water},${row.waste},${row.total}`
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ecotrack-${state.reportPeriod}-report-${todayIso()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('Exported CSV report.');
  }

  /* ---------------- SETTINGS & FACTORS ---------------- */
  function populateSettings() {
    const user = state.users.find((u) => u.id === Number(state.userId));
    if (!user) return;
    $('profileNameInput').value = user.name;
    $('profileEmailInput').value = user.email;
    $('profileTargetInput').value = user.daily_target_kg;
    $('profileHouseholdInput').value = user.household_size;
  }

  async function handleProfileUpdate(e) {
    e.preventDefault();
    const name = $('profileNameInput').value.trim();
    const dailyTargetKg = Number($('profileTargetInput').value);
    const householdSize = Number($('profileHouseholdInput').value);

    if (!name) {
      showToast('Profile name is required.', true);
      return;
    }
    if (!Number.isFinite(dailyTargetKg) || dailyTargetKg <= 0) {
      showToast('Daily target must be greater than 0.', true);
      return;
    }
    if (!Number.isInteger(householdSize) || householdSize < 1) {
      showToast('Household size must be a positive whole number.', true);
      return;
    }

    try {
      const res = await window.EcoApi.updateUser(state.userId, {
        name,
        dailyTargetKg,
        householdSize
      });
      const idx = state.users.findIndex((u) => u.id === res.user.id);
      if (idx >= 0) state.users[idx] = res.user;
      renderUserSelect();
      showToast('Profile updated and sustainability targets recalculated.');
      loadDashboard();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    const name = $('newUserName').value.trim();
    const email = $('newUserEmail').value.trim();
    const dailyTargetKg = Number($('newUserTarget').value || 10);
    const householdSize = Number($('newUserHousehold').value || 1);

    if (!name || !email) {
      showToast('Name and valid email are required.', true);
      return;
    }

    try {
      const res = await window.EcoApi.createUser({
        name,
        email,
        dailyTargetKg,
        householdSize
      });
      state.users.push(res.user);
      state.userId = res.user.id;
      renderUserSelect();
      populateSettings();
      $('newUserName').value = '';
      $('newUserEmail').value = '';
      showToast(`Created and switched to profile "${res.user.name}".`);
      loadDashboard();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderFactorsReference() {
    const f = state.factors;
    if (!f) return;

    const groups = [];

    const transportRows = [];
    for (const v of Object.values(f.transportation.vehicles)) {
      for (const fuel of Object.values(v.fuels)) {
        transportRows.push(`<tr><td>${escapeHtml(v.label)} (${escapeHtml(fuel.label)})</td><td class="text-right"><strong>${fuel.factor}</strong> kg CO2e/km</td></tr>`);
      }
    }
    groups.push({ title: `Transportation (${f.transportation.source})`, rows: transportRows });

    const elecRows = Object.values(f.electricity.sources).map(
      (s) => `<tr><td>${escapeHtml(s.label)}</td><td class="text-right"><strong>${s.factor}</strong> kg CO2e/kWh</td></tr>`
    );
    groups.push({ title: `Electricity (${f.electricity.source})`, rows: elecRows });

    const waterRows = Object.values(f.water.usageTypes).map(
      (w) => `<tr><td>${escapeHtml(w.label)}</td><td class="text-right"><strong>${w.factor}</strong> kg CO2e/liter</td></tr>`
    );
    groups.push({ title: `Water (${f.water.source})`, rows: waterRows });

    const wasteRows = Object.values(f.waste.categories).map(
      (w) => `<tr><td>${escapeHtml(w.label)}</td><td class="text-right"><strong>${w.factor}</strong> kg CO2e/kg</td></tr>`
    );
    groups.push({ title: `Waste (${f.waste.source})`, rows: wasteRows });

    $('factorsReferenceContainer').innerHTML = groups
      .map(
        (g) => `
        <div>
          <div class="factor-group-title">${escapeHtml(g.title)}</div>
          <table class="data-table">
            <tbody>${g.rows.join('')}</tbody>
          </table>
        </div>
      `
      )
      .join('');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
