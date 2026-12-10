const express = require('express');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const app = express();
const PORT = 3001;
app.use(express.json());

// ---------- Database ----------
const db = new DatabaseSync(path.join(__dirname, 'hospital.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY,
    doctor TEXT, specialty TEXT, date TEXT,
    available INTEGER
  );
  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patientId TEXT, slotId INTEGER
  );
  INSERT OR IGNORE INTO slots VALUES
    (1, 'Dr. Ben Salah', 'Cardiology', '2026-12-15T09:00', 1),
    (2, 'Dr. Trabelsi', 'Pneumology', '2026-12-15T10:30', 1),
    (3, 'Dr. Ben Salah', 'Cardiology', '2026-12-16T14:00', 0);
`);

const findSlot = id => db.prepare('SELECT * FROM slots WHERE id = ?').get(id);
const findAppointment = id => db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
const setAvailable = (slotId, value) =>
  db.prepare('UPDATE slots SET available = ? WHERE id = ?').run(value, slotId);

// ---------- Routes ----------
app.get('/slots', (req, res) => {
  res.json(db.prepare('SELECT * FROM slots WHERE available = 1').all());
});

app.get('/appointments', (req, res) => {
  res.json(db.prepare('SELECT * FROM appointments').all());
});

app.post('/appointments', (req, res) => {
  const { patientId, slotId } = req.body || {};
  if (typeof patientId !== 'string' || !patientId || !Number.isInteger(slotId)) {
    return res.status(400).json({ error: 'patientId (text) and slotId (number) are required' });
  }

  const slot = findSlot(slotId);
  if (!slot) return res.status(404).json({ error: 'Slot not found' });
  if (!slot.available) return res.status(409).json({ error: 'Slot already booked' });

  const result = db.prepare('INSERT INTO appointments (patientId, slotId) VALUES (?, ?)')
    .run(patientId, slotId);
  setAvailable(slotId, 0);
  res.status(201).json(findAppointment(result.lastInsertRowid));
});

app.put('/appointments/:id', (req, res) => {
  const appointment = findAppointment(Number(req.params.id));
  if (!appointment) return res.status(404).json({ error: 'Appointment not found' });

  const { slotId } = req.body || {};
  const newSlot = Number.isInteger(slotId) ? findSlot(slotId) : undefined;
  if (!newSlot || !newSlot.available) {
    return res.status(409).json({ error: 'New slot is not available' });
  }

  setAvailable(appointment.slotId, 1);
  setAvailable(slotId, 0);
  db.prepare('UPDATE appointments SET slotId = ? WHERE id = ?').run(slotId, appointment.id);
  res.json(findAppointment(appointment.id));
});

app.delete('/appointments/:id', (req, res) => {
  const appointment = findAppointment(Number(req.params.id));
  if (!appointment) return res.status(404).json({ error: 'Appointment not found' });

  db.prepare('DELETE FROM appointments WHERE id = ?').run(appointment.id);
  setAvailable(appointment.slotId, 1);
  res.status(204).end();
});

// ---------- Patients and prescriptions ----------
db.exec(`
  CREATE TABLE IF NOT EXISTS patients (
    id TEXT PRIMARY KEY,
    name TEXT, phone TEXT, address TEXT
  );
  CREATE TABLE IF NOT EXISTS prescriptions (
    id INTEGER PRIMARY KEY,
    patientId TEXT, medicine TEXT, dosage TEXT, date TEXT
  );
  INSERT OR IGNORE INTO patients VALUES
    ('P001', 'Ahmed Mansour', '20000000', 'Ben Arous');
  INSERT OR IGNORE INTO prescriptions VALUES
    (1, 'P001', 'Bisoprolol', '5 mg once a day', '2026-11-02'),
    (2, 'P001', 'Aspirin', '100 mg once a day', '2026-11-02');
`);

const findPatient = id => db.prepare('SELECT * FROM patients WHERE id = ?').get(id);

// Read a profile
app.get('/patients/:id', (req, res) => {
  const patient = findPatient(req.params.id);
  if (!patient) return res.status(404).json({ error: 'Patient not found' });
  res.json(patient);
});

// Update contact details
app.put('/patients/:id', (req, res) => {
  if (!findPatient(req.params.id)) {
    return res.status(404).json({ error: 'Patient not found' });
  }

  const { phone, address } = req.body || {};
  const isTextOrMissing = v => v === undefined || typeof v === 'string';
  if (!isTextOrMissing(phone) || !isTextOrMissing(address)) {
    return res.status(400).json({ error: 'phone and address must be text' });
  }

  // COALESCE keeps the old value when we receive nothing
  db.prepare('UPDATE patients SET phone = COALESCE(?, phone), address = COALESCE(?, address) WHERE id = ?')
    .run(phone ?? null, address ?? null, req.params.id);
  res.json(findPatient(req.params.id));
});

// Prescription history, newest first
app.get('/patients/:id/prescriptions', (req, res) => {
  res.json(db.prepare('SELECT * FROM prescriptions WHERE patientId = ? ORDER BY date DESC')
    .all(req.params.id));
});

app.listen(PORT, () => {
  console.log(`REST service running on http://localhost:${PORT}`);
});