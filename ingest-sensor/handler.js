const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.PG_HOST || 'postgres.iot-platform.svc.cluster.local',
  port: 5432,
  database: 'iotdb',
  user: 'iotuser',
  password: 'iotpass',
});

// Initialise la table au démarrage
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
}

initDB().catch(console.error);

// Détection d'anomalies
function detectAnomalies(data) {
  const reasons = [];
  if (data.temperature > 80)  reasons.push('temperature_high');
  if (data.temperature < -10) reasons.push('temperature_low');
  if (data.vibration > 4.5)   reasons.push('vibration_high');
  if (data.energy > 500)      reasons.push('energy_high');
  return reasons;
}

module.exports = async (event, context) => {
  try {
    const body = typeof event.body === 'string'
      ? JSON.parse(event.body)
      : event.body;

    const { sensor_id, temperature, vibration, energy, measured_at } = body;

    // Validation
    if (!sensor_id || temperature == null || vibration == null || energy == null || !measured_at) {
      return context.status(400).succeed({
        error: 'Champs manquants : sensor_id, temperature, vibration, energy, measured_at requis'
      });
    }

    const anomalyReasons = detectAnomalies({ temperature, vibration, energy });
    const isAnomaly = anomalyReasons.length > 0;

    const result = await pool.query(
      `INSERT INTO sensor_measures
        (sensor_id, temperature, vibration, energy, measured_at, is_anomaly, anomaly_reasons)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [sensor_id, temperature, vibration, energy, measured_at, isAnomaly, anomalyReasons]
    );

    return context.status(201).succeed({
      id: result.rows[0].id,
      sensor_id,
      is_anomaly: isAnomaly,
      anomaly_reasons: anomalyReasons
    });

  } catch (err) {
    console.error(err);
    return context.status(500).succeed({ error: err.message });
  }
};