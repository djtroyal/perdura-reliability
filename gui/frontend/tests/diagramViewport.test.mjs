import assert from 'node:assert/strict'
import { getViewportForBounds } from '@xyflow/react'
import { diagramFitPadding } from '../src/components/shared/diagramViewport.ts'

// Recorded geometry from the previous diagram engine. Check framing rather
// than only asserting the spelling of the new padding units.
const cases = [
  [{ x: 80, y: 40, width: 840, height: 620 }, 1200, 800, 0.06,
    { x: -9.677419354838662, y: -26.774193548387075, zoom: 1.2193548387096773 }],
  [{ x: 0, y: 0, width: 1600, height: 350 }, 960, 640, 0.08,
    { x: 35, y: 222.65625, zoom: 0.55625 }],
  [{ x: -300, y: 50, width: 700, height: 900 }, 1600, 1000, 0.14,
    { x: 751.2222222222222, y: 12.222222222222229, zoom: 0.9755555555555555 }],
  [{ x: -120, y: -60, width: 1800, height: 700 }, 1600, 1000, 0.18,
    { x: 213.39999999999998, y: 281.5333333333333, zoom: 0.7533333333333333 }],
  [{ x: 0, y: 0, width: 1400, height: 950 }, 1600, 1000, 0.2,
    { x: 185.47368421052636, y: 83, zoom: 0.8778947368421053 }],
  [{ x: 250, y: 90, width: 170, height: 90 }, 900, 600, 0.8,
    { x: -86, y: 84, zoom: 1.6 }],
]

for (const [bounds, width, height, extraSpace, expected] of cases) {
  const actual = getViewportForBounds(bounds, width, height, 0.05, 1.6, diagramFitPadding(extraSpace))
  for (const key of ['x', 'y', 'zoom']) {
    assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9,
      `${width}×${height}, padding ${extraSpace}: ${key} expected ${expected[key]}, got ${actual[key]}`)
  }
}
console.log(`Diagram framing: ${cases.length} viewport regressions passed`)
