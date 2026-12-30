import type { Polygon } from '../shared/rules/geometry.ts';

export const path = (polygon: Polygon): string => `M${polygon.map((p) => `${p.x} ${p.y}`).join('L')}Z`;

export function gridPath(width: number, height: number): string {
  const vertical = Array.from({ length: width + 1 }, (_, x) => `M${x} 0V${height}`);
  const horizontal = Array.from({ length: height + 1 }, (_, y) => `M0 ${y}H${width}`);
  return [...vertical, ...horizontal].join('');
}
