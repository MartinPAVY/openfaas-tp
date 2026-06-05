const http = require('http');

const GATEWAY = 'http://localhost:8080';
const TOTAL_REQUESTS = 200;
const CONCURRENCY = 20;
const SENSORS = ['capteur-01', 'capteur-02', 'capteur-03', 'capteur-04', 'capteur-05'];

function randomMeasure(invalid = false) {
  if (invalid) {
    // Payload invalide pour tester la validation v2
    return { sensor_id: '', temperature: 'pas_un_nombre', vibration: -5, energy: null };
  }
  const isAnomaly = Math.random() < 0.1;
  return {
    sensor_id: SENSORS[Math.floor(Math.random() * SENSORS.length)],
    temperature: isAnomaly ? 85 + Math.random() * 20 : 20 + Math.random() * 55,
    vibration:   isAnomaly ? 5 + Math.random() * 2   : 0.5 + Math.random() * 3.5,
    energy:      100 + Math.random() * 400,
    measured_at: new Date().toISOString()
  };
}

function post(path, payload) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const start = Date.now();
    const req = http.request({
      hostname: 'localhost', port: 8080, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({
        status: res.statusCode,
        duration: Date.now() - start,
        isAnomaly: (() => { try { return JSON.parse(data).is_anomaly; } catch { return null; } })()
      }));
    });
    req.on('error', (err) => resolve({ status: 0, duration: Date.now() - start, error: err.message }));
    req.write(body);
    req.end();
  });
}

function stats(results) {
  const durations = results.map(r => r.duration).sort((a, b) => a - b);
  const errors    = results.filter(r => r.status !== 201);
  return {
    total:    results.length,
    errors:   errors.length,
    avg:      Math.round(durations.reduce((s, d) => s + d, 0) / durations.length),
    min:      durations[0],
    p50:      durations[Math.floor(durations.length * 0.50)],
    p90:      durations[Math.floor(durations.length * 0.90)],
    p99:      durations[Math.floor(durations.length * 0.99)],
    max:      durations[durations.length - 1],
  };
}

async function runSimulation(label, path) {
  console.log(`\n🚀 ${label} — ${TOTAL_REQUESTS} requêtes, ${CONCURRENCY} en parallèle`);
  const allResults = [];
  const batches = Math.ceil(TOTAL_REQUESTS / CONCURRENCY);

  for (let i = 0; i < batches; i++) {
    const batchSize = Math.min(CONCURRENCY, TOTAL_REQUESTS - i * CONCURRENCY);
    const promises  = Array.from({ length: batchSize }, () => post(path, randomMeasure()));
    process.stdout.write(`  Batch ${i + 1}/${batches}... `);
    const results = await Promise.all(promises);
    allResults.push(...results);
    console.log(`avg: ${Math.round(results.reduce((s, r) => s + r.duration, 0) / results.length)}ms`);
  }
  return stats(allResults);
}

async function testValidation() {
  console.log('\n🔍 Test validation v2 — 5 payloads invalides');
  const results = await Promise.all(
    Array.from({ length: 5 }, () => post('/function/ingest-sensor-v2', randomMeasure(true)))
  );
  results.forEach(r => console.log(`  status: ${r.status} (attendu: 400)`));
}

function printStats(label, s) {
  console.log(`
  ${label}
  ──────────────────────────────
  Total   : ${s.total} | Erreurs: ${s.errors}
  Min     : ${s.min}ms
  Avg     : ${s.avg}ms
  P50     : ${s.p50}ms
  P90     : ${s.p90}ms
  P99     : ${s.p99}ms
  Max     : ${s.max}ms`);
}

async function main() {
  const s1 = await runSimulation('ingest-sensor v1', '/function/ingest-sensor');
  const s2 = await runSimulation('ingest-sensor v2', '/function/ingest-sensor-v2');

  await testValidation();

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📊 COMPARAISON V1 vs V2');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  printStats('v1 — sans optimisations', s1);
  printStats('v2 — avec optimisations', s2);

  console.log(`
  Gain P90 : ${s1.p90 - s2.p90}ms (${Math.round((1 - s2.p90 / s1.p90) * 100)}% amélioration)
  Gain P99 : ${s1.p99 - s2.p99}ms (${Math.round((1 - s2.p99 / s1.p99) * 100)}% amélioration)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
}

main();