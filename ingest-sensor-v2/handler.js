
const { Pool } = require('pg');

// ─── OPTIMISATION 1 : Pool de connexions explicite ───────────────────────────
// Une seule instance de Pool partagée par le container (pas recréée à chaque appel)
// maxConnections limité pour ne pas saturer PostgreSQL sous forte concurrence
const pool = new Pool({
  host: process.env.PG_HOST || 'postgres.iot-platform.svc.cluster.local',
  port: 5432,
  database: 'iotdb',
  user: 'iotuser',
  password: 'iotpass',
  max: 5,                // max 5 connexions par réplica de fonction
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 3000,
});

// ─── OPTIMISATION 3 : Keep-alive — init DB au démarrage du container ─────────
// initDB() s'exécute une seule fois au cold start, pas à chaque requête
// Ça "chauffe" aussi la connexion PG dès le démarrage
let dbReady = false;

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sensor_measures (
      id          SERIAL PRIMARY KEY,
      sensor_id   VARCHAR(50) NOT NULL,
      temperature FLOAT NOT NULL,
      vibration   FLOAT NOT NULL,
      energy      FLOAT NOT NULL,
      measured_at TIMESTAMPTZ NOT NULL,
      is_anomaly  BOOLEAN NOT NULL DEFAULT FALSE,
      anomaly_reasons TEXT[]
    );
  `);
  dbReady = true;
  console.log('[v2] DB initialisée et connexion établie');
}

initDB().catch(console.error);

// ─── OPTIMISATION 2 : Validation robuste ─────────────────────────────────────
function validatePayload(body) {
  const errors = [];

  if (!body.sensor_id || typeof body.sensor_id !== 'string' || body.sensor_id.trim() === '') {
    errors.push('sensor_id manquant ou invalide');
  }
  if (body.temperature == null || typeof body.temperature !== 'number' || isNaN(body.temperature)) {
    errors.push('temperature manquante ou non numérique');
  }
  if (body.vibration == null || typeof body.vibration !== 'number' || isNaN(body.vibration)) {
    errors.push('vibration manquante ou non numérique');
  }
  if (body.energy == null || typeof body.energy !== 'number' || isNaN(body.energy)) {
    errors.push('energy manquante ou non numérique');
  }
  if (!body.measured_at || isNaN(Date.parse(body.measured_at))) {
    errors.push('measured_at manquant ou date invalide');
  }

  // Plages physiquement cohérentes
  if (body.temperature != null && (body.temperature < -50 || body.temperature > 300)) {
    errors.push('temperature hors plage physique (-50 à 300°C)');
  }
  if (body.vibration != null && body.vibration < 0) {
    errors.push('vibration ne peut pas être négative');
  }
  if (body.energy != null && body.energy < 0) {
    errors.push('energy ne peut pas être négative');
  }

  return errors;
}

function detectAnomalies(data) {
  const reasons = [];
  if (data.temperature > 80)  reasons.push('temperature_high');
  if (data.temperature < -10) reasons.push('temperature_low');
  if (data.vibration > 4.5)   reasons.push('vibration_high');
  if (data.energy > 500)      reasons.push('energy_high');
  return reasons;
}

// ─── OPTIMISATION 2 : Retry sur erreur transitoire BDD ───────────────────────
async function insertWithRetry(params, maxRetries = 3) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const result = await pool.query(
        `INSERT INTO sensor_measures
          (sensor_id, temperature, vibration, energy, measured_at, is_anomaly, anomaly_reasons)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        params
      );
      return result;
    } catch (err) {
      const isTransient = err.code === 'ECONNRESET' || err.code === '57P03' || err.code === '08006';
      if (attempt === maxRetries || !isTransient) throw err;
      console.warn(`[v2] Tentative ${attempt} échouée (${err.code}), retry dans ${attempt * 100}ms`);
      await new Promise(r => setTimeout(r, attempt * 100));
    }
  }
}

module.exports = async (event, context) => {
  // ─── OPTIMISATION 3 : Health check pour keep-alive ───────────────────────
  if (event.method === 'GET') {
    return context.status(200).succeed({
      status: 'ok',
      db_ready: dbReady,
      version: 'v2'
    });
  }

  try {
    const body = typeof event.body === 'string'
      ? JSON.parse(event.body)
      : event.body;

    // ─── OPTIMISATION 2 : Validation stricte avant tout traitement ───────────
    const validationErrors = validatePayload(body);
    if (validationErrors.length > 0) {
      return context.status(400).succeed({ errors: validationErrors });
    }

    const { sensor_id, temperature, vibration, energy, measured_at } = body;
    const anomalyReasons = detectAnomalies({ temperature, vibration, energy });
    const isAnomaly = anomalyReasons.length > 0;

    const result = await insertWithRetry([
      sensor_id, temperature, vibration, energy, measured_at, isAnomaly, anomalyReasons
    ]);

    return context.status(201).succeed({
      id: result.rows[0].id,
      sensor_id,
      is_anomaly: isAnomaly,
      anomaly_reasons: anomalyReasons,
      version: 'v2'
    });

  } catch (err) {
    console.error('[v2] Erreur:', err.message);
    return context.status(500).succeed({ error: err.message });
  }
};