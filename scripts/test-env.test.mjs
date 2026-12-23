import assert from 'node:assert/strict';
import { test } from 'node:test';

test('web unit tests use isolated demo Firebase configuration, never production credentials', () => {
  assert.equal(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'demo-command-center');
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-command-center');
  assert.equal(process.env.NEXT_PUBLIC_USE_EMULATORS, '1');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9199');
  assert.equal(process.env.FIREBASE_SERVICE_ACCOUNT_KEY, undefined);
  assert.equal(process.env.GOOGLE_APPLICATION_CREDENTIALS, undefined);
});
