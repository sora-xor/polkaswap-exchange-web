/** Rebuild chronological selection and all simultaneous comparisons from the saved grants. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bidValidation } from '../../../../../scripts/bots/smart-bid-validation';
const root = 'docs/reports/smart-bid/';
const family = bidValidation(readFileSync(root + 'grants.csv', 'utf8'));
assert.deepEqual(family, JSON.parse(readFileSync(root + 'validation.json', 'utf8')));
