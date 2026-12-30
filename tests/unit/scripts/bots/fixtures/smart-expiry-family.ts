/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expiryValidation } from '../../../../../scripts/bots/smart-expiry-validation';
const path = 'docs/reports/smart-expiry/';
const family = expiryValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 29);
assert.equal(family.columns, 1160);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
