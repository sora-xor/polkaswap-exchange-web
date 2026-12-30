/** Verify that the complete development family recomputes in the same private TypeScript runtime. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tempoValidation } from '../../../../../scripts/bots/smart-tempo-validation';
const path = 'docs/reports/smart-tempo/';
const family = tempoValidation(readFileSync(path + 'grants.csv', 'utf8'));
assert.equal(family.columns, 920);
assert.equal(family.chronology.folds.length, 11);
assert.deepEqual(family, JSON.parse(readFileSync(path + 'validation.json', 'utf8')));
