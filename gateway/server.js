// API Gateway: the single entry point used by the web client
const path = require('node:path');
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const PORT = process.env.PORT || 8080;
const REST_URL = process.env.REST_URL || 'http://localhost:3001';
const SOAP_BASE = process.env.SOAP_BASE || 'http://localhost:3002';
const GRAPHQL_BASE = process.env.GRAPHQL_BASE || 'http://localhost:3003';
const GRPC_URL = process.env.GRPC_URL || 'localhost:50051';

const definition = protoLoader.loadSync(path.join(__dirname, '../services/grpc-telemetry/telemetry.proto'), { defaults: true });
const proto = grpc.loadPackageDefinition(definition).telemetry;
const telemetry = new proto.Telemetry(GRPC_URL, grpc.credentials.createInsecure());

const app = express();

// Log every request that goes through the gateway
app.use((req, res, next) => {
  res.on('finish', () => console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode}`));
  next();
});

app.use(express.static(path.join(__dirname, '../client')));

app.use('/api/rest', createProxyMiddleware({ target: REST_URL }));
app.use('/soap', createProxyMiddleware({ target: SOAP_BASE }));
app.use(createProxyMiddleware({ target: GRAPHQL_BASE, pathFilter: '/graphql' }));

// A browser cannot speak gRPC, so the gateway translates JSON into a gRPC stream
app.post('/api/telemetry', express.json(), (req, res) => {
  const { patientId, heartRate = 0, spo2 = 0, fall = false } = req.body || {};
  if (typeof patientId !== 'string' || !patientId
      || !Number.isInteger(heartRate) || !Number.isInteger(spo2) || typeof fall !== 'boolean') {
    return res.status(400).json({ error: 'patientId, heartRate, spo2 (integers) and fall (boolean) expected' });
  }

  const alerts = [];
  let failed = false;
  const stream = telemetry.StreamVitals({ deadline: Date.now() + 5000 });
  stream.on('data', alert => alerts.push(alert));
  stream.on('error', () => {
    failed = true;
    res.status(502).json({ error: 'Telemetry service unavailable' });
  });
  stream.on('end', () => { if (!failed) res.json({ alerts }); });
  stream.write({ patientId, heartRate, spo2, fall });
  stream.end();
});

app.listen(PORT, () => console.log(`API Gateway running on http://localhost:${PORT}`));
