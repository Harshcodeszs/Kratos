import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/services/schedule.service.js', import.meta.url), 'utf8');

async function scheduleFor(today, {failure = false} = {}) {
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {}},
    '../core/api.js': {api: async (path, options) => {
      calls.push([path, options?.method ?? 'GET']);
      if (failure === true || (failure === 'once' && calls.length === 1)) {
        throw Object.assign(new Error('Initialize first'), {
          status: 409, code: 'SCHEDULE_NOT_INITIALIZED',
        });
      }
      return {today, routine: [], occurrences: [], streak: {current: 0, best: 0}};
    }},
    './profile.service.js': {getAssessmentAnswers: async () => ({}), getProfile: async () => ({})},
    '../features/assessment-steps.js': {formatTime: () => ''},
  };
  const context = createContext({Date, Map, Intl, structuredClone});
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {getSchedule: module.namespace.getSchedule, calls};
}

test('dashboard schedule read never initializes or extends a missing schedule', async () => {
  const {getSchedule, calls} = await scheduleFor('2026-12-08', {failure: true});
  await assert.rejects(getSchedule({initialize: false}), {code: 'SCHEDULE_NOT_INITIALIZED'});
  assert.deepEqual(calls, [['/schedule', 'GET']]);
});

test('a week crossing months names both months', async () => {
  const {getSchedule} = await scheduleFor('2026-11-30');
  const schedule = await getSchedule({initialize: false});
  assert.equal(schedule.weekLabel, '30 Nov–6 Dec');
});

test('the existing schedule page still initializes when explicitly using its default read', async () => {
  const {getSchedule, calls} = await scheduleFor('2026-12-08', {failure: 'once'});
  await getSchedule();
  assert.deepEqual(calls, [
    ['/schedule', 'GET'], ['/schedule/initialize', 'POST'], ['/schedule', 'GET'],
  ]);
});
