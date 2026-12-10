// GraphQL service: one flexible view that gathers data from the other services
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { buildSchema } = require('graphql');
const { createHandler } = require('graphql-http/lib/use/http');
const soap = require('soap');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const PORT = process.env.PORT || 3003;
const REST_URL = process.env.REST_URL || 'http://localhost:3001';
const SOAP_URL = process.env.SOAP_URL || 'http://localhost:3002/cnam';
const GRPC_URL = process.env.GRPC_URL || 'localhost:50051';

// ---------- Own data: clinical profile and interventions ----------
const db = new DatabaseSync(path.join(process.env.DATA_DIR || __dirname, 'dashboard.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS clinical (
    id TEXT PRIMARY KEY, department TEXT, pathology TEXT, riskLevel TEXT
  );
  CREATE TABLE IF NOT EXISTS interventions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patientId TEXT, type TEXT, value TEXT, severity TEXT, covered INTEGER,
    insuranceMessage TEXT, action TEXT, careSheetNumber INTEGER, createdAt TEXT
  );
  INSERT OR IGNORE INTO clinical VALUES
    ('P001', 'Cardiology', 'Hypertension', 'HIGH'),
    ('P002', 'Pneumology', 'Asthma', 'MEDIUM'),
    ('P003', 'Cardiology', 'Arrhythmia', 'LOW');
`);

// ---------- Calls to the other services ----------
const definition = protoLoader.loadSync(path.join(__dirname, '../grpc-telemetry/telemetry.proto'), { defaults: true });
const proto = grpc.loadPackageDefinition(definition).telemetry;
const telemetry = new proto.Telemetry(GRPC_URL, grpc.credentials.createInsecure());

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`REST service answered ${res.status}`);
  return res.json();
}

function latestVitals(patientId) {
  return new Promise((resolve, reject) => {
    const options = { deadline: Date.now() + 2000 };
    telemetry.GetLatestVital({ patientId }, options, (err, vital) => {
      if (!err) return resolve(vital);
      if (err.code === grpc.status.NOT_FOUND) return resolve(null);
      reject(new Error('Telemetry service unavailable'));
    });
  });
}

async function careHistory(identifiantUnique) {
  const client = await soap.createClientAsync(`${SOAP_URL}?wsdl`);
  client.setEndpoint(SOAP_URL);
  const [result] = await client.consulterHistoriqueAsync({ identifiantUnique });
  return [].concat(result?.feuille || []); // always a list
}

// ---------- Resolvers ----------
const toIntervention = row => ({ ...row, covered: Boolean(row.covered) });

function listInterventions(patientId, limit = 50) {
  const rows = patientId
    ? db.prepare('SELECT * FROM interventions WHERE patientId = ? ORDER BY id DESC LIMIT ?').all(patientId, limit)
    : db.prepare('SELECT * FROM interventions ORDER BY id DESC LIMIT ?').all(limit);
  return rows.map(toIntervention);
}

// A function field only runs if the query asks for it
function toPatient(row) {
  let profile; // fetched at most once per patient
  const getProfile = () => (profile ??= getJson(`${REST_URL}/patients/${encodeURIComponent(row.id)}`));
  return {
    ...row,
    name: async () => (await getProfile()).name,
    phone: async () => (await getProfile()).phone,
    address: async () => (await getProfile()).address,
    latestVitals: () => latestVitals(row.id),
    treatment: () => getJson(`${REST_URL}/patients/${encodeURIComponent(row.id)}/prescriptions`),
    careHistory: () => careHistory(row.id),
    alerts: ({ limit }) => listInterventions(row.id, Math.max(0, limit ?? 5)),
  };
}

const root = {
  patients({ department, pathology, riskLevel }) {
    return db.prepare('SELECT * FROM clinical ORDER BY id').all()
      .filter(p => (!department || p.department === department)
        && (!pathology || p.pathology === pathology)
        && (!riskLevel || p.riskLevel === riskLevel))
      .map(toPatient);
  },
  patient({ id }) {
    const row = db.prepare('SELECT * FROM clinical WHERE id = ?').get(id);
    return row ? toPatient(row) : null;
  },
  interventions: ({ patientId }) => listInterventions(patientId),
  publishIntervention({ input }) {
    const createdAt = new Date().toISOString();
    const result = db.prepare(`
      INSERT INTO interventions
      (patientId, type, value, severity, covered, insuranceMessage, action, careSheetNumber, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(input.patientId, input.type, input.value, input.severity, input.covered ? 1 : 0,
      input.insuranceMessage, input.action, input.careSheetNumber ?? null, createdAt);
    return toIntervention(db.prepare('SELECT * FROM interventions WHERE id = ?').get(result.lastInsertRowid));
  },
};

const schema = buildSchema(fs.readFileSync(path.join(__dirname, 'schema.graphql'), 'utf8'));
const handler = createHandler({ schema, rootValue: root });

http.createServer((req, res) => {
  if (req.url.startsWith('/graphql')) return handler(req, res);
  res.writeHead(404).end('Not found');
}).listen(PORT, () => console.log(`GraphQL service running on http://localhost:${PORT}/graphql`));
