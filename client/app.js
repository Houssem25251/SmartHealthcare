// Web client: every request goes through the API Gateway
const $ = id => document.getElementById(id);
const patientId = () => $('patient').value;

function say(message, isError = false) {
  $('status').textContent = message;
  $('status').className = isError ? 'error' : '';
}

// Creates an element. Text is never interpreted as HTML (prevents XSS).
function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  Object.assign(node, attrs);
  return node;
}

function table(headers, rows) {
  if (!rows.length) return el('p', 'Nothing to show.');
  const t = el('table');
  const head = t.insertRow();
  headers.forEach(h => head.append(el('th', h)));
  rows.forEach(cells => {
    const tr = t.insertRow();
    cells.forEach(c => tr.insertCell().append(c instanceof Node ? c : String(c ?? '')));
  });
  return t;
}

const button = (label, action) => el('button', label, { onclick: () => run(action) });

// Runs an action and shows any error on the page
async function run(action) {
  say('');
  try { await action(); } catch (err) { say(err.message, true); }
}

// ---------- REST ----------
async function rest(path, method = 'GET', body) {
  const res = await fetch('/api/rest' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function loadPortal() {
  const id = patientId();
  const [slots, appointments, profile, prescriptions] = await Promise.all([
    rest('/slots'), rest('/appointments'), rest(`/patients/${id}`), rest(`/patients/${id}/prescriptions`),
  ]);

  $('slots').replaceChildren(table(['Doctor', 'Specialty', 'Date', ''], slots.map(s => [
    s.doctor, s.specialty, s.date.replace('T', ' '),
    button('Book', async () => {
      await rest('/appointments', 'POST', { patientId: patientId(), slotId: s.id });
      await loadPortal();
      say('Appointment booked');
    }),
  ])));

  $('appointments').replaceChildren(table(['Doctor', 'Date', 'Move to', ''], appointments
    .filter(a => a.patientId === id)
    .map(a => {
      const select = el('select');
      select.append(el('option', 'Choose a slot', { value: '' }));
      slots.forEach(s => select.append(el('option', `${s.date.replace('T', ' ')} ${s.doctor}`, { value: s.id })));
      select.onchange = () => run(async () => {
        await rest(`/appointments/${a.id}`, 'PUT', { slotId: Number(select.value) });
        await loadPortal();
        say('Appointment moved');
      });
      return [a.doctor, a.date.replace('T', ' '), select, button('Cancel', async () => {
        await rest(`/appointments/${a.id}`, 'DELETE');
        await loadPortal();
        say('Appointment cancelled');
      })];
    })));

  $('profile').phone.value = profile.phone;
  $('profile').address.value = profile.address;
  $('prescriptions').replaceChildren(table(['Medicine', 'Dosage', 'Date'],
    prescriptions.map(p => [p.medicine, p.dosage, p.date])));
}

$('profile').onsubmit = event => {
  event.preventDefault();
  const form = event.target;
  run(async () => {
    await rest(`/patients/${patientId()}`, 'PUT', { phone: form.phone.value, address: form.address.value });
    say('Profile saved');
  });
};

// ---------- SOAP ----------
const NS = 'http://hospital.tn/cnam';
const escapeXml = s => s.replace(/[<>&'"]/g, c => `&#${c.charCodeAt(0)};`);

// Builds the XML envelope, sends it, and returns the response element
async function soapCall(operation, args) {
  const fields = Object.entries(args).map(([k, v]) => `<c:${k}>${escapeXml(v)}</c:${k}>`).join('');
  const envelope = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:c="${NS}">`
    + `<s:Body><c:${operation}>${fields}</c:${operation}></s:Body></s:Envelope>`;
  const res = await fetch('/soap/cnam', {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${operation}"` },
    body: envelope,
  });
  const xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
  const response = xml.getElementsByTagNameNS(NS, `${operation}Response`)[0];
  if (!res.ok || !response) throw new Error('SOAP request failed');
  return response;
}

const fieldsOf = node => [...node.children].map(c => [c.localName, c.textContent]);
const showSoap = node => $('soapResult').replaceChildren(table(['Field', 'Value'], fieldsOf(node)));

[['CS', 'CS consultation'], ['K20', 'K20 cardiology'], ['B30', 'B30 blood analysis']].forEach(([value, label]) => {
  document.querySelectorAll('.act').forEach(s => s.append(el('option', label, { value })));
});
$('act2').value = 'B30';

$('verify').onclick = () => run(async () =>
  showSoap(await soapCall('verifierDroitsCNAM', { identifiantUnique: patientId(), codeActe: $('act1').value })));
$('issue').onclick = () => run(async () =>
  showSoap(await soapCall('emettreFeuilleDeSoins', { identifiantUnique: patientId(), codeActe: $('act1').value })));
$('compare').onclick = () => run(async () =>
  showSoap(await soapCall('comparerGaranties', {
    identifiantUnique: patientId(), codeActe1: $('act1').value, codeActe2: $('act2').value,
  })));
$('history').onclick = () => run(async () => {
  const response = await soapCall('consulterHistorique', { identifiantUnique: patientId() });
  $('soapResult').replaceChildren(table(['Sheet', 'Act', 'Reimbursed', 'Date'],
    [...response.children].map(sheet => fieldsOf(sheet).map(([, value]) => value))));
});

// ---------- GraphQL ----------
async function loadDashboard() {
  // We ask for exactly the fields this screen shows, in one request
  const query = `query ($department: String, $riskLevel: RiskLevel) {
    patients(department: $department, riskLevel: $riskLevel) {
      id name department pathology riskLevel
      latestVitals { heartRate spo2 }
      treatment { medicine dosage }
      alerts(limit: 3) { type value severity action insuranceMessage createdAt }
    }
  }`;
  const variables = { department: $('department').value || null, riskLevel: $('risk').value || null };
  const res = await fetch('/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const { data, errors } = await res.json();
  if (errors) say(errors[0].message, true); // other data can still be shown
  const patients = data?.patients || [];

  $('dashboard').replaceChildren(...patients.map(p => {
    const card = el('div', null, { className: 'card' });
    const v = p.latestVitals;
    card.append(
      el('h3', `${p.name || p.id} (${p.riskLevel} risk)`),
      el('p', `${p.department}, ${p.pathology}`),
      el('p', v ? `Last reading: ${v.heartRate} bpm, SpO2 ${v.spo2}%` : 'No sensor reading yet'),
      el('p', 'Treatment: ' + ((p.treatment || []).map(t => `${t.medicine} ${t.dosage}`).join('; ') || 'none')),
      table(['Alert', 'Severity', 'Action', 'Insurance', 'Time'], p.alerts.map(a => [
        `${a.type} ${a.value}`, a.severity, a.action, a.insuranceMessage,
        new Date(a.createdAt).toLocaleString(),
      ])),
    );
    return card;
  }));
}
['refresh', 'department', 'risk'].forEach(id => {
  $(id).addEventListener(id === 'refresh' ? 'click' : 'change', () => run(loadDashboard));
});

// ---------- gRPC (through the gateway) ----------
$('sensor').onsubmit = event => {
  event.preventDefault();
  const form = event.target;
  run(async () => {
    const res = await fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patientId: patientId(),
        heartRate: Number(form.heartRate.value),
        spo2: Number(form.spo2.value),
        fall: form.fall.checked,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    $('alerts').replaceChildren(table(['Alert', 'Value', 'Severity'],
      data.alerts.map(a => [a.type, a.value, a.severity])));
    say(data.alerts.length
      ? 'Alert raised. Open the Doctor tab to see the intervention.'
      : 'Reading is normal, no alert.');
  });
};

// ---------- Tabs ----------
const loaders = { portal: loadPortal, doctor: loadDashboard };
let current = 'portal';

function openTab(name) {
  current = name;
  document.querySelectorAll('section').forEach(s => { s.hidden = s.id !== name; });
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  run(loaders[name] || (async () => {}));
}
document.querySelectorAll('nav button').forEach(b => { b.onclick = () => openTab(b.dataset.tab); });
$('patient').onchange = () => {
  $('soapResult').replaceChildren();
  $('alerts').replaceChildren();
  openTab(current);
};
openTab('portal');
