const path = require('node:path');
const express = require('express');
const { initializeDatabase, closeDb } = require('./db/database');
const apiRouter = require('./routes/api');

function createApp(customDbPath) {
  initializeDatabase(customDbPath);

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Serve Chart.js locally from node_modules so charts work reliably offline & online
  const chartJsDist = path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist');
  app.use('/vendor/chart.js', express.static(chartJsDist));

  // Static frontend assets
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));

  // API routes
  app.use('/api', apiRouter);

  // Unknown API routes return JSON 404
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });

  // Fallback to index.html for frontend routes
  app.get('*', (req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // Centralized error handler
  app.use((err, req, res, _next) => {
    const status = err.status || 500;
    res.status(status).json({
      error: err.message || 'Internal server error'
    });
  });

  return app;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3000);
  const app = createApp();
  const server = app.listen(PORT, () => {
    console.log(`EcoTrack server running at http://localhost:${PORT}`);
  });

  const shutdown = () => {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
