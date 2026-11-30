import type { Point } from './pathfinding'

export const bedOrigin = { x: 32, y: 34 }
export function onBed(point: Point): Point {
  return { x: bedOrigin.x + point.x, y: bedOrigin.y + point.y }
}

export const bedPillows = {
  mashuo: { x: 15, y: 12, width: 47, height: 24 },
  mendu: { x: 65, y: 12, width: 47, height: 24 },
}

// Positions measured in the original bed art's 128×118 pixel coordinates.
export const quiltTop = { x: 13, y: 44, width: 102 }
const middle = Math.round((bedPillows.mashuo.x + bedPillows.mashuo.width + bedPillows.mendu.x) / 2)
export const luckyBedLayout = {
  lip: { x: middle, y: quiltTop.y },
  side: { x: 136, y: 88 },
  sideExit: { x: 136, y: 110 },
  landing: { x: 98, y: 80 },
  approach: { x: middle, y: 80 },
  contact: { x: middle, y: 74 },
  underneath: { x: middle, y: quiltTop.y - 4 },
  peekBase: { x: middle, y: quiltTop.y + 34 },
  sleeping: { x: middle, y: quiltTop.y + 10 },
}
