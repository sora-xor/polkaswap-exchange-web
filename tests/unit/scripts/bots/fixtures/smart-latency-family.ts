/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latencyValidation } from '../../../../../scripts/bots/smart-latency-validation';
const path = 'docs/reports/smart-latency/';
const family = latencyValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.trials.length, 24);
assert.equal(family.columns, 960);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
