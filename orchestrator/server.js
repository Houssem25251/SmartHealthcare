// Orchestrator: runs the business process "emergency at home"
const express = require('express');
const soap = require('soap');

const PORT = process.env.PORT || 3004;
const REST_URL = process.env.REST_URL || 'http://localhost:3001';
const SOAP_URL = process.env.SOAP_URL || 'http://localhost:3002/cnam';
const GRAPHQL_URL = process.env.GRAPHQL_URL || 'http://localhost:3003/graphql';
const EMERGENCY_ACT = 'K20';

async function call(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function cnam(operation, args) {
  const client = await soap.createClientAsync(`${SOAP_URL}?wsdl`);
  client.setEndpoint(SOAP_URL);
  const [result] = await client[`${operation}Async`](args, { timeout: 5000 });
  return result;
}

async function sendAmbulance(patientId) {
  const a = await call(`${REST_URL}/ambulances`, 'POST', { patientId });
  return `Ambulance #${a.id} sent to ${a.address}`;
}

async function bookUrgentSlot(patientId) {
  const [slot] = await call(`${REST_URL}/slots`);
  if (!slot) return sendAmbulance(patientId); // no free slot: do not wait
  await call(`${REST_URL}/appointments`, 'POST', { patientId, slotId: slot.id });
  return `Urgent appointment with ${slot.doctor} on ${slot.date}`;
}

async function handleAlert(alert) {
  const steps = [`1. Alert received: ${alert.severity} ${alert.type} (${alert.value})`];
  const insurance = { identifiantUnique: alert.patientId, codeActe: EMERGENCY_ACT };

  // Step 2: insurance. A failure here must never block emergency care.
  let covered = false;
  let insuranceMessage = 'Insurance service unavailable';
  try {
    const rights = await cnam('verifierDroitsCNAM', insurance);
    covered = String(rights.droitsOuverts) === 'true';
    insuranceMessage = rights.message;
  } catch (err) {
    console.error(`CNAM check failed: ${err.message}`);
  }
  steps.push(`2. SOAP insurance check: ${insuranceMessage}`);

  // Step 3: ambulance or urgent appointment
  const action = alert.severity === 'CRITICAL'
    ? await sendAmbulance(alert.patientId)
    : await bookUrgentSlot(alert.patientId);
  steps.push(`3. REST action: ${action}`);

  let careSheetNumber = null;
  if (covered) {
    try {
      const sheet = await cnam('emettreFeuilleDeSoins', insurance);
      careSheetNumber = Number(sheet.numeroFeuille);
      steps.push(`   SOAP care sheet #${careSheetNumber} issued`);
    } catch (err) {
      console.error(`Care sheet failed: ${err.message}`);
    }
  }

  // Step 4: publish on the doctor's dashboard
  const input = {
    patientId: alert.patientId, type: alert.type, value: alert.value,
    severity: alert.severity, covered, insuranceMessage, action, careSheetNumber,
  };
  const reply = await call(GRAPHQL_URL, 'POST', {
    query: 'mutation ($input: InterventionInput!) { publishIntervention(input: $input) { id } }',
    variables: { input },
  });
  if (reply.errors) throw new Error(reply.errors[0].message);
  steps.push(`4. GraphQL intervention sheet #${reply.data.publishIntervention.id} published`);

  return { steps, intervention: { id: reply.data.publishIntervention.id, ...input } };
}

const app = express();
app.use(express.json());

app.post('/alerts', async (req, res) => {
  const { patientId, type, value, severity } = req.body || {};
  if (![patientId, type, value, severity].every(v => typeof v === 'string' && v)) {
    return res.status(400).json({ error: 'patientId, type, value and severity are required' });
  }
  try {
    const result = await handleAlert({ patientId, type, value, severity });
    result.steps.forEach(step => console.log(step));
    res.status(201).json(result);
  } catch (err) {
    console.error(`Workflow failed: ${err.message}`);
    res.status(502).json({ error: err.message });
  }
});

app.listen(PORT, () => console.log(`Orchestrator running on http://localhost:${PORT}`));
