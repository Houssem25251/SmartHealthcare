const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const soap = require('soap');
const { DatabaseSync } = require('node:sqlite');

const PORT = 3002;
const wsdl = fs.readFileSync(path.join(__dirname, 'service.wsdl'), 'utf8');

// Care sheets are official records, so we save them in a database
const db = new DatabaseSync(path.join(process.env.DATA_DIR || __dirname, 'cnam.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS feuilles (
    numero INTEGER PRIMARY KEY AUTOINCREMENT,
    patientId TEXT, codeActe TEXT, montantRembourse REAL, date TEXT
  )
`);

// Demo data (not real CNAM tariffs)
const patients = {
  P001: { name: 'Ahmed Mansour', insured: true },
  P002: { name: 'Sana Gharbi', insured: false },
  P003: { name: 'Mehdi Jlassi', insured: true },
};
const acts = {
  CS: { label: 'Specialist consultation', price: 50, rate: 80 },
  K20: { label: 'Cardiology procedure', price: 120, rate: 80 },
  B30: { label: 'Blood analysis', price: 30, rate: 50 },
};

function verifierDroitsCNAM({ identifiantUnique, codeActe }) {
  const patient = patients[identifiantUnique];
  const act = acts[codeActe];
  const covered = Boolean(patient && patient.insured && act);

  let message = 'Coverage confirmed';
  if (!patient) message = 'Unknown patient';
  else if (!patient.insured) message = 'Insurance rights are closed';
  else if (!act) message = 'Unknown medical act code';

  const price = act ? act.price : 0;
  const rate = covered ? act.rate : 0;

  return {
    droitsOuverts: covered,
    tauxRemboursement: rate,
    montantActe: price,
    montantRembourse: (price * rate) / 100,
    message,
  };
}

function emettreFeuilleDeSoins({ identifiantUnique, codeActe }) {
  // Reuse the first operation to check the rights
  const droits = verifierDroitsCNAM({ identifiantUnique, codeActe });
  const dateEmission = new Date().toISOString();

  if (!droits.droitsOuverts) {
    // 0 means that no care sheet was issued
    return { numeroFeuille: 0, dateEmission, montantRembourse: 0, message: droits.message };
  }

  const result = db
    .prepare('INSERT INTO feuilles (patientId, codeActe, montantRembourse, date) VALUES (?, ?, ?, ?)')
    .run(identifiantUnique, codeActe, droits.montantRembourse, dateEmission);

  return {
    numeroFeuille: Number(result.lastInsertRowid),
    dateEmission,
    montantRembourse: droits.montantRembourse,
    message: 'Care sheet issued',
  };
}

function consulterHistorique({ identifiantUnique }) {
  const feuille = db
    .prepare('SELECT numero, codeActe, montantRembourse, date FROM feuilles WHERE patientId = ? ORDER BY numero')
    .all(identifiantUnique);

  // Each item of the list becomes one <feuille> block in the XML
  return { feuille };
}

// Compares what the patient pays himself for two medical acts
function comparerGaranties({ identifiantUnique, codeActe1, codeActe2 }) {
  const a = verifierDroitsCNAM({ identifiantUnique, codeActe: codeActe1 });
  const b = verifierDroitsCNAM({ identifiantUnique, codeActe: codeActe2 });
  const resteACharge1 = a.montantActe - a.montantRembourse;
  const resteACharge2 = b.montantActe - b.montantRembourse;

  let message = 'Both acts cost the patient the same';
  if (!acts[codeActe1] || !acts[codeActe2]) message = 'Unknown medical act code';
  else if (resteACharge1 < resteACharge2) message = `${codeActe1} costs the patient less`;
  else if (resteACharge2 < resteACharge1) message = `${codeActe2} costs the patient less`;

  return { resteACharge1, resteACharge2, message };
}

const service = {
  CnamService: {
    CnamPort: { verifierDroitsCNAM, emettreFeuilleDeSoins, consulterHistorique, comparerGaranties },
  },
};

const server = http.createServer((req, res) => {
  res.statusCode = 404;
  res.end('Not found');
});

server.listen(PORT, () => {
  soap.listen(server, '/cnam', service, wsdl);
  console.log(`SOAP service running on http://localhost:${PORT}/cnam?wsdl`);
});
