// Virtual IoT sensor: sends one measurement every second
// Usage: node sensor.js [patientId] [--crisis]
const path = require('node:path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const URL = process.env.GRPC_URL || 'localhost:50051';
const patientId = process.argv.slice(2).find(a => !a.startsWith('--')) || 'P001';
const crisis = process.argv.includes('--crisis');

const definition = protoLoader.loadSync(path.join(__dirname, 'telemetry.proto'), { defaults: true });
const proto = grpc.loadPackageDefinition(definition).telemetry;
const client = new proto.Telemetry(URL, grpc.credentials.createInsecure());

const stream = client.StreamVitals();
stream.on('data', a => console.log(`  !! ${a.severity} ${a.type}: ${a.value}`));
stream.on('error', err => { console.error(err.message); process.exit(1); });
stream.on('end', () => process.exit(0));

const random = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
let count = 0;

const timer = setInterval(() => {
  count++;
  const sick = crisis && count > 5; // 5 normal readings, then the crisis
  const vital = {
    patientId,
    heartRate: sick ? random(175, 190) : random(65, 90),
    spo2: random(95, 99),
    fall: false,
    timestamp: new Date().toISOString(),
  };
  console.log(`${patientId}  heart ${vital.heartRate} bpm  SpO2 ${vital.spo2}%`);
  stream.write(vital);

  if (count === 10) {
    clearInterval(timer);
    stream.end();
  }
}, 1000);
