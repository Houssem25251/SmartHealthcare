// gRPC service: receives vital signs and raises alerts in real time
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const PORT = process.env.PORT || 50051;
const ORCHESTRATOR_URL = process.env.ORCHESTRATOR_URL || 'http://localhost:3004';
const COOLDOWN_MS = Number(process.env.ALERT_COOLDOWN_MS || 15000);

const definition = protoLoader.loadSync(path.join(__dirname, 'telemetry.proto'), { defaults: true });
const proto = grpc.loadPackageDefinition(definition).telemetry;

const latest = new Map();    // patientId -> last measurement
const lastSent = new Map();  // avoids calling an ambulance every second

// Demo thresholds, to be validated by a doctor in a real system
function analyse(v) {
  const alerts = [];
  const add = (type, value, critical) => alerts.push({
    patientId: v.patientId, type, value,
    severity: critical ? 'CRITICAL' : 'HIGH',
    timestamp: v.timestamp,
  });

  // 0 means "not measured" (the default value in proto3)
  if (v.heartRate > 0 && (v.heartRate > 130 || v.heartRate < 40)) {
    add('CARDIAC', `${v.heartRate} bpm`, v.heartRate >= 170 || v.heartRate <= 35);
  }
  if (v.spo2 > 0 && v.spo2 < 90) add('RESPIRATORY', `SpO2 ${v.spo2}%`, v.spo2 < 85);
  if (v.fall) add('FALL', 'fall detected', true);
  return alerts;
}

async function forward(alert) {
  const key = `${alert.patientId}:${alert.type}:${alert.severity}`;
  if (Date.now() - (lastSent.get(key) || 0) < COOLDOWN_MS) return;
  lastSent.set(key, Date.now());

  try {
    const res = await fetch(`${ORCHESTRATOR_URL}/alerts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alert),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    console.log(`Alert handled by the orchestrator: ${key}`);
  } catch (err) {
    lastSent.delete(key); // allow a new attempt
    console.error(`Orchestrator unreachable: ${err.message}`);
  }
}

function streamVitals(call) {
  call.on('data', vital => {
    if (!vital.patientId) return;
    vital.timestamp = vital.timestamp || new Date().toISOString();
    latest.set(vital.patientId, vital);

    for (const alert of analyse(vital)) {
      console.log(`ALERT ${alert.severity} ${alert.patientId} ${alert.type} ${alert.value}`);
      call.write(alert);
      forward(alert);
    }
  });
  call.on('end', () => call.end());
  call.on('error', err => console.error(`Stream error: ${err.message}`));
}

function getLatestVital(call, callback) {
  const vital = latest.get(call.request.patientId);
  if (!vital) return callback({ code: grpc.status.NOT_FOUND, message: 'No measurement yet' });
  callback(null, vital);
}

const server = new grpc.Server();
server.addService(proto.Telemetry.service, { StreamVitals: streamVitals, GetLatestVital: getLatestVital });
server.bindAsync(`0.0.0.0:${PORT}`, grpc.ServerCredentials.createInsecure(), err => {
  if (err) throw err;
  console.log(`gRPC service running on port ${PORT}`);
});
