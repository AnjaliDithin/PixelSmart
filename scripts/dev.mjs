import { spawn } from 'node:child_process';

const procs = [
  spawn('npm', ['run', 'dev:api'], { stdio: 'inherit', shell: true }),
  spawn('npm', ['run', 'dev:dashboard'], { stdio: 'inherit', shell: true }),
];

function shutdown() {
  for (const p of procs) {
    p.kill();
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
