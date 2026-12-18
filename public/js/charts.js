window.EcoCharts = (() => {
  const instances = {};

  const COLORS = {
    transportation: '#15803d',
    electricity: '#f59e0b',
    water: '#0284c7',
    waste: '#7c3aed',
    totalLine: '#065f46',
    weeklyBar: '#10b981'
  };

  function destroyIfExists(id) {
    if (instances[id]) {
      instances[id].destroy();
      delete instances[id];
    }
  }

  function renderDashTrend(canvasId, series, mode = 'bar') {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;
    destroyIfExists(canvasId);

    const labels = series.map((d) => d.date);
    const datasets =
      mode === 'line'
        ? [
            {
              label: 'Total CO2e (kg)',
              data: series.map((d) => d.total),
              borderColor: COLORS.totalLine,
              backgroundColor: 'rgba(16, 185, 129, 0.16)',
              fill: true,
              tension: 0.3,
              pointRadius: 3
            }
          ]
        : [
            {
              label: 'Transportation',
              data: series.map((d) => d.transportation),
              backgroundColor: COLORS.transportation,
              borderRadius: 4
            },
            {
              label: 'Electricity',
              data: series.map((d) => d.electricity),
              backgroundColor: COLORS.electricity,
              borderRadius: 4
            },
            {
              label: 'Water',
              data: series.map((d) => d.water),
              backgroundColor: COLORS.water,
              borderRadius: 4
            },
            {
              label: 'Waste',
              data: series.map((d) => d.waste),
              backgroundColor: COLORS.waste,
              borderRadius: 4
            }
          ];

    instances[canvasId] = new Chart(canvas, {
      type: mode === 'line' ? 'line' : 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom' },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${Number(ctx.parsed.y).toFixed(3)} kg CO2e`
            }
          }
        },
        scales: {
          x: { stacked: mode !== 'line', grid: { display: false } },
          y: {
            stacked: mode !== 'line',
            beginAtZero: true,
            title: { display: true, text: 'kg CO2e' }
          }
        }
      }
    });
  }

  function renderCategoryDoughnut(canvasId, breakdown) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;
    destroyIfExists(canvasId);

    const values = [
      breakdown.transportation || 0,
      breakdown.electricity || 0,
      breakdown.water || 0,
      breakdown.waste || 0
    ];
    const hasData = values.some((v) => v > 0);

    instances[canvasId] = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: hasData
          ? ['Transportation', 'Electricity', 'Water', 'Waste']
          : ['No Emissions Logged'],
        datasets: [
          {
            data: hasData ? values : [1],
            backgroundColor: hasData
              ? [COLORS.transportation, COLORS.electricity, COLORS.water, COLORS.waste]
              : ['#e5e7eb'],
            borderWidth: 2,
            borderColor: '#ffffff'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: { position: 'bottom' },
          tooltip: {
            callbacks: {
              label: (ctx) =>
                hasData
                  ? `${ctx.label}: ${Number(ctx.parsed).toFixed(3)} kg CO2e`
                  : 'No emission data yet'
            }
          }
        }
      }
    });
  }

  function renderWeeklyComparison(canvasId, weeklySeries) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;
    destroyIfExists(canvasId);

    instances[canvasId] = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: weeklySeries.map((w) => w.date),
        datasets: [
          {
            label: 'Weekly Total (kg CO2e)',
            data: weeklySeries.map((w) => w.total),
            backgroundColor: COLORS.weeklyBar,
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' },
          tooltip: {
            callbacks: {
              label: (ctx) => `${Number(ctx.parsed.y).toFixed(2)} kg CO2e`
            }
          }
        },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, title: { display: true, text: 'kg CO2e' } }
        }
      }
    });
  }

  function renderReportTrend(canvasId, series) {
    renderDashTrend(canvasId, series, 'bar');
  }

  function renderReportCategoryComparison(canvasId, totals) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || typeof Chart === 'undefined') return;
    destroyIfExists(canvasId);

    instances[canvasId] = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: ['Transportation', 'Electricity', 'Water', 'Waste'],
        datasets: [
          {
            label: 'Total CO2e (kg)',
            data: [
              totals.transportation || 0,
              totals.electricity || 0,
              totals.water || 0,
              totals.waste || 0
            ],
            backgroundColor: [
              COLORS.transportation,
              COLORS.electricity,
              COLORS.water,
              COLORS.waste
            ],
            borderRadius: 6
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${Number(ctx.parsed.x).toFixed(3)} kg CO2e`
            }
          }
        },
        scales: {
          x: { beginAtZero: true, title: { display: true, text: 'kg CO2e' } },
          y: { grid: { display: false } }
        }
      }
    });
  }

  return {
    renderDashTrend,
    renderCategoryDoughnut,
    renderWeeklyComparison,
    renderReportTrend,
    renderReportCategoryComparison
  };
})();
