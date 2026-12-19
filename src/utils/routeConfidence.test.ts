import { strict as assert } from 'node:assert'
import { it } from 'node:test'
import { parseRouteConfidence, pointAtDistance, routeAdvice } from './routeConfidence.ts'

const raw = {
  version: 1, level: 'review', views: 3, marginM: 0.02, startMarginM: 0.45, goalMarginM: 0.32,
  coverage: 0.23, widerPath: false, reasons: ['unseen', 'tight-exit'], truncated: false,
  spans: [{ reason: 'unseen', fromM: 0, toM: 1.8 }, { reason: 'tight-exit', fromM: 1.2, toM: 1.8 }],
}

it('keeps bounded measurements and prioritizes a tight exit over a generic warning', () => {
  const report = parseRouteConfidence({ ...raw, extra: 'ignored' }, 4)
  assert.ok(report)
  assert.deepEqual(report, raw)
  assert.equal(routeAdvice(report).distance, 1.2)
  assert.equal(routeAdvice({ ...report, reasons: ['scale'] }).distance, undefined)
})

it('drops missing, malformed or unsupported evidence without dropping old routes', () => {
  for (const invalid of [undefined, null, {}, { ...raw, version: 2 }, { ...raw, level: 'clear' },
    { ...raw, reasons: ['constructor'] }, { ...raw, coverage: 1.1 }, { ...raw, views: 9 },
    { ...raw, marginM: NaN }, { ...raw, spans: Array(33).fill(raw.spans[0]) },
    { ...raw, spans: [{ reason: 'unseen', fromM: 3, toM: 2 }] }]) {
    assert.equal(parseRouteConfidence(invalid, 4), undefined)
  }
  assert.equal(parseRouteConfidence(raw, 1), undefined)
})

it('places a marker in metres along bends and tolerates repeated points', () => {
  const line: [number, number][] = [[0, 0], [0, 0], [3, 4], [3, 7]]
  assert.deepEqual(pointAtDistance(line, 0), [0, 0])
  assert.deepEqual(pointAtDistance(line, 6), [3, 5])
  assert.deepEqual(pointAtDistance(line, 8.0001), [3, 7])
})
