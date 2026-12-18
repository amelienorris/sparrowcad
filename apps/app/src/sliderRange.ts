/**
 * The top of a slider's track. Fields grow their max with the value (depth up to 3x, say),
 * so recomputing it after a drag would yank the thumb away from where it was let go.
 * A value that the slider itself set keeps the track it was set on; any other change
 * (typing, undo, another feature) takes the field's current max.
 */
export function sliderRange(
  current: number,
  max: number,
  value: number,
  setBySlider: number | null,
): number {
  return setBySlider !== null && value === setBySlider && value <= current ? current : max;
}
