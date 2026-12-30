// @vitest-environment node
/** Verify the treatment mapping against all archived accounts. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { attributeResubmit, resubmitAttribution } from '../../../../scripts/bots/smart-resubmit-attribution';
import { resubmitVerdict } from '../../../../scripts/bots/smart-resubmit-verdict';

const dir = 'docs/reports/smart-resubmit';
it('rejects a mislabeled candidate before reusing the existing fee reconciliation', () => {
  const row = { csv: 'header\ncontrol\n0,0,0,0,resubmit\n', traces: [] };
  const data = { screen: row, next: row, recheck: row, resubmit: row, resubmitWait: row, resubmitScreen: row };
  expect(() => attributeResubmit(data)).toThrow('Unexpected grant arm');
});
it('reconstructs each report from the scoped controls and applies the original promotion tests', () => {
  const read = (file: string) => JSON.parse(readFileSync(dir + '/' + file + '.json', 'utf8'));
  const rows = resubmitAttribution(dir);
  expect(rows).toEqual(read('attribution'));
  expect(resubmitVerdict(dir)).toEqual(read('verdict'));
  for (const row of rows) {
    for (const s of Object.values(row.summary)) {
      expect(s.failures).toBe(s.failedBuys + s.failedSales);
      expect(s.idle + s.filledStarts + s.feeOnly).toBeLessThanOrEqual(row.accepted);
    }
  }
});
