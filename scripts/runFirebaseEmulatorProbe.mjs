import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const projectId = 'demo-sovereign-functions';
const databaseUrl = `https://${projectId}-default-rtdb.firebaseio.com`;
const npmExecPath = process.env.npm_execpath;
if (!npmExecPath) {
  console.error('Run this script through `npm run firebase-emulator-probe`.');
  process.exitCode = 1;
} else {
  const npxCliPath = resolve(dirname(npmExecPath), 'npx-cli.js');
  if (!existsSync(npxCliPath)) {
    console.error(`Could not find npm's npx CLI beside ${npmExecPath}.`);
    process.exitCode = 1;
  } else {
    const args = [
      npxCliPath,
      'firebase-tools',
      'emulators:exec',
      '--only',
      'auth,database,functions',
      '--project',
      projectId,
      'npm run functionsemulatorprobe',
    ];

    // Firebase CLI loads database.rules.json against <project>-default-rtdb. For demo
    // projects, its Functions Emulator otherwise defaults to a different namespace
    // (<project>). Override only this local command so Functions, probes, and rules
    // all target the same isolated emulator database.
    const result = spawnSync(process.execPath, args, {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });

    if (result.error) {
      console.error('Failed to start Firebase Emulator Suite:', result.error.message);
      process.exitCode = 1;
    } else if (result.signal) {
      console.error(`Firebase Emulator Suite was terminated by ${result.signal}.`);
      process.exitCode = 1;
    } else {
      process.exitCode = result.status ?? 1;
    }
  }
}
