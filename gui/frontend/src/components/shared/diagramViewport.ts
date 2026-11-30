/** Reserve extra space around fitted content, independent of canvas size.
 * React Flow 13 requires explicit units: a ratio of 0.2 means the viewport
 * spans 1.2 times the content, with the remaining space split between sides.
 */
export function diagramFitPadding(extraSpace: number): `${number}%` {
  return `${50 * extraSpace / (1 + extraSpace)}%`
}
