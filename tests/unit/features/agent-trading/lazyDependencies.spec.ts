import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPolkaswapAgentApi, registerPolkaswapWebMcpTools } from '@/features/agent-trading';

const loads = vi.hoisted(() => ({ catalogue: vi.fn(), indexer: vi.fn(), getCurrentIndexer: vi.fn() }));

vi.mock('@/features/agent-trading/mcp/catalogue.mjs', async (importOriginal) => {
  loads.catalogue();
  return importOriginal();
});

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => {
  loads.indexer();
  return { getCurrentIndexer: loads.getCurrentIndexer };
});

describe('agent startup dependencies', () => {
  afterEach(() => {
    delete window.PolkaswapAgent;
  });

  it('only loads the catalogue for a top-level document with a registrar', async () => {
    const agent = installPolkaswapAgentApi();
    expect(window.PolkaswapAgent).toBe(agent);
    const modelContext = { registerTool: vi.fn() };
    await registerPolkaswapWebMcpTools(agent, {} as Document);
    await registerPolkaswapWebMcpTools(agent, { modelContext: {} } as unknown as Document);
    await registerPolkaswapWebMcpTools(agent, { defaultView: { top: {} }, modelContext } as unknown as Document);
    expect(loads.catalogue).not.toHaveBeenCalled();

    const cleanup = await registerPolkaswapWebMcpTools(agent, { modelContext } as unknown as Document);
    expect(loads.catalogue).toHaveBeenCalledOnce();
    expect(modelContext.registerTool).toHaveBeenCalled();
    await cleanup();
  });

  it('defers history dependencies and resolves the current indexer on each request', async () => {
    const agent = installPolkaswapAgentApi();
    expect(loads.indexer).not.toHaveBeenCalled();
    const history = { id: 'tx-1', status: 'finalized' };
    const getHistory = vi.fn(async () => ({ nodes: [history] }));
    loads.getCurrentIndexer.mockReturnValueOnce({
      services: {
        explorer: { account: { getHistory } },
        dataParser: { parseTransactionAsHistoryItem: async () => history },
      },
    });

    const request = { txId: 'tx-1', lookup: 'indexer' } as const;
    await expect(agent.lookupTransaction(request)).resolves.toMatchObject({ source: 'indexer', transaction: history });
    expect(loads.indexer).toHaveBeenCalledOnce();
    await expect(agent.lookupTransaction(request)).resolves.toMatchObject({ source: 'none', transaction: null });
    expect(loads.getCurrentIndexer).toHaveBeenCalledTimes(2);
    expect(getHistory).toHaveBeenCalledOnce();
  });
});
