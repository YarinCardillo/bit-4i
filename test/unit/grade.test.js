import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nightGrade } from '../../src/viewer/grade.js';

test('grade: noon is nearly clean, night is fully graded with a stronger vignette', () => {
  const noon = nightGrade(1), night = nightGrade(0);
  assert.equal(noon.tint, 0);
  assert.equal(night.tint, 1);
  assert.ok(noon.vignette > 0 && noon.vignette <= 0.1, 'light by day for legibility on a phone');
  assert.ok(night.vignette >= 0.35 && night.vignette <= 0.6);
});

test('grade: it deepens steadily as daylight falls and stays in range for any input', () => {
  let last = nightGrade(1);
  for (let daylight = 1; daylight >= 0; daylight -= 0.05) {
    const grade = nightGrade(daylight);
    assert.ok(grade.tint >= last.tint && grade.vignette >= last.vignette);
    last = grade;
  }
  for (const odd of [-3, 7, NaN, undefined]) {
    const { tint, vignette } = nightGrade(odd);
    assert.ok(tint >= 0 && tint <= 1 && vignette >= 0 && vignette <= 0.6, String(odd));
  }
});
