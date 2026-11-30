import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { NodeChangeset } from '@xyflow/react'
import { createSsrTestServer } from './viteTestLifecycle.mjs'

const hmrServer = createHttpServer()
const vite = await createSsrTestServer({
  root: new URL('..', import.meta.url).pathname,
  appType: 'custom',
  server: { middlewareMode: true, ws: { server: hmrServer } },
})

try {
  const {
    clampViewport, edgeToTransition, nodeToState, normalizeMarkovCanvasEdges,
    stateToNode, transitionToEdge,
  } = await vite.ssrLoadModule('/src/components/Markov/index.tsx')
  const { sanitizeNodeChanges } = await vite.ssrLoadModule('/src/components/shared/CanvasErrorBoundary.tsx')

  const state = {
    id: 's1', name: 'Operating', state_type: 'operational', description: 'Nominal state',
    dwell_model: 'erlang', dwell_shape: 3,
  }
  const baseNode = stateToNode(state, { x: 120, y: 80 }, 'teal')

  // React Flow emits a dimensions change as soon as a newly rendered custom node is
  // measured. Keeping this change in the canonical node collection is the regression
  // for the flash-then-blank failure that occurred after State Library insertion.
  const measured = new NodeChangeset([{
    type: 'dimensions', id: 's1', dimensions: { width: 156, height: 92 }, setAttributes: true,
  }]).applyTo([baseNode])
  assert.equal(measured.length, 1)
  assert.deepEqual(measured[0].measured, { width: 156, height: 92 })
  assert.equal(measured[0].data.label, 'Operating')

  const selected = new NodeChangeset([{ type: 'select', id: 's1', selected: true }]).applyTo(measured)
  assert.equal(selected[0].selected, true)
  const moved = new NodeChangeset([{
    type: 'position', id: 's1', position: { x: 320, y: 210 }, dragging: false,
  }]).applyTo(selected)
  assert.deepEqual(moved[0].position, { x: 320, y: 210 })
  assert.deepEqual(nodeToState(moved[0]), state)

  // All geometry-bearing v13 changes must pass through the same coordinate
  // limits, including partial updates and nodes inserted/replaced programmatically.
  for (const type of ['add', 'replace', 'update']) {
    const item = { ...baseNode, position: { x: Number.POSITIVE_INFINITY, y: -99999 } }
    const change = { type, id: 's1', item }
    const safe = new NodeChangeset(sanitizeNodeChanges([change]))
      .applyTo(type === 'add' ? [] : [baseNode])
    assert.equal(safe.length, 1)
    assert.deepEqual(safe[0].position, { x: 0, y: -5000 }, `${type} must clamp invalid geometry`)
    assert.deepEqual(nodeToState(safe[0]), state, `${type} must preserve analysis data`)
    assert.equal(item.position.x, Number.POSITIVE_INFINITY, 'sanitization must not mutate the incoming change')
  }
  const safePositionChanges = sanitizeNodeChanges([{
    type: 'position', id: 's1', position: { x: 10001, y: Number.NaN },
    positionAbsolute: { x: Number.NEGATIVE_INFINITY, y: 10001 }, dragging: false,
  }, { type: 'select', id: 's1', selected: true }, {
    type: 'dimensions', id: 's1', dimensions: { width: 156, height: 92 }, setAttributes: true,
  }])
  assert.deepEqual(safePositionChanges[0].positionAbsolute, { x: 0, y: 10000 })
  const safeMoved = new NodeChangeset(safePositionChanges).applyTo([baseNode])
  assert.deepEqual(safeMoved[0].position, { x: 10000, y: 0 })
  assert.deepEqual(safeMoved[0].measured, { width: 156, height: 92 })
  assert.equal(safeMoved[0].selected, true)

  const transition = {
    id: 'tr1', from_state: 's1', to_state: 's2', rate: 0.004, label: 'λ', rate_cv: 0.15,
    sourceId: 'prediction:system', sourceName: 'System prediction',
  }
  assert.deepEqual(edgeToTransition(transitionToEdge(transition)), transition)
  const repaired = normalizeMarkovCanvasEdges([
    transitionToEdge(transition),
    { ...transitionToEdge(transition), source: 'missing', target: 'missing',
      sourceHandle: 'obsolete-output', targetHandle: 'obsolete-input' },
  ], [transition])
  assert.equal(repaired.length, 1, 'duplicate persisted transition IDs must collapse to one canonical edge')
  assert.equal(repaired[0].source, 's1')
  assert.equal(repaired[0].target, 's2')
  assert.equal(repaired[0].sourceHandle, undefined)
  assert.equal(repaired[0].targetHandle, undefined)

  assert.deepEqual(clampViewport({ x: Number.NaN, y: Number.POSITIVE_INFINITY, zoom: 99 }),
    { x: 0, y: 0, zoom: 2.5 })

  console.log('Markov canonical canvas lifecycle tests passed')
} finally {
  await vite.close()
  hmrServer.close()
}
