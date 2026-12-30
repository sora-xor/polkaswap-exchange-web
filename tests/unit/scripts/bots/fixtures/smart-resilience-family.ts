/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resilienceValidation } from '../../../../../scripts/bots/smart-resilience-validation';
const path = 'docs/reports/smart-resilience/';
const family = resilienceValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.columns, 840);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
