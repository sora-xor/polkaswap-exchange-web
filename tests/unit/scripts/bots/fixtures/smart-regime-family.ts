/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { regimeValidation } from '../../../../../scripts/bots/smart-regime-validation';
const path = 'docs/reports/smart-regime/';
const family = regimeValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 30);
assert.equal(family.columns, 1200);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
