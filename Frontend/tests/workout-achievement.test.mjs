import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

async function load(path, deps = {}, globals = {}) {
  const context = createContext({URL, Date, JSON, Number, Math, Map, setTimeout, ...globals});
  const module = new SourceTextModule(await readFile(new URL(path, import.meta.url), 'utf8'), {context});
  await module.link(name => {
    assert.ok(deps[name], `Unexpected import: ${name}`);
    const exports = deps[name];
    return new SyntheticModule(Object.keys(exports), function() {
      Object.entries(exports).forEach(([key, value]) => this.setExport(key, value));
    }, {context});
  });
  await module.evaluate();
  return module.namespace;
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const summary = {version: 1, title: 'Full Body <script>', durationSeconds: 2538, durationMinutes: 42,
  exercisesDone: 4, exercisesTotal: 5, setsDone: 14, setsTotal: 15, streak: 3};

test('all three cards use canonical statistics, official logo and escaped text', async () => {
  const module = await load('../js/components/workout-achievement.js', {'../core/utils.js': {esc}});
  for (const template of ['perf', 'min', 'streak']) {
    const html = module.workoutAchievementHtml({version: 1, template, summary, photo: {x: 23, y: 75, zoom: 1.5}},
      {src: 'https://local.invalid/photo.webp', alt: 'Workout'});
    assert.match(html, /Full Body &lt;script&gt;/);
    assert.match(html, /kratos-k-logo\.png/);
    assert.match(html, /23% 75%/);
    assert.match(html, /scale\(1\.5\)/);
    assert.match(html, /42:18|42 min 18 sec/);
    assert.doesNotMatch(html, /data:image|<canvas/);
  }
});

test('legacy summaries never fabricate seconds, counts or streak', async () => {
  const module = await load('../js/components/workout-achievement.js', {'../core/utils.js': {esc}});
  const html = module.workoutAchievementHtml({version: 1, template: 'perf', summary: {
    title: 'Legacy', durationMinutes: 42, durationSeconds: null,
    exercisesTotal: 5, exercisesDone: null, setsDone: null, streak: null,
  }});
  assert.match(html, /42 min/);
  assert.match(html, /Not recorded/);
  assert.doesNotMatch(html, /42:00|5\/5|0-session/);
});

test('framing is finite, clamped and versioned; unknown templates cannot become markup', async () => {
  const module = await load('../js/components/workout-achievement.js', {'../core/utils.js': {esc}});
  assert.equal(JSON.stringify(module.achievementFraming({x: Infinity, y: -50, zoom: 99})),
    JSON.stringify({x: 50, y: 0, zoom: 2.5}));
  assert.equal(module.workoutAchievementHtml({version: 999, template: 'perf', summary}), '');
  const html = module.workoutAchievementHtml({version: 1, template: '<img>', summary});
  assert.doesNotMatch(html, /class="[^"]*<img>/);
});

async function session(api, storage = new Map(), overrides = {}) {
  return load('../js/services/session.service.js', {
    '../core/config.js': {USE_MOCK: false}, '../mock/mock-data.js': {MOCK: {}},
    '../core/api.js': {api}, '../core/auth.js': {getSession: () => ({id: 'owner'})},
    './workout.service.js': {getWorkoutPlan() {}, getPlanDay() {}},
    './schedule.service.js': {getScheduledOccurrence: async () => ({
      revision: 7, occurrence: {scheduled_date: '2026-12-22', workout_duration: 45, status: 'planned'},
      routine: {title: 'Full Body', target_muscle_groups: ['chest']},
      exercises: [{plan_exercise_id: 'snapshot', exercise_id: 'exercise', sets: 3, repetitions: '10', rest_seconds: 60}],
      ...overrides,
    })},
  }, {localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v),
    removeItem: k => storage.delete(k)}});
}

test('completion sends snapshot progress and uses the saved summary, not the submitted totals', async () => {
  let body;
  const module = await session(async (path, options) => {
    body = JSON.parse(options.body);
    return {log_id: 'log', summary, duration_minutes: 42, streak: {current: 7}};
  });
  const opened = await module.getWorkoutSession({dayId: 'schedule'});
  assert.equal(opened.day.exercises[0].planExerciseId, 'snapshot');
  const result = await module.completeWorkout({dayId: 'schedule', seconds: 2538, done: 99, total: 99,
    exercises: [{planExerciseId: 'snapshot', setsDone: 2, status: 'todo'}]});
  assert.equal(body.durationSeconds, 2538);
  assert.equal(JSON.stringify(body.progress), JSON.stringify([{id: 'snapshot', setsDone: 2, skipped: false}]));
  assert.equal(result.done, 4);
  assert.equal(result.streak, 3);
  assert.equal(result.logId, 'log');
});

test('historical summaries reopen by log without reading or initializing an active schedule', async () => {
  const calls = [];
  const module = await session(async path => {calls.push(path); return {logId:'old-log', summary,
    publication:{state:'removed',postId:null}};});
  const result = await module.getWorkoutSession({logId:'old-log'});
  assert.equal(result.day.title, summary.title);
  assert.equal(result.completed.logId, 'old-log');
  assert.equal(calls[0], '/community/workout-achievements/old-log');
});

test('legacy completion does not substitute device-only counts for missing persisted statistics', async () => {
  const storage = new Map([['kratos_workout_summary_real:owner:schedule',
    JSON.stringify({completedAt:'saved-time',done:1,total:1})]]);
  const module = await session(()=>assert.fail('No API write'),storage,{
    occurrence:{status:'completed',scheduled_date:'2026-12-22'},
    completion:{log_id:'legacy',completed_at:'saved-time',duration_minutes:42,summary:null,streak:{current:2}},
  });
  const result = await module.getWorkoutSession({dayId:'schedule'});
  assert.equal(result.completed.done, null);
  assert.equal(result.completed.total, null);
});

test('reopened completed workout offers View post, including unavailable deleted publication state', async () => {
  for (const state of ['visible', 'removed']) {
    const nodes = new Map(['#ws','#ws-live','#win-title'].map(key => [key,
      {innerHTML:'',className:'',textContent:'',setAttribute(){},addEventListener(){},focus(){}}]));
    await load('../js/pages/workout-session.js', {
      '../core/utils.js': {$: key => nodes.get(key) ?? null, esc},
      '../core/config.js': {USE_MOCK:false}, '../core/auth.js': {requireAuth(){}},
      '../components/toast.js': {toast(){}}, '../components/dialog.js': {openDialog(){}},
      '../features/shorten-workout.js': {openShortenDialog(){}}, '../features/post-dialog.js': {openPostDialog(){}},
      '../components/workout-achievement.js': {achievementDuration: ()=>'42:18'},
      '../services/session.service.js': {getWorkoutSession: async()=>({day:{title:'Saved'},
        completed:{logId:'log',summary,minutes:42,done:4,total:5,streak:3,
          publication:{state,postId:state==='visible'?'posted':null}}}),
        getWorkoutAchievement(){},saveProgress(){},completeWorkout(){},shareWorkout(){}},
    }, {window:{addEventListener(){}},history:{replaceState(){}},URLSearchParams,
      location:{search:'?log=log'}});
    const html = nodes.get('#ws').innerHTML;
    assert.doesNotMatch(html, /id="ws-share"/);
    if (state==='visible') assert.match(html, /community.html#post-posted/);
    else assert.match(html, /already shared.*no longer available/i);
  }
});

async function completionPage(publication = {state:'unshared',postId:null}) {
  const nodes = new Map(['#ws','#ws-live','#win-title'].map(key => [key,
    {innerHTML:'',className:'',textContent:'',setAttribute(){},addEventListener(){},focus(){}}]));
  const root=nodes.get('#ws'), handlers=new Map();
  const share={disabled:false,hidden:false,textContent:'Share to Feed',
    addEventListener(type,fn){handlers.set(type,fn);},focus(){},
    after(link){root.innerHTML+=`<a href="${link.href}">${link.textContent}</a>`;}};
  const location={search:'?log=log',href:'workout-session.html?log=log'};
  let composer;
  await load('../js/pages/workout-session.js', {
    '../core/utils.js': {$: key => key==='#ws-share' ? root.innerHTML.includes('id="ws-share"') ? share : null : nodes.get(key) ?? null, esc},
    '../core/config.js': {USE_MOCK:false}, '../core/auth.js': {requireAuth(){}},
    '../components/toast.js': {toast(){}}, '../components/dialog.js': {openDialog(){}},
    '../features/shorten-workout.js': {openShortenDialog(){}},
    '../features/post-dialog.js': {openPostDialog(options){composer=options;}},
    '../components/workout-achievement.js': {achievementDuration: ()=>'42:18'},
    '../services/session.service.js': {
      getWorkoutSession:async()=>({day:{title:'Saved'},completed:{logId:'log',summary,minutes:42,done:4,total:5,streak:3,
        publication:{state:'unshared',postId:null}}}),
      getWorkoutAchievement:async()=>({logId:'log',summary,publication}),
      saveProgress(){},completeWorkout(){},shareWorkout(){},
    },
  },{window:{addEventListener(){}},history:{replaceState(){}},URLSearchParams,location,
    document:{createElement:()=>({})}});
  return {root,location,share:()=>handlers.get('click')({currentTarget:share}),
    published:result=>composer.onDone(result)};
}

test('unshared completion has only Share to Feed and Back to dashboard actions',async()=>{
  const f=await completionPage();
  assert.match(f.root.innerHTML,/Share to Feed/);
  assert.match(f.root.innerHTML,/Back to dashboard/);
  assert.doesNotMatch(f.root.innerHTML,/View post/);
  assert.equal((f.root.innerHTML.match(/<(?:button|a)\b/g)||[]).length,2);
});

test('successful publishing and idempotent retry redirect to the returned post, never leaving both actions',async()=>{
  for(const created of [true,false]){
    const f=await completionPage();
    await f.share();
    f.published({publication:{state:'visible',postId:'published-id',created}});
    assert.equal(f.location.href,'community.html#post-published-id');
    assert.doesNotMatch(f.root.innerHTML,/id="ws-share"/);
    assert.equal((f.root.innerHTML.match(/>View post</g)||[]).length,1);
    assert.match(f.root.innerHTML,/Back to dashboard/);
  }
});

test('a concurrently shared workout replaces Share with View post without automatic navigation',async()=>{
  const f=await completionPage({state:'visible',postId:'already-posted'});
  await f.share();
  assert.doesNotMatch(f.root.innerHTML,/id="ws-share"/);
  assert.match(f.root.innerHTML,/community.html#post-already-posted/);
  assert.equal(f.location.href,'workout-session.html?log=log');
});

test('removed publication replaces Share with a persistent unavailable message',async()=>{
  const f=await completionPage({state:'removed',postId:null});
  await f.share();
  assert.doesNotMatch(f.root.innerHTML,/id="ws-share"|>View post</);
  assert.match(f.root.innerHTML,/already shared.*no longer available/i);
  assert.equal(f.location.href,'workout-session.html?log=log');
});

test('eligible-workout service preserves opaque cursors and forwards cancellation',async()=>{
  const calls=[];
  const module=await load('../js/services/community.service.js',{
    '../core/config.js':{USE_MOCK:false},'../mock/mock-data.js':{MOCK:{}},
    '../core/api.js':{api:async(path,options)=>{calls.push([path,options]);return {items:[],nextCursor:null};}},
    './profile.service.js':{currentPublicProfile(){},tenureOf(){},coverCssOf(){},followListsOf(){},
      setFollowEdge(){},onProfileChange(){},COVER_PRESETS:{}},
    './admin.service.js':{addMockReport(){},getHiddenContent(){}},
  });
  const signal={};
  const cursor='2026-12-22T10:00:00.123456+00:00|saved-log';
  const result=await module.getEligibleWorkouts({cursor,signal});
  assert.equal(result.nextCursor,null);
  assert.equal(calls[0][0],`/community/workout-achievements?limit=10&cursor=${encodeURIComponent(cursor)}`);
  assert.equal(calls[0][1].signal,signal);
});
