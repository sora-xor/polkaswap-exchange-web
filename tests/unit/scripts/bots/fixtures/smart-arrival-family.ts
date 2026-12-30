/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arrivalValidation } from '../../../../../scripts/bots/smart-arrival-validation';
const path = 'docs/reports/smart-arrival/';
const family = arrivalValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.columns, 880);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
