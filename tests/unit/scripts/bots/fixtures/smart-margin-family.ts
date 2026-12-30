/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { marginValidation } from '../../../../../scripts/bots/smart-margin-validation';
const path = 'docs/reports/smart-margin/';
const family = marginValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 25);
assert.equal(family.columns, 1000);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
