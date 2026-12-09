import {test} from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = {getItem: () => null, removeItem: () => {}};
globalThis.sessionStorage = {getItem: () => null, removeItem: () => {}};
const {realShorteningChoices, realShorteningSummary, realRestoreSummary} =
  await import('../js/features/shorten-workout.js');

test('real shortening choices exclude equal or longer sessions', () => {
  assert.deepEqual(realShorteningChoices(75), [30, 45, 60]);
  assert.deepEqual(realShorteningChoices(45), [30]);
  assert.deepEqual(realShorteningChoices(30), []);
});

test('real preview distinguishes already fitting and infeasible workouts', () => {
  assert.match(realShorteningSummary({outcome: 'already_fits', originalEstimatedMinutes: 24}), /already fits/i);
  assert.match(realShorteningSummary({outcome: 'cannot_safely_fit'}), /cannot safely fit/i);
});

test('real preview shows escaped exercise changes before saving', () => {
  const html = realShorteningSummary({
    outcome: 'ready', originalEstimatedMinutes: 42, estimatedMinutes: 28,
    proposed: [{name: 'Press <unsafe>', sets: 2, repetitions: '10', rest_seconds: 30}],
    skipped: ['accessory'],
  });
  assert.match(html, /About 42 → about 28 minutes/);
  assert.match(html, /Press &lt;unsafe&gt;/);
  assert.doesNotMatch(html, /<unsafe>/);
});

test('restore preview compares current and original estimates', () => {
  assert.match(realRestoreSummary({
    currentEstimatedMinutes: 28, originalEstimatedMinutes: 42,
    current: [{name: 'Press', sets: 2, repetitions: '10', rest_seconds: 30}],
    proposed: [{name: 'Press', sets: 4, repetitions: '10', rest_seconds: 90}],
  }), /about 28 → about 42 minutes/i);
  assert.match(realRestoreSummary({
    currentEstimatedMinutes: 28, originalEstimatedMinutes: 42,
    current: [{name: 'Press', sets: 2, repetitions: '10', rest_seconds: 30}],
    proposed: [{name: 'Press', sets: 4, repetitions: '10', rest_seconds: 90}],
  }), /4 sets × 10, 90 sec rest/);
});
