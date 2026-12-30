/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { confirmValidation } from '../../../../../scripts/bots/smart-confirm-validation';
const path = 'docs/reports/smart-confirm/';
const family = confirmValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 26);
assert.equal(family.columns, 1040);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
