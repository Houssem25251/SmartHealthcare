// End-to-end test: the project must be running (npm start or docker compose up)
const assert = require('node:assert/strict');
const BASE = process.env.BASE_URL || 'http://localhost:8080';

const json = (path, method = 'GET', body) => fetch(BASE + path, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body),
});
const gql = async query => (await (await json('/graphql', 'POST', { query })).json());
const wait = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const step = name => console.log(`OK  ${name}`);

  assert.equal((await json('/')).status, 200);
  step('web client is served');

  const slots = await (await json('/api/rest/slots')).json();
  assert.ok(slots.length, 'no free slot left, delete hospital.db and restart');
  const booked = await json('/api/rest/appointments', 'POST', { patientId: 'P001', slotId: slots[0].id });
  assert.equal(booked.status, 201);
  const { id } = await booked.json();
  assert.equal((await json('/api/rest/appointments', 'POST', { patientId: 'P002', slotId: slots[0].id })).status, 409);
  assert.equal((await json(`/api/rest/appointments/${id}`, 'DELETE')).status, 204);
  step('REST booking, conflict and cancellation');

  const envelope = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:c="http://hospital.tn/cnam">'
    + '<s:Body><c:verifierDroitsCNAM><c:identifiantUnique>P001</c:identifiantUnique><c:codeActe>CS</c:codeActe>'
    + '</c:verifierDroitsCNAM></s:Body></s:Envelope>';
  const soapRes = await fetch(`${BASE}/soap/cnam`, { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: envelope });
  assert.match(await soapRes.text(), /<montantRembourse>40</);
  step('SOAP coverage check');

  const count = async () => (await gql('{ interventions { id } }')).data.interventions.length;
  const before = await count();
  const sent = await (await json('/api/telemetry', 'POST', { patientId: 'P001', heartRate: 180, spo2: 97 })).json();
  assert.equal(sent.alerts[0].severity, 'CRITICAL', 'expected a critical alert');
  step('gRPC alert raised');

  for (let i = 0; i < 20 && (await count()) === before; i++) await wait(500);
  const result = await gql('{ patient(id: "P001") { name latestVitals { heartRate } careHistory { numero } '
    + 'treatment { medicine } alerts(limit: 1) { action covered careSheetNumber } } }');
  assert.equal(result.errors, undefined);
  const p = result.data.patient;
  assert.equal(p.latestVitals.heartRate, 180);
  assert.match(p.alerts[0].action, /Ambulance/, 'no new intervention (wait 15 s between runs)');
  assert.ok(p.alerts[0].covered && p.careHistory.length && p.treatment.length);
  step('orchestration visible on the GraphQL dashboard');

  console.log('\nAll tests passed.');
}

main().catch(err => { console.error(`FAILED: ${err.message}`); process.exit(1); });
