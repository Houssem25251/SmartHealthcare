# Smart Healthcare: connected hospital platform

Service Oriented Computing project, 2026-2027.

## Services

| Folder | Protocol | Port | Role | Contract |
|---|---|---|---|---|
| services/rest-appointments | REST | 3001 | Appointments, profile, prescriptions, ambulances | docs/openapi.yaml |
| services/soap-records | SOAP | 3002 | CNAM rights, care sheets, history, comparison | docs/cnam.wsdl |
| services/graphql-dashboard | GraphQL | 3003 | Doctor dashboard | docs/schema.graphql |
| orchestrator | HTTP | 3004 | Emergency workflow | |
| services/grpc-telemetry | gRPC | 50051 | Vital signs streaming and alerts | docs/telemetry.proto |
| gateway | HTTP | 8080 | Single entry point and web client | |

## Run with Docker

    docker compose up --build

Open http://localhost:8080. Stop with Ctrl+C, then `docker compose down`
(add `-v` to also erase the data).

## Run without Docker (Node 24)

    npm run setup
    npm start

Do not run both at the same time: they use the same ports.

## Demo

1. In another terminal: `npm run sensor` (needs `npm run setup`).
   Five normal readings, then a cardiac crisis.
2. Open the **Doctor** tab and press **Refresh**.

Automatic test (project running): `npm test`.

## Emergency workflow

1. gRPC detects a critical value.
2. SOAP checks the CNAM rights (care continues even if this fails).
3. REST sends an ambulance (CRITICAL) or books a slot (HIGH).
4. A care sheet is issued if covered, and GraphQL publishes the intervention.

## Limitations

- No authentication or encryption. A real hospital system requires both.
- Tariffs and medical thresholds are invented demo values.
- Sensor readings are kept in memory only.
