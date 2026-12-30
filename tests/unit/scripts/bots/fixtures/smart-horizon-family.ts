/** Generated paired outcomes for the family selector and paired scorecards. No market inputs. */
type Evidence = Parameters<typeof import('../../../../../scripts/bots/smart-horizon-comparison').horizonComparison>[1];

const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const scenarios = [
  'direct',
  'delay',
  'half',
  'quarter',
  'fees',
  'thin',
  'delayHalf',
  'failure',
  'delayHeadroom',
  'mixed',
];
const depths = Array.from({ length: 91 }, (_, i) => 'depth' + (i + 10));
const clocks = Array.from({ length: 20 }, (_, i) => 'quote' + i + 'lag0');
const idle = '0,0,0,0,0,0,false,0,false';
const loss = '-0.1,-0.1,0.1,100,0,0,false,1,false';

/** Two panels with 14 disjoint starts, 177 daily starts and 117 approvals. Optionally charge a failed bid. */
export function syntheticEvidence(arm: string, failures = 0, primaryOnly = false): Evidence {
  const rows = [header];
  const traces: Evidence['traces'][number][] = [];
  const hour = 3_600_000;
  for (let i = 0; i < 177; i++) {
    const older = i < 91;
    const panel = older ? 'older' : 'recent';
    const day = older ? i : i - 91;
    const phase = day % 14;
    if (primaryOnly && phase) continue;
    const startMs = Date.UTC(2001, 0, 1) + (older ? day : 98 + day) * 24 * hour;
    const review = day < (older ? 59 : 58) ? 'accepted' : 'refused';
    const extra = primaryOnly || phase ? [] : i ? depths : [...depths, ...clocks];
    for (const scenario of [...scenarios, ...extra]) {
      const common = [new Date(startMs).toISOString(), panel, phase, scenario];
      const failed = older && !phase && day / 14 < failures && review === 'accepted';
      rows.push([...common, 'control', review, idle].join(), [...common, arm, review, failed ? loss : idle].join());
      if (primaryOnly || review !== 'accepted' || !['direct', 'delay', 'delayHalf'].includes(scenario)) continue;
      const at = startMs + hour;
      const input = '1000000000000000000';
      traces.push({
        arm,
        panel,
        phase,
        startMs,
        scenario,
        fills: [],
        events: failed ? [{ at, action: 'submit', side: 'buy', input, minimum: input }] : [],
        failed: failed ? [{ quotedAt: at, timestamp: at + (scenario === 'direct' ? 0 : hour), side: 'buy' }] : [],
      });
    }
  }
  return { grants: rows.join('\n') + '\n', traces };
}
