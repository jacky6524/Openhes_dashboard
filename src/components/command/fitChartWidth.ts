import { Vector3 } from 'three'

/** Pull the default camera back only as far as needed to fit the chart's width. */
export function fitChartWidth(
  viewport: HTMLElement,
  target: Vector3,
  direction: Vector3,
  distance: number,
  nodes: Iterable<{ p: Vector3; r: number }>,
) {
  const width = viewport.clientWidth
  const height = viewport.clientHeight
  if (!width || !height || !viewport.parentElement?.querySelector(':scope > .cone-side-info')) return distance

  // Leave space for the horizontal labels beyond the edges of the nodes.
  const labelSpace = Math.min(84, width * 0.21)
  const tangent = Math.tan(Math.PI / 12) * (width - 2 * labelSpace) / height
  const right = new Vector3(direction.z, 0, -direction.x).normalize()
  const offset = new Vector3()
  for (const { p, r } of nodes) {
    offset.subVectors(p, target)
    distance = Math.max(distance, offset.dot(direction) + r + (Math.abs(offset.dot(right)) + r) / tangent)
  }
  return distance
}
