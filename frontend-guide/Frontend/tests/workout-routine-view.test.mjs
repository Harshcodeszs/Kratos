import {test} from 'node:test';
import assert from 'node:assert/strict';

import {renderRoutineExerciseRow, hideDeferredWorkoutActions, routineDurationLabel} from '../js/features/workout-routine-view.js';

test('dated shortened snapshot borrows original display details but uses saved sets and rests', async () => {
  const {snapshotWorkout} = await import('../js/features/workout-routine-view.js');
  const day = {id: 'day', title: 'Push', minutes: 60, exercises: [
    {exerciseId: 'press', name: 'Press', cue: 'Keep steady', equipment: 'Dumbbells',
      sets: 4, reps: '12', restSec: 90},
  ]};
  const record = {occurrence: {schedule_id: 'dated', routine_day_id: 'day',
    scheduled_date: '2026-12-09', status: 'planned', workout_duration: 28,
    shortened_from_id: 'original'}, shortened: true,
    exercises: [{exercise_id: 'press', exercise_order: 1, sets: 2,
      repetitions: '12', rest_seconds: 45}]};
  const variant = snapshotWorkout(day, record);
  assert.equal(variant.minutes, 28);
  assert.deepEqual(variant.exercises, [{...day.exercises[0], sets: 2, restSec: 45,
    was: {sets: 4, reps: '12', restSec: 90}}]);
  assert.match(renderRoutineExerciseRow(variant.exercises[0], variant.exercises[0].was),
    /2 × 12[\s\S]*was 4 × 12[\s\S]*45 sec[\s\S]*was 90 sec/);
  assert.throws(() => snapshotWorkout(day, {...record, exercises: [
    {...record.exercises[0], exercise_id: 'other'}]}), /unavailable/i);
  assert.throws(() => snapshotWorkout(day, {...record, exercises: [
    {...record.exercises[0], exercise_id: 'other'}]}),
  (error) => error.code === 'SHORTENED_EXERCISE_MISMATCH');
  assert.throws(() => snapshotWorkout({...day, exercises: [
    {...day.exercises[0], exerciseId: undefined}]}, record),
  (error) => error.code === 'SHORTENED_EXERCISE_MISMATCH');
});

test('occurrence selection rejects stale, wrong-day and wrong-date snapshots', async () => {
  const {selectedSnapshot} = await import('../js/features/workout-routine-view.js');
  const day = {id: 'push', exercises: [{exerciseId: 'press', name: 'Press',
    sets: 4, reps: '12', restSec: 90, equipment: 'Dumbbells'}]};
  const choices = [{scheduleId: 'moved', date: '2026-12-10'}];
  const response = {shortened: true, occurrence: {schedule_id: 'moved',
    scheduled_date: '2026-12-10', routine_day_id: 'push',
    shortened_from_id: 'source', status: 'planned', workout_duration: 29},
  exercises: [{exercise_id: 'press', exercise_order: 1, sets: 2,
    repetitions: '12', rest_seconds: 30}]};
  assert.equal(selectedSnapshot(day, choices, 'moved', response).minutes, 29);
  assert.throws(() => selectedSnapshot(day, choices, 'old', response), /unavailable/i);
  assert.throws(() => selectedSnapshot(day, choices, 'old', response),
    (error) => error.code === 'SHORTENED_OCCURRENCE_STALE');
  assert.throws(() => selectedSnapshot(day, choices, 'moved', {...response,
    occurrence: {...response.occurrence, scheduled_date: '2026-12-09'}}), /unavailable/i);
  assert.throws(() => selectedSnapshot(day, choices, 'moved', {...response,
    occurrence: {...response.occurrence, routine_day_id: 'legs'}}), /unavailable/i);
});

test('shortened tab separates stale, mapping, network and display failures', async () => {
  const {shortenedTabError} = await import('../js/features/workout-routine-view.js');
  assert.match(shortenedTabError({status: 409}, 'load'), /changed/i);
  assert.match(shortenedTabError({code: 'SHORTENED_OCCURRENCE_STALE'}, 'snapshot'), /changed/i);
  assert.match(shortenedTabError({code: 'SHORTENED_EXERCISE_MISMATCH'}, 'snapshot'),
    /exercise details/i);
  assert.match(shortenedTabError({status: 503}, 'load'), /couldn’t load/i);
  assert.match(shortenedTabError(new TypeError('render broke'), 'display'), /couldn’t display/i);
});

test('original and shortened controls show full dated choices without replacing day tabs', async () => {
  const {variantControlsHtml} = await import('../js/features/workout-routine-view.js');
  const choices = [
    {scheduleId: 'a', date: '2026-12-09'},
    {scheduleId: 'b', date: '2026-12-16'},
  ];
  const original = variantControlsHtml(choices, null);
  assert.match(original, /id="wp-original-tab"[\s\S]*?aria-selected="true"/);
  assert.match(original, /id="wp-shortened-tab"[\s\S]*?aria-selected="false"/);
  assert.match(original, /Dec 9, 2026/);
  assert.match(original, /Dec 16, 2026/);
  assert.doesNotMatch(variantControlsHtml([], null), /Shortened/);
  assert.match(variantControlsHtml(choices, 'b'), /id="wp-shortened-tab"[\s\S]*?aria-selected="true"/);
  const returned = variantControlsHtml(choices, null, 'b');
  assert.match(returned, /id="wp-original-tab"[\s\S]*?aria-selected="true"/);
  assert.match(returned, /value="b"\s+selected/);
  assert.match(variantControlsHtml(choices.slice(0, 1), null, 'b'), /Dec 9, 2026/);
});

test('real shortened snapshots do not require mock-only skipped notes', async () => {
  const {skippedWorkoutHtml} = await import('../js/features/workout-routine-view.js');
  assert.equal(skippedWorkoutHtml(true, undefined, false), '');
});

test('version tabs wrap with arrows and jump with Home and End', async () => {
  const {nextWorkoutVersion} = await import('../js/features/workout-routine-view.js');
  assert.equal(nextWorkoutVersion('original', 'ArrowLeft'), 'shortened');
  assert.equal(nextWorkoutVersion('shortened', 'ArrowRight'), 'original');
  assert.equal(nextWorkoutVersion('shortened', 'Home'), 'original');
  assert.equal(nextWorkoutVersion('original', 'End'), 'shortened');
});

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
