/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { waitValidation } from '../../../../../scripts/bots/smart-wait-validation';
const path = 'docs/reports/smart-wait/';
const family = waitValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 27);
assert.equal(family.columns, 1080);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
