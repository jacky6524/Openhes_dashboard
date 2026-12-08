import { Vector3, type PerspectiveCamera, type Vector2 } from 'three'
import type { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'

/** Keep text horizontal and anchor it just beyond the node, away from its parent. */
export function createOutwardLabelLayout(camera: PerspectiveCamera, size: Vector2) {
  const point = new Vector3()
  const reference = new Vector3()
  return (label: CSS2DObject, position: Vector3, radius: number, origin?: Vector3) => {
    const depth = Math.max(camera.near, -point.copy(position).applyMatrix4(camera.matrixWorldInverse).z)
    const focalLength = size.y * camera.projectionMatrix.elements[5] / 2
    const offset = Math.ceil(radius * focalLength / depth) + 5
    let dx = 0, dy = 1
    if (origin) {
      point.copy(position).project(camera)
      reference.copy(origin).project(camera)
      const x = (point.x - reference.x) * size.x
      const y = (reference.y - point.y) * size.y
      const length = Math.hypot(x, y)
      if (length > 1) { dx = x / length; dy = y / length }
    }

    const side = dx > 0.3 ? 0 : dx < -0.3 ? 1 : 0.5
    label.center.set(side, Math.abs(dx) >= 0.65 ? 0.5 : dy > 0 ? 0 : 1)
    label.element.style.textAlign = side === 0 ? 'left' : side === 1 ? 'right' : 'center'
    label.element.style.left = `${Math.round(dx * offset)}px`
    label.element.style.top = `${Math.round(dy * offset)}px`
    return depth
  }
}
