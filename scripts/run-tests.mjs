// All web unit tests run in a fresh process using only synthetic Firebase settings.
// Do not inherit .env files, developer credentials, or production project IDs.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testFile = /\.test\.(?:[cm]?js|tsx?)$/;
function discoverTests(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return discoverTests(path);
    return entry.isFile() && testFile.test(entry.name) ? [path] : [];
  });
}

const files = ['src', 'scripts'].flatMap(discoverTests).sort();
if (!files.length) {
  console.error('No unit tests found.');
  process.exit(1);
}

const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    /^(?:PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|LANG|LC_.*)$/i.test(key))
);
const isolatedHome = mkdtempSync(join(tmpdir(), 'cc-test-home-'));
Object.assign(env, {
  HOME: isolatedHome,
  USERPROFILE: isolatedHome,
  NODE_ENV: 'test',
  TZ: 'America/Detroit',
  NEXT_PUBLIC_FIREBASE_API_KEY: 'demo-key',
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'demo-command-center.firebaseapp.com',
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-command-center',
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'demo-command-center.appspot.com',
  NEXT_PUBLIC_FIREBASE_APP_ID: '1:123:web:demo',
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '123',
  NEXT_PUBLIC_USE_EMULATORS: '1',
  // Never target live Firebase if a unit test accidentally uses an Admin SDK.
  GCLOUD_PROJECT: 'demo-command-center',
  GOOGLE_CLOUD_PROJECT: 'demo-command-center',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
  NEXT_TELEMETRY_DISABLED: '1',
});

console.log(`Running ${files.length} unit test files (demo Firebase configuration).`);
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], {
  env,
  stdio: 'inherit',
});
rmSync(isolatedHome, { recursive: true, force: true });
if (result.error) console.error(result.error);
process.exit(result.status ?? 1);
