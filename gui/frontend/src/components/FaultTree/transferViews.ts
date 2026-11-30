import { EdgeChangeset, type Edge, type EdgeChange, type Node } from '@xyflow/react'

const TRANSFER_VIEW_ENDPOINT = /^transfer-view:([^:]+):.+$/

/** Keep display-only transfer/annotation edges out of the canonical graph. */
export function canonicalFaultTreeEdgeChanges(changes: EdgeChangeset<Edge>, modelEdges: Edge[]): EdgeChangeset<Edge> {
  const byId = new Map(modelEdges.map(edge => [edge.id, edge]))
  const safeChanges: EdgeChange<Edge>[] = []
  for (const change of changes) {
    // onConnect is the only authoring path for new semantic edges.
    if (change.type === 'add' || change.id.startsWith('transfer-view:')
        || change.id.startsWith('annotation-edge:')) continue
    const modelEdge = byId.get(change.id)
    if (!modelEdge) continue
    const canonicalEndpoints = { id: modelEdge.id, source: modelEdge.source, target: modelEdge.target }
    if (change.type === 'replace') {
      safeChanges.push({
        ...change,
        item: { ...change.item, ...canonicalEndpoints },
      })
    } else if (change.type === 'update') {
      safeChanges.push({
        ...change,
        item: { ...change.item, ...canonicalEndpoints },
      })
    } else {
      safeChanges.push(change)
    }
  }
  return new EdgeChangeset(safeChanges)
}

/**
 * Expanded transfer trees are presentation-only React Flow nodes. Older edge
 * change handling could persist the virtual referenced-tree root in place of
 * the real Transfer gate endpoint. Restore that endpoint before validation,
 * analysis, and persistence, and discard any leaked virtual internal edges.
 */
export function restoreExpandedTransferEndpoints(
  rawEdges: Edge[], graphNodes: Pick<Node, 'id' | 'type'>[],
): Edge[] {
  const nodeTypes = new Map(graphNodes.map(node => [node.id, node.type]))
  let changed = false
  const restored: Edge[] = []

  const restoreEndpoint = (endpoint: string) => {
    const owner = TRANSFER_VIEW_ENDPOINT.exec(endpoint)?.[1]
    if (!owner || nodeTypes.get(owner) !== 'transfer') return endpoint
    changed = true
    return owner
  }

  for (const edge of rawEdges) {
    if (String(edge.id).startsWith('transfer-view:')) {
      changed = true
      continue
    }
    const source = restoreEndpoint(edge.source)
    const target = restoreEndpoint(edge.target)
    restored.push(source === edge.source && target === edge.target
      ? edge : { ...edge, source, target })
  }
  return changed ? restored : rawEdges
}
