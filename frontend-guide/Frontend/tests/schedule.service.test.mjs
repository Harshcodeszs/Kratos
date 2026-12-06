import {test} from 'node:test';
import assert from 'node:assert/strict';

test('real schedule maps saved routine only and confirms with preview revision', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  globalThis.sessionStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  const requests = [];
  globalThis.fetch = async (url, opts) => {
    requests.push([url, opts]);
    const data = url.endsWith('/schedule/preview') ? {
      revision: 3, fallback: true, changedDates: ['2026-12-07'],
      days: [{scheduled_date: '2026-12-07', routine_day_id: 'push'}],
    } : url.endsWith('/schedule/availability') ? {revision: 4, changed: true} : {
      today: '2026-12-03', revision: requests.length === 1 ? 3 : 4,
      availability: {days: ['mon', 'wed', 'fri'], sessionMinutes: 45},
      routine: [{routine_day_id: 'push', title: 'Push Day', day_order: 1}],
      occurrences: [{schedule_id: 'one', scheduled_date: '2026-12-03',
        routine_day_id: 'push', status: 'planned', workout_duration: 60}],
    };
    return {ok: true, status: 200, json: async () => data};
  };
  const {getSchedule, previewWeek, updateAvailability} = await import('../js/services/schedule.service.js');
  const schedule = await getSchedule();
  assert.equal(schedule.days.find((d) => d.today).title, 'Push Day');
  assert.equal(schedule.days.find((d) => d.today).minutes, 60);
  const preview = await previewWeek({days: ['mon', 'tue', 'wed'], sessionMinutes: 30});
  assert.equal(preview.fallback, true);
  assert.equal(preview.revision, 3);
  const result = await updateAvailability({days: ['mon', 'tue', 'wed'], sessionMinutes: 30, revision: 3});
  assert.equal(result.schedule.revision, 4);
  assert.equal(JSON.parse(requests[2][1].body).revision, 3);
});
