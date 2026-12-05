import {test} from 'node:test';
import assert from 'node:assert/strict';

import {renderRoutineExerciseRow, hideDeferredWorkoutActions, routineDurationLabel} from '../js/features/workout-routine-view.js';

test('real duration shows an estimate and retains the existing maximum budget', () => {
  assert.equal(routineDurationLabel({minutes: 30, estimatedMinutes: 11, exercises: [{}, {}]}),
    'About 11 minutes · 30-minute limit · 2 exercises');
  assert.equal(routineDurationLabel({minutes: 30, exercises: [{}]}),
    '30-minute limit · 1 exercise');
});

test('routine exercises show escaped safety advice', () => {
  const html = renderRoutineExerciseRow({
    name: 'Barbell bench press', cue: 'Press steadily.', safetyTips: 'Use a spotter <always>',
    sets: 3, reps: '10', restSec: 90, equipment: 'Barbell',
  });
  assert.match(html, /Safety: Use a spotter &lt;always&gt;/);
  assert.doesNotMatch(html, /<always>/);
});

test('real-mode routine removes deferred controls instead of relying on hidden CSS', () => {
  const removed = [];
  const root = {getElementById: (id) => ({remove: () => removed.push(id)})};
  hideDeferredWorkoutActions(root);
  assert.deepEqual(removed, ['regen-btn', 'pdf-btn']);
});
