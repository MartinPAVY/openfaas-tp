const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.PG_HOST || 'postgres.iot-platform.svc.cluster.local',
  port: 5432,
  database: 'iotdb',
  user: 'iotuser',
  password: 'iotpass',
});

module.exports = async (event, context) => {
  try {
    const params = event.query || {};
    const limit  = parseInt(params.limit)  || 50;
    const onlyAnomalies = params.anomalies === 'true';
    const sensorId = params.sensor_id || null;

    let query = 'SELECT * FROM sensor_measures WHERE 1=1';
    const values = [];

    if (onlyAnomalies) {
      query += ' AND is_anomaly = TRUE';
    }
    if (sensorId) {
      values.push(sensorId);
      query += ` AND sensor_id = $${values.length}`;
    }

    query += ' ORDER BY measured_at DESC';
    values.push(limit);
    query += ` LIMIT $${values.length}`;

    const result = await pool.query(query, values);

    return context.status(200).succeed({
      count: result.rows.length,
      measures: result.rows
    });

  } catch (err) {
    console.error(err);
    return context.status(500).succeed({ error: err.message });
  }
};
