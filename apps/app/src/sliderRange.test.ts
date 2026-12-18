import { describe, expect, it } from 'vitest';
import { sliderRange } from './sliderRange';

describe('sliderRange', () => {
  it('keeps the track after the slider sets a value, so the thumb stays put', () => {
    // Depth dragged from 10 to 20 on a 0..30 track; the field would now offer 0..60.
    expect(sliderRange(30, 60, 20, 20)).toBe(30);
  });

  it('takes the new max when the value came from somewhere else', () => {
    expect(sliderRange(30, 60, 20, null)).toBe(60);
    // Undo back to an older value.
    expect(sliderRange(30, 30, 10, 20)).toBe(30);
    expect(sliderRange(30, 60, 15, 20)).toBe(60);
  });

  it('grows the track when the value no longer fits', () => {
    expect(sliderRange(30, 150, 50, 50)).toBe(150);
  });
});
