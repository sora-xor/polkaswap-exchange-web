// @vitest-environment node
/** Verify the historical launchers, current drivers and published inputs independently of the scheduler. */
import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MODES as balance } from '../../../../scripts/bots/smart-balance-validation';
import { MODES as feecover } from '../../../../scripts/bots/smart-feecover-validation';
import { MODES as lastchance } from '../../../../scripts/bots/smart-lastchance-validation';
import { MODES as remainder } from '../../../../scripts/bots/smart-remainder-validation';
import { MODES as replacement } from '../../../../scripts/bots/smart-replacement-validation';
import { MODES as resubmit } from '../../../../scripts/bots/smart-resubmit-validation';
import { MODES as retarget } from '../../../../scripts/bots/smart-retarget-validation';
import { MODES as revisit } from '../../../../scripts/bots/smart-revisit-validation';

it.each([
  {
    study: 'feecover',
    modes: feecover,
    variant: 'Value',
    evidence: 'f55d8ffe80bb34ee3b418956d08c4002726f7855cbc4d6065e084b9a78c37207',
    protocol: '7da158127339b21ad6b306d2083e94ec09117c981cf229e2e877e32616b5ce8e',
  },
  {
    study: 'lastchance',
    modes: lastchance,
    variant: 'Value',
    evidence: 'a9e92c0572f126c1bcd99f355f844522c22ac7a26b3fe14bfa0bb3687d36a677',
    protocol: '3ce7aac65e001ec5179bd2639156bc30b15bddcc8c949bd581b129415bbd2c59',
  },
  {
    study: 'balance',
    modes: balance,
    variant: 'Fees',
    evidence: 'eed909e80a453cac4dc9bf17f33a7d698f4d4996fcbd1e644f95962d41e25eff',
    protocol: '00f78816904fd98627512b78f80422667d4861104edf61bf87dce723a57cb2a3',
  },
  {
    study: 'remainder',
    modes: remainder,
    variant: 'Size',
    evidence: '8cea44c407d6f4525552f50239c714d74c345103135712680543f13178512b14',
    protocol: 'a4dd6a1d88e594d3514b727d3015cf5872f412bdf20becdc120e4dc0dcc1c479',
  },
  {
    study: 'replacement',
    modes: replacement,
    variant: 'Risk',
    evidence: '17b128b74fb9ce3444fc5a035bd23dccae079e3d498c85bb121302fcc504a775',
    protocol: '5bf95f711157afcc6c52ce64ab7332c35290c45ccb90ff3f5c4febee3854e2a5',
  },
  {
    study: 'resubmit',
    modes: resubmit,
    variant: 'Wait',
    evidence: 'c85d76b7b117ed9c58584c34d21956bc856a047067e4cb6b21ae5babe4d879c4',
    protocol: '9a24274014f9c81d7c82dc75d4ae7d2883e9fcece4e222d35e77fc8c4af38e65',
  },
  {
    study: 'retarget',
    modes: retarget,
    variant: 'Odds',
    evidence: '8c089edc8ef835d207e0468c64f43577b1815e677716d66f3d97762b834e5369',
    protocol: 'c8974a284743d1947b18ac8a488e858fbd26e7213481dd4b1d2532334100f73c',
  },
  {
    study: 'revisit',
    modes: revisit,
    variant: 'Odds',
    evidence: 'fd46a98c338bf08200b6f8d38a76773be7ecf9e2f6579f1564d11ad721f1a727',
    protocol: 'cde00c13b01759305f46ed954b4eec1a46729dd12e743f667175bab434adf4d0',
  },
])(
  'retains every $study mode and original protocol and evidence digest',
  ({ study, modes, variant, evidence, protocol }) => {
    expect(modes).toEqual([study + 'Screen', study + variant, study]);
    verifyStudy(study, `smart-${study}-causality.spec.ts`, evidence, protocol);
  }
);

it('retains the Arrival protocol, evidence and all chronological validation cases', () => {
  const launcher = 'smart-arrival-validation.spec.ts';
  verifyStudy(
    'arrival',
    launcher,
    'c1f45ce8271f3842ed58795f29552358858ee29567f8e3785b7706e04d15ee96',
    'f1cea7410801d1e008ed0ad4b460efd64c3606481a80b2c4af06b7fcaf8802ef'
  );
  const original = readFileSync(`docs/reports/smart-arrival/sources/${launcher}.txt`, 'utf8');
  const start = original.indexOf("describe('arrival chronological validation'");
  expect(start).toBeGreaterThan(0);
  expect(readFileSync(`tests/unit/scripts/bots/${launcher}`, 'utf8').endsWith(original.slice(start))).toBe(true);
});

it.each([
  [
    'retry',
    '0dac406b53e0be50027843454230db36897d2bce57cea61643d75953ec15b697',
    'e54cbea36c1e8ab890b22cf7ea81e22ff0633b52985084e808ebf096cabdfa73',
  ],
  [
    'expiry',
    'a5bb70bc3cdfb4689a7a90ec0e6db9a6fa8fac4fc847d506ffcbb8453441bfc4',
    '40cacdf7cc5f99290158339e45c6ba7a0f94bb0e9dec208cfae393d4ab03cf28',
  ],
])('retains the %s evidence and all original malformed control checks', (study, evidence, protocol) => {
  const launcher = `smart-${study}-validation.spec.ts`;
  verifyStudy(study, launcher, evidence, protocol);
  const original = readFileSync(`docs/reports/smart-${study}/sources/${launcher}.txt`, 'utf8');
  const current = readFileSync(`tests/unit/scripts/bots/${launcher}`, 'utf8');
  const start = original.indexOf(`describe('${study} chronological validation'`);
  expect(start).toBeGreaterThan(0);
  expect(current.slice(current.indexOf(`describe('${study} chronological validation'`))).toBe(
    original
      .slice(start)
      .replace('    for (const arm of [', `    const check = prepareControlCheck('${study}');\n    for (const arm of [`)
      .replace('() => run(input)', '() => check(input)')
  );
});

it('verifies both original Lifetime launchers and every published input', () => {
  verifyStudy(
    'lifetime',
    'smart-lifetime-study.spec.ts',
    '6fd4c2b99fe9473cf3725c83593a536e0ec0dd4d9ff0e7762c2daebe267d537f',
    '056601e1676a5ebdadd4bb65980dad5e0e872b8b455631ef433eb4afa21290a1'
  );
});

/** Verify each original launcher from the archive and all other inputs in place. */
function verifyStudy(study: string, launcher: string, evidence: string, protocol: string): void {
  const dir = `docs/reports/smart-${study}`;
  const originals = new Map([['tests/unit/scripts/bots/' + launcher, `${dir}/sources/${launcher}.txt`]]);
  if (study === 'lifetime') {
    originals.set('scripts/bots/smart-lifetime-causality.ts', `${dir}/sources/smart-lifetime-causality.ts.txt`);
  }
  for (const [name, digest] of Object.entries({ evidence, protocol })) {
    const manifest = readFileSync(`${dir}/${name}.sha256`);
    expect(hash('sha256', manifest)).toBe(digest);
    for (const line of manifest.toString('utf8').trimEnd().split('\n')) {
      const path = line.slice(66);
      const source = originals.get(path) ?? path;
      expect(hash('sha256', readFileSync(source)), path).toBe(line.slice(0, 64));
    }
  }
}
