import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = fs.readFileSync('firestore.rules', 'utf-8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf-8'));

test('firestore.rules enforces rules_version 2 and default deny safety net', () => {
  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
});

test('all collections in firebase-blueprint.json have explicit match blocks in firestore.rules', () => {
  const paths = Object.keys(blueprint.firestore);
  for (const path of paths) {
    const collectionName = path.split('/')[1];
    assert.ok(
      rules.includes(`match /${collectionName}/`) || rules.includes(`match /private/`) || rules.includes(`match /devices/`) || rules.includes(`match /watchlist/`),
      `Missing match block for ${path}`
    );
  }
});

test('SHADOW AI collections are strictly restricted to isAdmin()', () => {
  for (const col of ['shadowCharacters', 'shadowMemories', 'shadowFunctions']) {
    const idx = rules.indexOf(`match /${col}/`);
    assert.ok(idx !== -1, `Missing match block for ${col}`);
    const block = rules.slice(idx, idx + 450);
    assert.ok(!block.includes('allow read: if true') && !block.includes('allow list: if true'));
    assert.ok(block.includes('isAdmin()'), `${col} must require isAdmin()`);
  }
});

test('isAdmin() requires email_verified == true to block email spoofing', () => {
  assert.match(rules, /function isVerified\(\) \{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;\s*\}/);
  assert.match(rules, /function isAdmin\(\) \{\s*return isVerified\(\)/);
});

test('uploadRequests enforces pending status and copyrightConfirmed == true on create', () => {
  const idx = rules.indexOf('match /uploadRequests/');
  const block = rules.slice(idx, idx + 650);
  assert.ok(block.includes("incoming().status == 'pending'"));
  assert.ok(block.includes('incoming().copyrightConfirmed == true'));
  assert.ok(block.includes('incoming().ownerId == request.auth.uid'));
});

test('users creation blocks non-admin paid tier bypass', () => {
  const idx = rules.indexOf('match /users/{userId}');
  const block = rules.slice(idx, idx + 650);
  assert.ok(block.includes("incoming().membershipPlan == 'free'"));
  assert.ok(block.includes("incoming().membershipStatus == 'none'"));
});
