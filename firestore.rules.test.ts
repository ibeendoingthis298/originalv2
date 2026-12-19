import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesContent = fs.readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8')) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

test('Pillar 0: Default-deny catch-all exists at top of rules', () => {
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('All blueprint collections have matching rule blocks in firestore.rules', () => {
  const expectedMatchers = [
    'match /users/{userId}',
    'match /bookmarks/{bookmarkId}',
    'match /attempts/{attemptId}',
    'match /practiceTests/{testId}',
    'match /admins/{adminUid}',
    'match /syllabusConfig/{subjectCode}',
    'match /publicationRules/{resourceId}',
    'match /questionOverrides/{questionId}',
    'match /questionReports/{reportId}',
    'match /processingJobs/{jobId}',
    'match /usageEvents/{eventId}',
  ];
  for (const matcher of expectedMatchers) {
    assert.ok(rulesContent.includes(matcher), `Missing rule block: ${matcher}`);
  }
  assert.equal(Object.keys(blueprint.firestore).length, expectedMatchers.length);
});

test('Red Team: Email spoofing blocked by email_verified == true check', () => {
  assert.match(rulesContent, /function isVerifiedUser\(\)\s*\{[^}]*request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /function isBootstrappedAdmin\(\)\s*\{[^}]*isVerifiedUser\(\)/);
});

test('Red Team: PII isolation prevents blanket isSignedIn() reads on /users', () => {
  assert.doesNotMatch(rulesContent, /allow read:\s*if isSignedIn\(\);/);
  assert.doesNotMatch(rulesContent, /allow list:\s*if isSignedIn\(\);/);
});

test('Red Team: Terminal state locking enforced on completed practiceTests', () => {
  assert.match(rulesContent, /existing\(\)\.status != 'COMPLETED'/);
});

test('Red Team: Temporal integrity enforces request.time on createdAt and updatedAt', () => {
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
});

test('Red Team: Path ID poisoning guard enforced', () => {
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /id\.size\(\) <= 128/);
});
