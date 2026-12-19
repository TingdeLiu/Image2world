// The order determines which action to surface when several checks fire.
const guidance = {
  clearance: 'The estimated robot footprint overlaps a boundary. Move the path away from the edge.',
  'tight-exit': 'The route leaves through a tight gap. Photograph both sides of the exit and measure its width.',
  distant: 'The route extends beyond the photos. Capture overlapping views along this section.',
  'few-views': 'Add a second photo from a different position. Keep the floor in view.',
  scale: 'Camera heights lack agreement. Check the first camera height and a known distance.',
  'weak-passage': 'Take overlapping floor photos through this narrow passage.',
  narrow: 'The path runs close to an edge. Check the gap or try a wider turn.',
  start: 'Check the floor around the starting point.',
  goal: 'Check the floor around the destination.',
  unseen: 'Part of the route lacks a clear floor view. Photograph the ground along it.',
  'no-overlap': 'No floor sample has two clear views. Photograph the floor from different positions.',
}

type Reason = keyof typeof guidance
type Span = { reason: Reason; fromM: number; toM: number }
export interface RouteConfidence {
  version: 1
  widerPath: boolean
  level: 'review' | 'limited' | 'clear'
  views: number
  coverage: number
  marginM: number
  startMarginM: number
  goalMarginM: number
  reasons: Reason[]
  spans: Span[]
  truncated: boolean
}

function reason(value: unknown): value is Reason {
  return typeof value === 'string' && Object.hasOwn(guidance, value)
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// Older maps and incomplete sidecars still render the original route.
export function parseRouteConfidence(raw: unknown, length: number): RouteConfidence | undefined {
  if (!raw || typeof raw !== 'object') return
  const { version, widerPath, level, views, coverage, marginM, startMarginM, goalMarginM, reasons, spans, truncated } =
    raw as Record<string, unknown>
  if (version !== 1 || typeof widerPath !== 'boolean' || typeof truncated !== 'boolean'
    || (level !== 'review' && level !== 'limited' && level !== 'clear')
    || !finite(views) || !Number.isInteger(views) || views < 0 || views > 8
    || !finite(coverage) || coverage < 0 || coverage > 1
    || !finite(marginM) || !finite(startMarginM) || !finite(goalMarginM)
    || !Array.isArray(reasons) || reasons.length > Object.keys(guidance).length || !reasons.every(reason)
    || (level === 'clear') !== (reasons.length === 0)
    || !Array.isArray(spans) || spans.length > 32) return
  const intervals: Span[] = []
  for (const span of spans) {
    if (!span || !reason(span.reason) || !reasons.includes(span.reason)
      || !finite(span.fromM) || !finite(span.toM)
      || span.fromM < 0 || span.toM < span.fromM || span.toM > length) return
    intervals.push({ reason: span.reason, fromM: span.fromM, toM: span.toM })
  }
  return { version, widerPath, level, views, coverage, marginM, startMarginM, goalMarginM,
    reasons, spans: intervals, truncated }
}

export function routeAdvice(report: RouteConfidence) {
  const issue = (Object.keys(guidance) as Reason[]).find(key => report.reasons.includes(key))
  const span = issue && !['scale', 'few-views', 'no-overlap'].includes(issue)
    ? report.spans.find(s => s.reason === issue) : undefined
  return {
    message: issue ? guidance[issue] : 'No issues detected by the photo checks.',
    distance: span?.fromM,
  }
}

export function pointAtDistance(points: [number, number][], metres: number) {
  for (let i = 1; i < points.length; i++) {
    const [x, z] = points[i - 1]
    const dx = points[i][0] - x
    const dz = points[i][1] - z
    const length = Math.hypot(dx, dz)
    if (!length) continue
    if (metres <= length) return [x + dx * metres / length, z + dz * metres / length]
    metres -= length
  }
  return points.at(-1)
}
