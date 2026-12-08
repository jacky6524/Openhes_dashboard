export type SpiralPoint = { x: number; y: number; z: number }
export type SpiralView = 'side' | 'top'
export const SIDE_ELEVATION = Math.asin(0.14)
export const TOP_ELEVATION = Math.PI / 2

export interface SpiralTurn {
  nodes: SpiralPoint[]
  guide: SpiralPoint[]
}

/** Every health band occupies the same world coordinate system along the vertical axis. */
export function layoutPrioritySpiral(counts: number[], width: number) {
  const compact = width < 410
  const radius = Math.max(16, (width - 116) / 2)
  const pitch = compact ? 170 : 151
  const rise = compact ? 26 : 36
  const step = compact ? 1 / 4 : 1 / 5.5
  const lengths = counts.map((count) => Math.max(0.4, count * step))
  const pathLength = lengths.reduce((total, length) => total + length, 0)
  let traveled = 0
  let height = 0
  let phase = -0.39

  const turns = counts.map((count, index): SpiralTurn => {
    const onHelix = (t: number): SpiralPoint => {
      const angle = (phase + t) * Math.PI * 2
      // A tapered helix keeps successive turns distinct from directly above.
      const r = radius * (1 - 0.77 * (traveled + t) / pathLength)
      return { x: Math.cos(angle) * r, y: height + 32 + rise + t * pitch, z: Math.sin(angle) * r }
    }
    const nodes = Array.from({ length: count }, (_, i) => onHelix((i + 0.42) * step))
    const length = lengths[index]
    const steps = Math.ceil(length * 64)
    const guide = Array.from({ length: steps + 1 }, (_, i) => onHelix(i * length / steps))
    phase += length
    traveled += length
    height += Math.ceil(length * pitch + 2 * rise + 75)
    return { nodes, guide }
  })
  return { turns, height, radius }
}

export interface ProjectedSpiralPoint { x: number; y: number; depth: number }

/** One orthographic camera rotates continuously from eye level to directly overhead. */
export function spiralProjection(width: number, scene: ReturnType<typeof layoutPrioritySpiral>, yaw: number, elevation: number) {
  const yawCos = Math.cos(yaw), yawSin = Math.sin(yaw)
  const pitchCos = Math.cos(elevation), pitchSin = Math.sin(elevation)
  const tilt = Math.sin(elevation - SIDE_ELEVATION) / Math.cos(SIDE_ELEVATION)
  const overheadHeight = Math.min(width, 520)
  const overheadFit = Math.max(24, (overheadHeight - 112) / 2) / scene.radius
  const fit = 1 + (overheadFit - 1) * tilt
  const height = Math.ceil(scene.height * pitchCos * fit / Math.cos(SIDE_ELEVATION) + overheadHeight * tilt)
  const worldCenter = scene.height / 2
  const depthRange = Math.max(1, worldCenter * pitchSin + scene.radius * pitchCos)

  const project = (point: SpiralPoint): ProjectedSpiralPoint => {
    const x = point.x * yawCos - point.z * yawSin
    const z = point.x * yawSin + point.z * yawCos
    const y = point.y - worldCenter
    return {
      x: width / 2 + x * fit,
      y: height / 2 + (y * pitchCos + z * pitchSin) * fit,
      depth: (z * pitchCos - y * pitchSin) / depthRange,
    }
  }
  return { project, height, tilt }
}

/** Favor urgent labels where projected nodes overlap. */
export function visibleSpiralLabels(points: ProjectedSpiralPoint[]): Set<ProjectedSpiralPoint> {
  const visible = new Set<ProjectedSpiralPoint>()
  const cells = new Map<string, ProjectedSpiralPoint[]>()
  const cellWidth = 68, cellHeight = 32
  for (const point of points) {
    const x = Math.floor(point.x / cellWidth), y = Math.floor(point.y / cellHeight)
    let overlaps = false
    for (let dx = -1; dx <= 1 && !overlaps; dx++) {
      for (let dy = -1; dy <= 1 && !overlaps; dy++) {
        overlaps = cells.get(`${x + dx},${y + dy}`)?.some((other) =>
          Math.abs(point.x - other.x) < cellWidth && Math.abs(point.y - other.y) < cellHeight) ?? false
      }
    }
    if (overlaps) continue
    visible.add(point)
    const key = `${x},${y}`
    const cell = cells.get(key) ?? []
    cell.push(point)
    cells.set(key, cell)
  }
  return visible
}
