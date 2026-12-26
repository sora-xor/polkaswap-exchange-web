/**
 * Complete the synthetic V14 lookup for SDK event discovery and pallet version storage.
 * All five layouts share u32 at 1 and H256 at 20. Append the system types to preserve
 * each layout's existing call, extension and storage indices, including mutation tests.
 */
export function createFixtureLookup(definitions: readonly Record<string, unknown>[]) {
  const u32 = 1;
  const hash = 20;
  const event = definitions.length + 1;
  const phase = event + 1;
  const topics = phase + 1;
  const types = [
    ...definitions,
    { def: { primitive: 'U16' } },
    // These fixtures declare no pallet events.
    { path: ['fixture', 'RuntimeEvent'], def: { variant: { variants: [] } } },
    {
      path: ['frame_system', 'Phase'],
      def: {
        variant: {
          variants: [
            {
              name: 'ApplyExtrinsic',
              index: 0,
              fields: [{ name: null, type: u32, typeName: null, docs: [] }],
              docs: [],
            },
            { name: 'Finalization', index: 1, fields: [], docs: [] },
            { name: 'Initialization', index: 2, fields: [], docs: [] },
          ],
        },
      },
    },
    { def: { sequence: { type: hash } } },
    {
      path: ['frame_system', 'EventRecord'],
      params: [
        { name: 'Event', type: event },
        { name: 'Topic', type: hash },
      ],
      def: {
        composite: {
          fields: [
            { name: 'phase', type: phase, typeName: null, docs: [] },
            { name: 'event', type: event, typeName: null, docs: [] },
            { name: 'topics', type: topics, typeName: null, docs: [] },
          ],
        },
      },
    },
  ];
  return { types: types.map((type, id) => ({ id, type: { path: [], params: [], docs: [], ...type } })) };
}
