import { Vector3 } from 'three'

/** Pull the default camera back only as far as needed to fit the chart's width and stay above the level path. */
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
  // Screen space between the centre and the level path (tier filter included), minus the node's own label.
  const dock = viewport.closest('.cone-workspace')?.querySelector('.cone-level-dock')
  const below = dock ? dock.getBoundingClientRect().top - viewport.getBoundingClientRect().top - height / 2 - 50 : 0
  const up = new Vector3().crossVectors(direction, right)
  const focal = height / 2 / Math.tan(Math.PI / 12)
  for (const { p, r } of nodes) {
    offset.subVectors(p, target)
    if (below > 60) distance = Math.max(distance, offset.dot(direction) + ((r - offset.dot(up)) * focal) / below)
    distance = Math.max(distance, offset.dot(direction) + r + (Math.abs(offset.dot(right)) + r) / tangent)
  }
  return distance
}
