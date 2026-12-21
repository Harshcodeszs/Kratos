// Local fixture-only browser regression checks. Requires an installed Chrome and Node 22+.
// Run from the repository root: node Frontend/tools/check-motion.cjs
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {readFile, mkdtemp, writeFile} = require('node:fs/promises');
const {createServer} = require('node:http');
const path = require('node:path');
const {once} = require('node:events');
const {setTimeout: wait} = require('node:timers/promises');

const holds = new Map(), calls = [], errors = [];
let base, chrome, ws, planId = 'original', emptyWorkout = false, shortened = false;
let assessmentAnswers = {physicalLimitations: []}, workoutStatus = 'active', nutritionStatus = null;
let scheduleGate = null, prerequisiteFailure = null;
const requests = [];
const nutrition = () => ({status: nutritionStatus,
  goal: {key: 'maintenance', label: 'Maintenance', level: 'Beginner'},
  plan: nutritionStatus ? {bmr: 1600, tdee: 2200, daily_calories: 2200,
    protein: 120, carbohydrates: 280, fat: 66, explanation: 'Fixture saved guidance.'} : null});
const exercises = [{exercise_id: 'push', name: 'Wall push-up', cue: 'Move gently.',
  sets: 2, repetitions: '10', rest_seconds: 60, equipment: 'Bodyweight'}];
const days = () => ['day-one', 'day-two'].map((id, i) => ({
  id, tab: `Day ${i + 1}`, title: `${planId} ${i + 1}`, minutes: 60,
  targetMuscleGroups: ['chest'], focus: 'Chest', exercises: exercises.map(e => ({
    exerciseId: e.exercise_id, name: e.name, cue: e.cue, sets: e.sets, reps: e.repetitions, restSec: e.rest_seconds, equipment: e.equipment,
  })),
}));
const availability = () => ({remaining: planId === 'original' ? 1 : 0, retryAt: null,
  inProgress: false, serverTime: new Date().toISOString(), resetsAt: '2099-01-01T00:00:00Z',
  workoutPlanId: planId, assessmentRevision: 7});
const schedule = () => ({
  today: '2026-12-21', workoutPlanId: planId, revision: 'revision',
  availability: {days: ['mon', 'wed'], sessionMinutes: 60}, streak: {current: 1, best: 2},
  routine: days().map(d => ({routine_day_id: d.id, title: d.title, target_muscle_groups: ['chest']})),
  occurrences: [{schedule_id: 'session', scheduled_date: '2026-12-21', routine_day_id: 'day-one',
    status: 'planned', workout_duration: shortened ? 30 : 60, shortened_from_id: shortened ? 'base' : null}],
});
const reply = (res, data, status = 200) => res.writeHead(status,
  {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify(data));
function hold(key) {
  const entry = {pending: false};
  entry.ready = new Promise(resolve => { entry.requested = resolve; });
  holds.set(key, entry);
}
async function release(key, failure = false) {
  const entry = holds.get(key);
  await entry?.ready;
  assert.ok(entry?.pending, `No pending request: ${key}`);
  holds.delete(key);
  entry.resolve(failure);
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, base), key = `${req.method} ${url.pathname}`;
    if (url.pathname.startsWith('/api/')) {
      calls.push(key);
      let body = '';
      if (!['GET', 'HEAD'].includes(req.method)) for await (const chunk of req) body += chunk;
      requests.push({key, query: url.search, body});
      const entry = holds.get(key);
      if (entry) {
        entry.pending = true;
        entry.requested();
        const fail = await new Promise(resolve => { entry.resolve = resolve; });
        if (fail) return reply(res, {code: fail === 409 ? 'STALE_SCHEDULE' : 'FIXTURE_FAILURE',
          message: 'Fixture failure'}, typeof fail === 'number' ? fail : 503);
      }
      if (url.pathname === '/api/workout-plan/regenerate/status') return reply(res, availability());
      if (scheduleGate === 'blocked' && prerequisiteFailure
        && url.pathname === `/api/${prerequisiteFailure.startsWith('workout') ? 'workout' : 'nutrition'}-plan`) {
        return reply(res, {code: prerequisiteFailure.endsWith('409') ? 'STALE_ASSESSMENT' : 'FIXTURE_FAILURE'},
          prerequisiteFailure.endsWith('409') ? 409 : 503);
      }
      if (url.pathname === '/api/workout-plan/regenerate') {
        planId = 'replacement';
        return reply(res, {workoutPlanId: planId, availability: availability()});
      }
      if (url.pathname === '/api/workout-plan') {
        if (req.method === 'POST') return reply(res, {});
        return reply(res, emptyWorkout ? {status: null, plan: null} : {status: workoutStatus, plan: {id: planId, days: days()}});
      }
      if (url.pathname === '/api/schedule') {
        if (scheduleGate === 'no-assessment') return reply(res, {detail: 'Save your assessment first'}, 409);
        if (scheduleGate === 'other-conflict') return reply(res, {code: 'OTHER_CONFLICT', message: 'Other conflict'}, 409);
        if (scheduleGate === 'service-error') return reply(res, {code: 'SERVICE_UNAVAILABLE'}, 503);
        if (scheduleGate) return reply(res, {code: scheduleGate === 'initialize'
          ? 'SCHEDULE_NOT_INITIALIZED' : 'PLAN_REGENERATION_REQUIRED'}, 409);
        return reply(res, schedule());
      }
      if (url.pathname === '/api/schedule/initialize') { scheduleGate = null; return reply(res, {}); }
      if (url.pathname.endsWith('/shorten-preview')) return reply(res, {
        revision: 'revision', outcome: 'ready', originalEstimatedMinutes: 50,
        estimatedMinutes: 25, proposed: exercises, skipped: [],
      });
      if (url.pathname.endsWith('/shortened')) { shortened = true; return reply(res, {}); }
      if (url.pathname.endsWith('/restore-preview')) return reply(res, {
        revision: 'revision', currentEstimatedMinutes: 25, originalEstimatedMinutes: 50, proposed: exercises,
      });
      if (url.pathname.endsWith('/restore')) { shortened = false; return reply(res, {}); }
      if (url.pathname === '/api/schedule/occurrences/session') return reply(res, {
        revision: 'revision', shortened, occurrence: schedule().occurrences[0],
        routine: {title: 'Session fixture', target_muscle_groups: ['chest']}, exercises,
      });
      if (url.pathname === '/api/nutrition-plan') return reply(res, nutrition());
      if (url.pathname === '/api/assessment') return reply(res, {revision: 7, answers: assessmentAnswers});
      if (url.pathname === '/api/assessment/limitations') return reply(res, {revision: 8});
      if (url.pathname === '/api/me/profile') return reply(res, {name: 'Fixture athlete', details: {avatar: null}});
      if (url.pathname === '/api/community/photos') return reply(res, {id: 'photo', url: base + '/assets/images/kratos-k-logo.png'});
      if (url.pathname === '/api/community/posts') return reply(res, {posts: [], nextCursor: null});
      return reply(res, {});
    }
    const filename = path.resolve('Frontend', '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!filename.startsWith(path.resolve('Frontend') + path.sep)) return res.writeHead(403).end();
    let data = await readFile(filename);
    if (filename.endsWith('.html')) data = data.toString()
      .replace(/<link[^>]+https:[^>]+>/g, '')
      .replace('<meta charset="utf-8">', `<meta charset="utf-8"><script>
        globalThis.KRATOS_CONFIG={API_BASE:${JSON.stringify(base + '/api')}};
        sessionStorage.setItem('kratos_auth',JSON.stringify({access_token:'fixture',refresh_token:'fixture',
        expires_at:Date.now()/1000+3600,user:{id:'motion-fixture',name:'Fixture athlete'}}));
      </script>`);
    const types = {'.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp4': 'video/mp4', '.webm': 'video/webm'};
    res.writeHead(200, {'Content-Type': types[path.extname(filename)] || 'application/octet-stream'}).end(data);
  } catch { res.writeHead(404).end(); }
});

(async () => {
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
    const temp = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : require('node:os').tmpdir();
    const output = await mkdtemp(path.join(temp, 'kratos-motion-'));
    chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
        `--user-data-dir=${path.join(output, 'profile')}`, 'about:blank']);
    const port = await new Promise((resolve, reject) => {
      let text = '';
      chrome.stderr.on('data', data => { text += data; const m = text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/); if (m) resolve(m[1]); });
      chrome.once('error', reject); chrome.once('exit', () => reject(Error(text)));
    });
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
    await once(ws, 'open');
    let id = 0;
    const pending = new Map();
    ws.addEventListener('message', ({data}) => {
      const msg = JSON.parse(data);
      if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails);
    });
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const key = ++id;
      pending.set(key, msg => msg.error ? reject(Error(JSON.stringify(msg.error))) : resolve(msg.result));
      ws.send(JSON.stringify({id: key, method, params}));
    });
    const run = async expression => {
      const r = await call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression, label) => {
      for (let i = 0; i < 100; i++) {
        try { if (await run(expression)) return; } catch (e) { if (!/context|navigat/i.test(e.message)) throw e; }
        await wait(25);
      }
      throw Error(`${label}: ${await run('document.body.innerText.slice(-1200)')}\n${JSON.stringify(errors)}`);
    };
    const navigate = async page => {
      await call('Page.navigate', {url: base + page});
      await until(`location.pathname + location.search === ${JSON.stringify(page)} && document.readyState === 'complete'`, 'navigation');
    };
    const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const visible = selector => `!!document.querySelector(${JSON.stringify(selector)})`;
    const check = async width => {
      if (await run(`document.documentElement.scrollWidth <= ${width}`)) return;
      const overflowing = await run(`[...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > ${width} + .2).map(el => ({
        tag:el.tagName, class:el.className, right:el.getBoundingClientRect().right,
        minWidth:getComputedStyle(el).minWidth, width:getComputedStyle(el).width
      })).slice(-16)`);
      await screenshot(`overflow-${width}`);
      assert.fail('Horizontal overflow at ' + width + ': ' + JSON.stringify(overflowing) + ' Screenshots: ' + output);
    };
    const screenshot = async name => {
      // Capture settled entrances/transitions, not an arbitrary frame of a fade.
      // Indeterminate shimmer/spinners remain running; no production timing changes.
      await run(`Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => {})))`);
      const image = await call('Page.captureScreenshot', {format: 'png', captureBeyondViewport: true});
      await writeFile(path.join(output, name + '.png'), Buffer.from(image.data, 'base64'));
    };
    const busy = async (selector, reduced) => {
      assert.equal(await run(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-busy')`), 'true');
      assert.equal(await run(`getComputedStyle(document.querySelector(${JSON.stringify(selector)}),'::before').animationName`), reduced ? 'none' : 'dlg-spin');
    };
    const accessibleStatus = async selector => {
      const document = await call('DOM.getDocument');
      const {nodeId} = await call('DOM.querySelector', {nodeId: document.root.nodeId, selector});
      const {node} = await call('DOM.describeNode', {nodeId});
      const {nodes} = await call('Accessibility.getPartialAXTree', {backendNodeId: node.backendNodeId});
      assert.ok(nodes.some(entry => entry.backendDOMNodeId === node.backendNodeId
        && !entry.ignored && entry.role?.value === 'status'), 'Empty live region must remain in the accessibility tree: ' + JSON.stringify(nodes));
    };
    await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
    await call('Network.setBlockedURLs', {urls: ['https://*', 'http://localhost:*', 'http://127.0.0.1:8000/*', 'http://127.0.0.1:54321/*']});
    for (const [width, reduced] of [[1280, false], [768, false], [390, false], [320, false], [390, true]]) {
      const beforeRegeneration = calls.filter(x => x === 'POST /api/workout-plan/regenerate').length;
      await call('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: width < 700});
      await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]});
      planId = 'original'; emptyWorkout = false; shortened = false;
      assessmentAnswers = {physicalLimitations: []}; workoutStatus = 'active'; nutritionStatus = null;
      scheduleGate = prerequisiteFailure = null;
      await navigate('/pages/app/workout-plan.html');
      await until(visible('#tab-day-two') + ' && !document.querySelector("#regen-btn").disabled', 'workout loaded');
      assert.equal(await run(visible('#pdf-btn')), false, 'Unavailable PDF export must stay unavailable');
      await run('globalThis.savedTab=document.querySelector("#tab-day-two")');
      await click('#tab-day-two');
      assert.equal(await run('savedTab === document.querySelector("#tab-day-two")'), true, 'Tab must survive selection');
      assert.equal(await run('document.querySelector("#tab-day-two").getAttribute("aria-selected")'), 'true');
      await run('document.querySelector("#tab-day-two").focus()');
      await call('Input.dispatchKeyEvent', {type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft'});
      assert.equal(await run('document.activeElement.id'), 'tab-day-one');
      hold('POST /api/workout-plan/regenerate');
      await click('#regen-btn'); await until(visible('#regen-go'), 'regeneration confirmation');
      await click('#regen-go');
      await until(visible('[data-step="replacement"][data-state="active"]'), 'truthful regeneration stage');
      assert.equal(await run('getComputedStyle(document.querySelector(".dlg-ring svg")).animationName'), reduced ? 'none' : 'dlg-spin');
      assert.equal(await run('document.querySelector("[data-step=loading]").dataset.state'), 'waiting');
      await check(width); await screenshot(`regeneration-${width}`);
      await release('POST /api/workout-plan/regenerate', true);
      await until(visible('#regen-retry'), 'regeneration failure');
      assert.equal(await run('document.querySelector(".wp-banner__title").textContent.startsWith("original")'), true);
      await click('#regen-retry'); await until(visible('#regen-go'), 'retry confirmation');
      hold('POST /api/workout-plan/regenerate'); await click('#regen-go');
      await until(visible('[data-step="replacement"][data-state="active"]'), 'retry pending');
      // Hold the following read too: a successful write is not the same as displaying its saved result.
      hold('GET /api/workout-plan');
      await release('POST /api/workout-plan/regenerate');
      await until(visible('[data-step="loading"][data-state="active"]'), 'saved-plan read pending');
      assert.equal(await run('document.querySelector("[data-step=replacement]").dataset.state'), 'done');
      await release('GET /api/workout-plan');
      await until('document.querySelector(".wp-banner__title")?.textContent.startsWith("replacement") && !document.querySelector(".modal")', 'regeneration acknowledged');
      assert.equal(calls.filter(x => x === 'POST /api/workout-plan/regenerate').length, beforeRegeneration + 2);

      await navigate('/pages/app/workout-schedule.html');
      await until(visible('#shorten-btn'), 'schedule ready');
      await click('#shorten-btn'); await until(visible('#short-preview'), 'shortening dialog');
      hold('POST /api/schedule/occurrences/session/shorten-preview');
      await click('#short-preview'); await busy('#short-preview', reduced);
      await check(width); await screenshot(`shorten-${width}`);
      await release('POST /api/schedule/occurrences/session/shorten-preview', true);
      await until('document.querySelector("#short-error")?.hidden === false', 'shortening error');
      assert.equal(await run('document.querySelector("#short-preview").getAttribute("aria-busy")'), 'false');
      assert.equal(await run('document.querySelector("#short-preview").disabled'), false);
      await click('#short-preview'); await until(visible('#short-confirm'), 'shortening preview');
      hold('PUT /api/schedule/occurrences/session/shortened');
      await click('#short-confirm'); await busy('#short-confirm', reduced);
      await release('PUT /api/schedule/occurrences/session/shortened');
      await until(visible('#restore-btn'), 'shortening saved');
      hold('POST /api/schedule/occurrences/session/restore-preview');
      await click('#restore-btn');
      await until(visible('.dlg-ring'), 'restore preview spinner');
      await release('POST /api/schedule/occurrences/session/restore-preview');
      await until(visible('#restore-confirm'), 'restore confirmation');
      hold('POST /api/schedule/occurrences/session/restore');
      await click('#restore-confirm'); await busy('#restore-confirm', reduced);
      await release('POST /api/schedule/occurrences/session/restore');
      await until(visible('#shorten-btn'), 'restore saved');

      shortened = true;
      await navigate('/pages/app/workout-plan.html?occurrence=session');
      await until(visible('#wp-shortened-tab'), 'saved shortened version');
      await click('#wp-shortened-tab');
      await until(visible('#wp-restore'), 'shortened workout visible');
      hold('POST /api/schedule/occurrences/session/restore-preview');
      await click('#wp-restore'); await until(visible('.dlg-ring'), 'plan restore preview spinner');
      await release('POST /api/schedule/occurrences/session/restore-preview');
      await until(visible('#wp-restore-confirm'), 'plan restore confirm');
      hold('POST /api/schedule/occurrences/session/restore');
      await click('#wp-restore-confirm'); await busy('#wp-restore-confirm', reduced);
      await release('POST /api/schedule/occurrences/session/restore', 409);
      await until('document.querySelector("#wp-restore-error")?.hidden === false', 'restore conflict');
      assert.equal(await run('document.querySelector("#wp-restore-confirm").disabled'), true);
      assert.equal(await run('document.querySelector("#wp-restore-confirm").getAttribute("aria-busy")'), 'false');
      shortened = false;

      emptyWorkout = true;
      await navigate('/pages/app/workout-plan.html');
      await until(visible('#wp-create'), 'generation form');
      assert.equal(await run('document.querySelectorAll(".plan-build__feature").length'), 4, 'Workout reference preview rows');
      assert.equal(await run('getComputedStyle(document.querySelector(".wp-bar")).display'), 'none', 'Empty-state layout must not reserve space for generated-plan tabs');
      await accessibleStatus('#wp-create-message');
      await check(width); await screenshot(`workout-empty-${width}`);
      hold('POST /api/workout-plan'); await click('#wp-create'); await busy('#wp-create', reduced);
      assert.equal(await run('document.querySelector(".plan-build").dataset.state'), 'loading');
      assert.equal(await run('document.querySelector(".plan-build [role=progressbar]").hasAttribute("aria-valuenow")'), false);
      assert.equal(await run('getComputedStyle(document.querySelector(".plan-build__skeleton")).animationName'), reduced ? 'none' : 'plan-build-shimmer');
      assert.equal(await run('getComputedStyle(document.querySelector(".plan-build__icon")).animationName'), reduced ? 'none' : 'plan-build-pulse');
      await check(width); await screenshot(`workout-loading-${width}`);
      await release('POST /api/workout-plan', true);
      await until('document.querySelector("#wp-create")?.disabled === false', 'workout generation failure');
      assert.equal(await run('document.querySelector("#wp-create").getAttribute("aria-busy")'), 'false');
      emptyWorkout = false;
      hold('POST /api/workout-plan'); await click('#wp-create'); await busy('#wp-create', reduced);
      await release('POST /api/workout-plan');
      await until(visible('#tab-day-one'), 'successful generation reload');
      await navigate('/pages/app/nutrition-plan.html');
      await until(visible('#generate'), 'nutrition generation form');
      assert.equal(await run('document.querySelectorAll(".plan-build__feature").length'), 3, 'Nutrition reference preview rows');
      await accessibleStatus('#generation-status');
      if (width === 1280) assert.equal(await run('getComputedStyle(document.querySelector(".plan-build--nutrition .plan-build__skeleton--short")).width'), '140px');
      await check(width); await screenshot(`nutrition-empty-${width}`);
      hold('POST /api/nutrition-plan'); await click('#generate'); await busy('#generate', reduced);
      assert.equal(await run('document.querySelector(".plan-build").dataset.state'), 'loading');
      assert.equal(await run('getComputedStyle(document.querySelector(".plan-build__skeleton")).animationName'), reduced ? 'none' : 'plan-build-shimmer');
      await check(width); await screenshot(`generation-${width}`);
      await release('POST /api/nutrition-plan', true);
      await until(visible('#retry'), 'nutrition generation failure');
      assert.equal(await run(visible('#pdf-btn')), false, 'Unavailable PDF export must stay unavailable');

      await run('localStorage.removeItem("kratos_workout_progress_real:motion-fixture:session")');
      await navigate('/pages/app/workout-session.html?day=session');
      await until(visible('#ws-go'), 'session ready');
      await run('globalThis.savedProgress=document.querySelector(".ws-bar span"); globalThis.savedHeader=document.querySelector(".ws-head")');
      await click('#ws-go');
      assert.equal(await run('savedProgress === document.querySelector(".ws-bar span")'), true, 'Progress node must survive set completion');
      assert.equal(await run('savedHeader === document.querySelector(".ws-head")'), true);
      assert.equal(await run('document.querySelector(".ws-bar").getAttribute("aria-valuenow")'), '50');
      assert.equal(await run('document.querySelector(".ws-bar span").style.width'), '50%');
      assert.equal(await run('getComputedStyle(document.querySelector(".ws-bar span")).transitionDuration'), reduced ? '0s' : '0.3s');
      await check(width); await screenshot(`session-${width}`);

      await navigate('/pages/app/community.html');
      await until(visible('#cm-launch') + ' && document.querySelector("#cm-feed").getAttribute("aria-busy") === "false"', 'community ready');
      await click('#cm-launch'); await until(visible('#pd-file'), 'post dialog');
      hold('POST /api/community/photos');
      await run(`(() => {const input=document.querySelector('#pd-file');const data=new DataTransfer();
        data.items.add(new File(['fixture'],'fixture.png',{type:'image/png'}));input.files=data.files;input.dispatchEvent(new Event('change'));})()`);
      await until(visible('.cm-drop__up .dlg-ring'), 'indeterminate upload');
      assert.equal(await run(visible('.cm-bar[aria-valuenow]')), false);
      assert.equal(await run('document.querySelector("#pd-go").disabled'), true);
      await check(width); await screenshot(`upload-${width}`);
      await release('POST /api/community/photos', true);
      await until('document.querySelector("#pd-error")?.hidden === false', 'upload failed');
      assert.equal(await run(visible('.cm-drop__up .dlg-ring')), false);
      hold('POST /api/community/photos');
      const attach = `(() => {const input=document.querySelector('#pd-file');const data=new DataTransfer();
        data.items.add(new File(['fixture'],'fixture.png',{type:'image/png'}));input.files=data.files;input.dispatchEvent(new Event('change'));})()`;
      await run(attach);
      await until(visible('.cm-drop__up .dlg-ring'), 'upload retry');
      await release('POST /api/community/photos');
      await until(visible('#pd-rm'), 'upload acknowledged');
      assert.equal(await run('document.querySelector("#pd-go").disabled'), false);
      await click('#pd-rm');
      hold('POST /api/community/photos'); await run(attach);
      await until(visible('.cm-drop__up .dlg-ring'), 'cancelable upload');
      await click('#pd-cancel-up');
      await until(visible('#pd-add'), 'upload cancelled');
      assert.equal(await run('document.querySelector("#pd-live").textContent'), 'Upload cancelled.');
      await release('POST /api/community/photos', true);
      // No upload or export feature is enabled by this test; it exercises the existing dialog only.

      await navigate('/index.html');
      await until('document.querySelectorAll("video").length > 0', 'landing videos');
      await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
      await until('[...document.querySelectorAll("video")].every(video => video.paused)', 'reduced landing videos');
      await run("document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pointerdown'))");
      assert.equal(await run('[...document.querySelectorAll("video")].every(video => video.paused && !video.autoplay)'), true);
      await navigate('/pages/auth/login.html');
      await until(visible('#login-submit'), 'login ready');
      await run('document.querySelector("#login-submit").classList.add("is-busy");document.querySelector("#google-btn").classList.add("is-busy")');
      for (const selector of ['#login-submit', '#google-btn']) {
        assert.equal(await run(`getComputedStyle(document.querySelector('${selector}'),'::before').animationName`), 'none');
      }
      await check(width);

      // The new panel must not bypass missing assessment, restriction validation, or saved revisions.
      emptyWorkout = true; assessmentAnswers = null;
      await navigate('/pages/app/workout-plan.html?state=missing');
      await until('document.querySelector("#wp-panel")?.textContent.includes("Save your assessment first")', 'missing assessment gate');
      assert.equal(await run(visible('#wp-create, .plan-build')), false);
      assessmentAnswers = {physicalLimitations: null};
      await navigate('/pages/app/workout-plan.html?state=restrictions');
      await until(visible('#wp-limitations'), 'restriction choices');
      const initialWrites = requests.filter(r => r.key === 'POST /api/workout-plan').length;
      await click('#wp-create');
      assert.equal(requests.filter(r => r.key === 'POST /api/workout-plan').length, initialWrites);
      assert.ok(await run('document.querySelector("#wp-create-message").textContent.includes("Choose no known restrictions")'));
      await click('input[name="none"]'); await click('input[value="avoid_floor"]');
      assert.equal(await run('document.querySelector("input[name=none]").checked'), false);
      assert.equal(await run('document.querySelectorAll("input[name=limit]:checked").length'), 1);
      await check(width); await screenshot(`workout-restrictions-${width}`);
      // Restore the motion preference after the auth/media tests.
      await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]});
      hold('PATCH /api/assessment/limitations'); hold('POST /api/workout-plan');
      await click('#wp-create');
      await until('document.querySelector("#wp-create-message").textContent.includes("Saving")', 'restriction save pending');
      assert.equal(await run('document.querySelector("#wp-limitations fieldset").disabled'), true);
      assert.equal(requests.filter(r => r.key === 'POST /api/workout-plan').length, initialWrites);
      await release('PATCH /api/assessment/limitations');
      await until('document.querySelector("#wp-create-message").textContent.includes("Building")', 'generation after saved restrictions');
      assert.deepEqual(JSON.parse(requests.findLast(r => r.key === 'PATCH /api/assessment/limitations').body),
        {physicalLimitations: ['avoid_floor'], expectedRevision: 7});
      await until('document.querySelector(".plan-build").dataset.state === "loading"', 'generation pending');
      await release('POST /api/workout-plan', 422);
      await until('document.querySelector("#wp-create")?.disabled === false', 'safe generation rejection');
      assert.equal(requests.findLast(r => r.key === 'POST /api/workout-plan').query, '?assessmentRevision=8');
      assert.equal(await run('document.querySelector(".plan-build [role=progressbar]").hidden'), true);
      assert.ok(await run('document.querySelector("#wp-create-message").textContent.includes("safely build")'));
      const restrictionSaves = requests.filter(r => r.key === 'PATCH /api/assessment/limitations').length;
      hold('POST /api/workout-plan'); await click('#wp-create'); await release('POST /api/workout-plan', 409);
      await until('document.querySelector("#wp-create")?.disabled === false', 'conflict feedback');
      assert.equal(requests.filter(r => r.key === 'PATCH /api/assessment/limitations').length, restrictionSaves);
      assert.equal(requests.findLast(r => r.key === 'POST /api/workout-plan').query, '?assessmentRevision=8');
      assert.ok(await run('document.querySelector("#wp-create-message").textContent.includes("assessment changed")'));

      emptyWorkout = false; workoutStatus = 'draft';
      await navigate('/pages/app/workout-plan.html?state=draft');
      await until('document.querySelector("#wp")?.textContent.includes("awaiting nutrition")', 'workout draft');
      assert.equal(await run(visible('.plan-build, #wp-create')), false);
      assert.equal(await run('document.querySelector("#regen-btn").disabled'), true);
      workoutStatus = 'active'; nutritionStatus = null;
      await navigate('/pages/app/nutrition-plan.html?state=create-draft');
      await until(visible('#generate'), 'nutrition empty again');
      hold('POST /api/nutrition-plan'); await click('#generate');
      nutritionStatus = 'draft'; await release('POST /api/nutrition-plan');
      await until('document.querySelector("#nutri")?.textContent.includes("awaiting workout")', 'acknowledged nutrition draft');
      assert.equal(await run(visible('.plan-build, #generate')), false);
      nutritionStatus = 'active';
      await navigate('/pages/app/nutrition-plan.html?state=active');
      await until('document.querySelector("#nutri-stats")?.textContent.includes("2,200")', 'active generated nutrition');
      assert.equal(await run(visible('.plan-build')), false);
      assert.equal(await run('getComputedStyle(document.querySelector(".nutri-header h1")).fontSize'), '28px');
      await check(width);

      const setupReadsStart = requests.length;
      for (const [nut, wo] of [['missing', 'missing'], ['draft', 'missing'], ['missing', 'draft'], ['draft', 'draft'], ['active', 'active']]) {
        scheduleGate = 'blocked'; prerequisiteFailure = null;
        nutritionStatus = nut === 'missing' ? null : nut;
        emptyWorkout = wo === 'missing'; workoutStatus = wo === 'missing' ? 'active' : wo;
        await navigate(`/pages/app/workout-schedule.html?setup=${nut}-${wo}`);
        await until(`document.querySelector('[data-plan=nutrition]')?.dataset.planState === '${nut}'
          && document.querySelector('[data-plan=workout]')?.dataset.planState === '${wo}'`, 'verified schedule prerequisites');
        const count = [nut, wo].filter(state => state !== 'missing').length;
        assert.equal(await run('document.querySelector(".plan-prerequisites__rail").getAttribute("aria-valuenow")'), String(count));
        assert.equal(await run('document.querySelector("#sch").getAttribute("aria-busy")'), 'false');
        assert.equal(await run('document.querySelector("#edit-btn").disabled'), true);
        assert.equal(await run(visible('#sch-week, #sch-next, #sch-rem, #sch-streak')), false);
        assert.equal(await run('document.querySelectorAll(".plan-build__feature").length'), 4);
        assert.equal(await run('getComputedStyle(document.querySelector(".plan-build__skeleton")).animationName'), 'none');
        assert.equal(await run('document.querySelector("[data-plan=nutrition] a").getAttribute("href")'), 'nutrition-plan.html');
        assert.equal(await run('document.querySelector("[data-plan=workout] a").getAttribute("href")'), 'workout-plan.html');
        if (count === 2) assert.ok(await run('document.querySelector("#sch-setup-title").textContent.includes("activation pending")'));
        await check(width); await screenshot(`schedule-${nut}-${wo}-${width}`);
      }
      for (const failure of ['workout503', 'workout409']) {
        prerequisiteFailure = failure; nutritionStatus = 'draft'; emptyWorkout = false; workoutStatus = 'active';
        await navigate(`/pages/app/workout-schedule.html?setup=${failure}`);
        await until('document.querySelector("[data-plan=workout]")?.dataset.planState === "unverifiable"', 'unverifiable plan');
        assert.equal(await run(visible('.plan-prerequisites__rail')), false);
        assert.equal(await run('document.querySelector("#edit-btn").disabled'), true);
        assert.equal(await run('document.querySelector("[data-plan=nutrition]").dataset.planState'),
          failure.endsWith('409') ? 'unverifiable' : 'draft');
        await check(width);
      }
      prerequisiteFailure = null; assessmentAnswers = null; scheduleGate = 'no-assessment';
      const missingAssessmentStart = requests.length;
      await navigate('/pages/app/workout-schedule.html?setup=no-assessment');
      await until('document.querySelector("#sch-setup-title")?.textContent === "Save your assessment first"', 'schedule assessment gate');
      assert.equal(requests.slice(missingAssessmentStart).some(request => /\/(?:nutrition|workout)-plan/.test(request.key)), false);
      assert.equal(await run('document.querySelector(".plan-build__actions a").getAttribute("href")'), '../onboarding/assessment.html');
      assert.ok(requests.slice(setupReadsStart).every(request => request.key.startsWith('GET ')), 'Blocked checks must never write');
      const planChecks = requests.slice(setupReadsStart).filter(request => /GET \/api\/(?:nutrition|workout)-plan$/.test(request.key));
      assert.ok(planChecks.length > 0 && planChecks.every(request => request.query === '?assessmentRevision=7'));
      assessmentAnswers = {physicalLimitations: []}; nutritionStatus = 'active'; emptyWorkout = false; workoutStatus = 'active';
      scheduleGate = 'blocked';
      hold('GET /api/schedule'); hold('GET /api/nutrition-plan');
      await click('#sch-check');
      assert.equal(await run('document.querySelector("#edit-btn").disabled'), true);
      await release('GET /api/schedule');
      await until('document.querySelector(".plan-build--schedule")?.dataset.state === "checking"', 'actual prerequisite read pending');
      assert.equal(await run(visible('.plan-prerequisites__rail')), false);
      await call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]});
      assert.equal(await run('getComputedStyle(document.querySelector(".plan-build__skeleton")).animationName'), reduced ? 'none' : 'plan-build-shimmer');
      await check(width); await screenshot(`schedule-checking-${width}`);
      await release('GET /api/nutrition-plan');
      await until('document.querySelector("#sch-setup-title")?.textContent.includes("activation pending")', 'both active but schedule remains blocked');
      const recoveryStart = requests.length;
      scheduleGate = null; await click('#sch-check');
      await until(visible('#week-title') + ' && !document.querySelector("#edit-btn").disabled', 'authoritative active schedule recovery');
      assert.equal(await run('document.activeElement.id'), 'week-title');
      assert.equal(await run(visible('.plan-build--schedule')), false);
      assert.equal(await run('getComputedStyle(document.querySelector(".sch-header h1")).fontSize'), '28px');
      assert.ok(requests.slice(recoveryStart).every(request => request.key === 'GET /api/schedule'), 'Active recovery must not read or write plans');
      scheduleGate = 'initialize';
      const initializationStart = requests.length;
      await navigate('/pages/app/workout-schedule.html?setup=initialize');
      await until(visible('#week-title'), 'existing initialization recovery');
      assert.deepEqual(requests.slice(initializationStart).filter(request => request.key.includes('/api/schedule')).map(request => request.key),
        ['GET /api/schedule', 'POST /api/schedule/initialize', 'GET /api/schedule']);
      await check(width);
      for (const failure of ['other-conflict', 'service-error']) {
        scheduleGate = failure;
        const failedReadStart = requests.length;
        await navigate(`/pages/app/workout-schedule.html?setup=${failure}`);
        await until(visible('#retry'), 'unrelated failure recovery');
        assert.equal(await run(visible('.plan-build--schedule, #sch-week')), false);
        assert.equal(await run('document.querySelector("#edit-btn").disabled'), true);
        assert.ok(requests.slice(failedReadStart).every(request => !/\/(?:nutrition|workout)-plan/.test(request.key)));
      }
      console.log(`${width}px (${reduced ? 'reduced' : 'normal'} motion): request stages, retry/failure, shortening/restore/conflict, generation, persistent tabs/progress, upload success/cancel, and media preferences passed.`);
    }
    assert.deepEqual(errors, []);
    console.log('No browser runtime exceptions. Screenshots: ' + output);
  } finally {
    for (const entry of holds.values()) entry.resolve?.(true);
    ws?.close(); chrome?.kill();
    server.closeAllConnections(); server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
