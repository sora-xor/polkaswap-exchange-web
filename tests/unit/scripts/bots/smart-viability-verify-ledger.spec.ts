// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ledgerCases, lostStart, verdictOf, writeLedger } from '../../../../scripts/bots/smart-viability-verify-ledger';

const cases = ledgerCases();
const codes = (name: string) => cases[name].map((x) => x.split(':')[0]);

describe('ledger validator, seen from outside', () => {
  it('accepts whole starts with and without trades and links their lines', () => {
    for (const name of Object.keys(cases).filter((key) => key.startsWith('control')))
      expect(cases[name], name).toEqual([]);
    expect(codes('chain: one line removed from the middle')).toContain('chain');
  });

  it('rejects an empty file, because an open file needs its declared length', () => {
    expect(verdictOf(writeLedger([]))).toEqual(['tail: An open file needs its declared length']);
  });

  it('rejects both ends of a reserved interval and history that reaches it', () => {
    expect(codes('reserved: book one millisecond into the interval')).toContain('reserved');
    expect(codes('reserved: book at its last millisecond')).toEqual(['reserved']);
    expect(codes('reserved: book one millisecond after it')).toEqual([]);
    expect(codes('reserved: launch whose history reaches one close into it')).toContain('reserved');
  });

  it('now rejects the seven attacks that it accepted in the first pass', () => {
    expect(codes('reserved: the same observation, with no interval configured')).toEqual(['config', 'reserved']);
    expect(cases['reserved: launch that declares only two hours of history']).toContain(
      'missing: History must begin 502 hours before the launch'
    );
    expect(codes('score: 45 XOR gained by a start without one offer')).toEqual(['mismatch']);
    expect(codes('score: only one of the two books')).toEqual(['missing']);
    expect(codes('starts: an approved start is never scored')).toEqual(['missing']);
    expect(codes('starts: a scheduled start is left out')).toEqual(['missing', 'missing']);
    expect(codes('chain: last start cut off the end')).toEqual(['tail']);
  });

  it('now rejects the two attacks that it accepted in the second pass', () => {
    expect(cases['second pass: a start is given up halfway and the study goes on']).toEqual([
      'order: Only the last record may follow a start that ended with the study',
    ]);
    expect(cases['second pass: a purchase of hour 5 is written down in hour 201, after its sale is known']).toEqual([
      'late: offer recorded more than 30 seconds after the decision',
      'late: Offer quoted on a book older than 30 seconds',
      'late: The outcome was known before the offer was recorded',
    ]);
  });

  it('hands a start that is lost to a gap to every test instead of leaving it out', () => {
    expect(lostStart()).toEqual([1, 2, 3, 4].map(() => [0, null, 0]));
  });

  it('now rejects the four attacks that it accepted in the third pass', () => {
    const early = 'order: The session sells DAI that it does not hold yet',
      late = 'late: Outcome after the end of the order life';
    expect(cases['third pass: a sale of hour 205 is quoted on the book of hour 100']).toEqual([
      'late: Offer quoted on a book older than 30 seconds',
    ]);
    expect(cases['third pass: a sale of hour 10 is filled in hour 300, though an order lives 414 seconds']).toEqual([
      late,
    ]);
    expect(cases['third pass: DAI is sold an hour before its purchase is filled']).toEqual([early, late]);
    expect(cases['third pass: the same within one order life']).toEqual([early]);
    expect(cases['third pass: the last start is called unfinished 29 hours after its horizon']).toEqual([
      'order: A start that reached its horizon must be scored',
    ]);
  });
});
