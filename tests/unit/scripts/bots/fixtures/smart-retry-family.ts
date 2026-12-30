/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { retryValidation } from '../../../../../scripts/bots/smart-retry-validation';
const path = 'docs/reports/smart-retry/';
const family = retryValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 28);
assert.equal(family.columns, 1120);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
