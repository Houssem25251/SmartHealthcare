// Helper to run the project without Docker
const { spawn, execSync } = require('node:child_process');

const services = [
  'services/rest-appointments', 'services/soap-records', 'services/grpc-telemetry',
  'services/graphql-dashboard', 'orchestrator', 'gateway',
];

if (process.argv[2] === 'setup') {
  for (const dir of services) {
    console.log(`Installing ${dir}`);
    execSync('npm install', { cwd: dir, stdio: 'inherit' });
  }
} else {
  for (const dir of services) {
    spawn(process.execPath, ['server.js'], { cwd: dir, stdio: 'inherit' });
  }
}
