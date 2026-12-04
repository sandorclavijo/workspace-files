import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitePath = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const electronPath = require('electron');
const url = 'http://127.0.0.1:5173';
const viteProcess = spawn(process.execPath, [vitePath, '--host', '127.0.0.1'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});

let electronProcess;
let shuttingDown = false;

async function waitForVite() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Vite is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Vite did not start on port 5173.');
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  electronProcess?.kill();
  viteProcess.kill();
  process.exitCode = code;
}

try {
  await waitForVite();
  electronProcess = spawn(electronPath, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url },
  });
  electronProcess.on('error', (error) => {
    console.error(error);
    shutdown(1);
  });
  electronProcess.on('exit', (code) => shutdown(code ?? 0));
  process.on('SIGINT', () => shutdown());
  process.on('SIGTERM', () => shutdown());
} catch (error) {
  console.error(error);
  shutdown(1);
}
