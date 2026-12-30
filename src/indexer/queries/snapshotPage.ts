import { getCurrentIndexer } from '@/lib/soraneo-wallet/src/services/indexer';

import type {
  ConnectionQueryResponse,
  ConnectionQueryResponseData,
} from '@/lib/soraneo-wallet/src/services/indexer/types';
import type { TypedDocumentNode } from '@urql/core';

type SnapshotVariables = {
  filter: Record<string, { equalTo: string }>;
  first?: number;
  after?: string | null;
};

/** Read one page and transform each snapshot while keeping its cursor and the page metadata. */
export async function fetchSnapshotPage<T, R>(
  query: TypedDocumentNode<ConnectionQueryResponse<T>>,
  variables: SnapshotVariables,
  transform: (node: T) => R
): Promise<Nullable<ConnectionQueryResponseData<R>>> {
  const data = await getCurrentIndexer().services.explorer.fetchEntities(query, variables);
  if (!data) return null;

  return {
    ...data,
    edges: data.edges.map((edge) => ({ ...edge, node: transform(edge.node) })),
  };
}
