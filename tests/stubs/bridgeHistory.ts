import { vi } from 'vitest';

type StoredItem = { id: string; [key: string]: unknown };

/** Minimal indexer page for the account history readers. Settlement proof tests supply their own full rows. */
export function historyPage(nodes: { id: string; timestamp: number | string }[] = [], endCursor = '') {
  return {
    edges: nodes.map((node) => ({ node })),
    pageInfo: { hasNextPage: !!endCursor, endCursor },
  };
}

export const historyElementsFilterMock = vi.fn((filter) => filter);
export const getHistoryPagedMock = vi.fn();
export const parseTransactionAsHistoryItemMock = vi.fn();

export const indexer = {
  historyElementsFilter: historyElementsFilterMock,
  services: {
    explorer: { account: { getHistoryPaged: getHistoryPagedMock } },
    dataParser: { parseTransactionAsHistoryItem: parseTransactionAsHistoryItemMock },
  },
};

/** In-memory account storage shared by the EVM and Substrate restoration suites. */
export const bridgeApi = {
  api: {},
  history: {} as Record<string, StoredItem>,
  storage: {} as Record<string, string>,
  get historyList() {
    return Object.values(this.history);
  },
  accountStorage: {
    get: vi.fn((key: string) => bridgeApi.storage[key]),
    set: vi.fn((key: string, value: number) => {
      bridgeApi.storage[key] = String(value);
    }),
  },
  getUserTransactions: vi.fn(),
  saveHistory: vi.fn((item: StoredItem) => {
    bridgeApi.history[item.id] = item;
  }),
  generateHistoryItem: vi.fn((item: StoredItem) => {
    bridgeApi.history[item.id] = item;
    return item;
  }),
  removeHistory: vi.fn((...ids: string[]) => {
    for (const id of ids) delete bridgeApi.history[id];
  }),
};

/** Start each restore with no local rows, no cursor and empty runtime and indexer results. */
export function resetBridgeHistory(): void {
  vi.clearAllMocks();
  bridgeApi.history = {};
  bridgeApi.storage = {};
  bridgeApi.getUserTransactions.mockReset().mockResolvedValue([]);
  getHistoryPagedMock.mockReset().mockResolvedValue(historyPage());
  parseTransactionAsHistoryItemMock.mockReset();
}
