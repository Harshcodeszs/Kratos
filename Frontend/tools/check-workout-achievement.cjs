// Isolated browser fixtures: no production auth, APIs, storage or dependencies.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {readFile, mkdtemp, writeFile} = require('node:fs/promises');
const {createServer} = require('node:http');
const {once} = require('node:events');
const {setTimeout: wait} = require('node:timers/promises');
const path = require('node:path');
let base, chrome, ws;
const summary = {version:1,title:'Full Body',durationSeconds:2538,durationMinutes:42,
  exercisesDone:5,exercisesTotal:5,setsDone:15,setsTotal:15,streak:3};
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url,base);
    if (url.pathname === '/') {
      res.setHeader('Content-Type','text/html');
      return res.end(`<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/css/main.css"><link rel="stylesheet" href="/css/pages/workout-session.css">
        <body style="background:#161616;padding:16px"><button id="open">Share to Feed</button><button id="ordinary">Ordinary post</button><button id="community">Community new post</button>
        <div id="modal-root"></div><div id="published"></div><script type="module">
        import {openPostDialog} from '/js/features/post-dialog.js';
        import {workoutAchievementHtml} from '/js/components/workout-achievement.js';
        window.sample=${JSON.stringify(summary)};
        window.last=null;window.failPublish=false;window.failUpload=false;window.holdUpload=false;window.cancelled=false;
        document.querySelector('#open').onclick=()=>openPostDialog({trigger:document.querySelector('#open'),
          achievement:{logId:'fixture-log',summary:sample},onDone:result=>{
            const a={version:1,template:last.achievement.template,summary:sample,photo:last.achievement.photo};
            document.querySelector('#published').innerHTML=workoutAchievementHtml(a,last.photo?{src:last.photo.url}:null);
          }});
        document.querySelector('#ordinary').onclick=()=>openPostDialog({trigger:document.querySelector('#ordinary')});
        window.eligibleMode='normal';window.failMore=false;window.concurrentShared=false;window.listCalls=[];
        document.querySelector('#community').onclick=()=>openPostDialog({trigger:document.querySelector('#community'),
          allowAchievements:true,onDone:result=>{window.communityResult=result;
            if(result.publication?.state==='visible')location.hash='#post-'+encodeURIComponent(result.publication.postId);}});
        </script></body></html>`);
    }
    if (url.pathname === '/js/core/config.js') {
      res.setHeader('Content-Type','application/javascript'); return res.end('export const USE_MOCK=false;');
    }
    if (url.pathname === '/js/services/community.service.js') {
      res.setHeader('Content-Type','application/javascript');
      return res.end(`export async function uploadPhoto({signal}) {
        if(window.failUpload) throw Error('Upload failed');
        if(window.holdUpload) return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{
          window.cancelled=true;reject(new DOMException('Cancelled','AbortError'));
        }));
        return {id:'fixture-photo',url:location.origin+'/photo.svg'};
      }
      export async function createPost(options){window.last=options;if(window.failPublish)throw Error('Offline');
        return options.achievement?{publication:{state:'visible',postId:'fixture-post',created:true}}:{post:{id:'ordinary',text:options.text}};}
      export async function getEligibleWorkouts({cursor,signal}={}){
        window.listCalls.push(cursor||'first');
        if(window.eligibleMode==='hold')return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{
          window.listCancelled=true;reject(new DOMException('Cancelled','AbortError'));}));
        if(window.eligibleMode==='error'||cursor&&window.failMore)throw Error('Offline');
        if(window.eligibleMode==='empty')return {items:[],nextCursor:null};
        const legacy={...sample,title:'Historical workout',completedAt:'2025-12-01T10:00:00Z',timeZone:null,
          durationSeconds:null,exercisesDone:null,setsDone:null,streak:null};
        return {items:[{logId:cursor?'old-log':'fixture-log',summary:cursor?legacy:{...sample,completedAt:'2026-12-22T10:00:00Z',timeZone:'UTC'}}],
          nextCursor:cursor?null:'cursor-1'};
      }
      export async function getWorkoutAchievement(logId,{signal}={}){
        signal?.throwIfAborted();
        return {logId,summary:sample,publication:{state:window.concurrentShared?'visible':'unshared',postId:window.concurrentShared?'existing':null}};
      }
      export async function updatePost(){return {post:{id:'fixture'}};}`);
    }
    if (url.pathname === '/photo.svg') {
      res.setHeader('Content-Type','image/svg+xml');
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#61757b"/><circle cx="180" cy="280" r="150" fill="#d2b098"/><path d="M0 900L600 100V900Z" fill="#263e3e"/></svg>');
    }
    const filename = path.resolve('Frontend','.'+url.pathname);
    if (!filename.startsWith(path.resolve('Frontend')+path.sep)) throw Error('Outside root');
    res.setHeader('Content-Type',({'.js':'application/javascript','.css':'text/css','.png':'image/png'})[path.extname(filename)]||'text/plain');
    res.end(await readFile(filename));
  } catch {res.writeHead(404).end();}
});

(async()=>{
  const errors=[];
  try {
    server.listen(0,'127.0.0.1');await once(server,'listening');
    base=`http://127.0.0.1:${server.address().port}`;
    const output=await mkdtemp(path.join(process.env.LOCALAPPDATA,'Temp','opencode','kratos-achievement-'));
    chrome=spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
      ['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-port=0',
        `--user-data-dir=${path.join(output,'profile')}`,'about:blank']);
    const port=await new Promise((resolve,reject)=>{
      let text='';chrome.stderr.on('data',d=>{text+=d;const m=text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);if(m)resolve(m[1]);});
      chrome.once('error',reject);chrome.once('exit',()=>reject(Error(text)));
    });
    const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await once(ws,'open');
    let next=0;const pending=new Map();
    ws.addEventListener('message',({data})=>{
      const msg=JSON.parse(data);if(pending.has(msg.id)){pending.get(msg.id)(msg);pending.delete(msg.id);}
      if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails);
    });
    const call=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++next;pending.set(id,msg=>msg.error?reject(Error(JSON.stringify(msg.error))):resolve(msg.result));
      ws.send(JSON.stringify({id,method,params}));
    });
    const run=async expression=>{
      const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
      return result.result.value;
    };
    const until=async expression=>{
      for(let n=0;n<100;n++){if(await run(expression))return;await wait(20);}
      throw Error('Timed out: '+expression+' '+JSON.stringify(errors));
    };
    const click=selector=>run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const attach=()=>run(`(()=>{const input=document.querySelector('#wa-file'),dt=new DataTransfer();
      dt.items.add(new File(['fixture'],'fixture.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'));})()`);
    const screenshot=async name=>{
      await run(`Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))`);
      const shot=await call('Page.captureScreenshot',{format:'png'});
      await writeFile(path.join(output,name+'.png'),Buffer.from(shot.data,'base64'));
    };
    await call('Page.enable');await call('Runtime.enable');await call('Network.enable');
    await call('Network.setBlockedURLs',{urls:['https://*','http://127.0.0.1:8000/*','http://127.0.0.1:54321/*']});
    await call('Page.navigate',{url:base});
    await until(`!!document.querySelector('#open')?.onclick`);
    await click('#community');await until(`!!document.querySelector('[data-post-mode="achievement"]')`);
    await run(`document.querySelector('#pd-text').value='Regular draft';document.querySelector('#pd-text').dispatchEvent(new Event('input'));`);
    await click('[data-post-mode="achievement"]');
    await until(`!!document.querySelector('[data-workout="fixture-log"]')`);
    assert.match(await run(`document.querySelector('#wa-workouts').textContent`),/Full Body/);
    await screenshot('community-workout-selector-desktop');
    await click('[data-post-mode="regular"]');
    assert.equal(await run(`document.querySelector('#pd-text').value`),'Regular draft');
    await click('[data-post-mode="achievement"]');await until(`!!document.querySelector('[data-workout="fixture-log"]')`);
    await run('window.failMore=true');await click('#wa-more');
    await until(`!!document.querySelector('#wa-list-retry')`);
    assert.equal(await run(`!!document.querySelector('[data-workout="fixture-log"]')`),true);
    await run('window.failMore=false');await click('#wa-list-retry');
    await until(`!!document.querySelector('[data-workout="old-log"]')`);
    const historicalStats=await run(`document.querySelector('[data-workout="old-log"]').textContent`);
    assert.match(historicalStats,/2025/);
    assert.match(historicalStats,/5 planned/);
    assert.match(historicalStats,/15 planned/);
    assert.match(historicalStats,/Streak: Not recorded/);
    await click('[data-workout="fixture-log"]');await until(`!!document.querySelector('#wa-publish')`);
    await click('[data-template="min"]');await attach();await until(`!document.querySelector('#wa-photo-controls').hidden`);
    await run(`document.querySelector('#wa-caption').value='Achievement draft';document.querySelector('#wa-caption').dispatchEvent(new Event('input'));`);
    const sameShell=await run(`window.savedShell=document.querySelector('.modal');true`);
    await click('[data-post-mode="regular"]');
    assert.equal(await run(`document.querySelector('#pd-text').value`),'Regular draft');
    assert.equal(await run(`savedShell===document.querySelector('.modal')`),true);
    await click('[data-post-mode="achievement"]');
    assert.equal(await run(`document.querySelector('#wa-caption').value`),'Achievement draft');
    assert.equal(await run(`document.querySelector('[data-template="min"]').getAttribute('aria-pressed')`),'true');
    assert.equal(await run(`!document.querySelector('#wa-photo-controls').hidden`),true);
    await run('window.failPublish=true');await click('#wa-publish');
    await until(`!document.querySelector('#wa-error').hidden`);
    assert.equal(await run(`document.querySelector('#wa-caption').value`),'Achievement draft');
    await run('window.failPublish=false');await click('#wa-publish');
    await until(`location.hash==='#post-fixture-post'&&!document.querySelector('.modal')`);
    for(const mode of ['empty','error']){
      await run(`window.eligibleMode=${JSON.stringify(mode)}`);
      await click('#community');await click('[data-post-mode="achievement"]');
      await until(mode==='empty'?`!!document.querySelector('#wa-list-empty')`:`!!document.querySelector('#wa-list-retry')`);
      await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    }
    await run(`window.eligibleMode='normal';window.concurrentShared=true`);
    await click('#community');await click('[data-post-mode="achievement"]');
    await until(`!!document.querySelector('[data-workout="fixture-log"]')`);
    await click('[data-workout="fixture-log"]');
    await until(`!document.querySelector('[data-workout="fixture-log"]')`);
    assert.equal(await run(`!!document.querySelector('#wa-publish')`),false);
    assert.match(await run(`document.querySelector('#wa-list-status').textContent`),/already shared/);
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    await run(`window.eligibleMode='hold';window.concurrentShared=false;window.listCancelled=false`);
    await click('#community');await click('[data-post-mode="achievement"]');
    await until(`!!document.querySelector('#wa-list-loading')`);
    await click('[data-post-mode="regular"]');
    await until(`window.listCancelled`);
    assert.equal(await run(`!!document.querySelector('#pd-text')`),true);
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    await run(`window.eligibleMode='normal'`);
    await click('#community');
    await run(`(()=>{window.holdUpload=true;window.cancelled=false;
      const input=document.querySelector('#pd-file'),dt=new DataTransfer();
      dt.items.add(new File(['fixture'],'regular.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'));})()`);
    await until(`!!document.querySelector('#pd-cancel-up')`);
    await click('[data-post-mode="achievement"]');await until('window.cancelled');
    await until(`!!document.querySelector('[data-workout="fixture-log"]')`);
    await click('[data-workout="fixture-log"]');await until(`!!document.querySelector('#wa-publish')`);
    await run('window.cancelled=false');await attach();
    await until(`!document.querySelector('#wa-cancel-upload').hidden`);
    await click('[data-post-mode="regular"]');await until('window.cancelled');
    assert.equal(await run(`!!document.querySelector('#pd-text') && !document.querySelector('#wa-error')`),true,'Late upload must not affect another mode');
    await run(`(()=>{window.holdUpload=false;
      const input=document.querySelector('#pd-file'),dt=new DataTransfer();
      dt.items.add(new File(['fixture'],'regular.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'));})()`);
    await until(`!!document.querySelector('#pd-rm')`);
    await click('[data-post-mode="achievement"]');await click('[data-post-mode="regular"]');
    assert.equal(await run(`!!document.querySelector('#pd-rm')`),true,'Regular photo survives mode switch');
    await click('#pd-go');await until(`!document.querySelector('.modal')`);
    assert.equal(await run(`last.achievement===undefined && last.text==='Regular draft'`),true,'Ordinary posting remains ordinary');
    for(const [width,reduced] of [[1280,false],[390,false],[320,true]]){
      await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<700});
      await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:reduced?'reduce':'no-preference'}]});
      await click('#community');await click('[data-post-mode="achievement"]');
      await until(`!!document.querySelector('[data-workout="fixture-log"]')`);
      await click('#wa-more');await until(`!!document.querySelector('[data-workout="old-log"]')`);
      assert.equal(await run(`document.documentElement.scrollWidth<=${width}`),true,'Compact selector has no horizontal overflow');
      assert.ok(await run(`document.querySelector('.pc-picker').getBoundingClientRect().height<=window.innerHeight-24`),'Selector fits viewport');
      await screenshot(`community-selector-${width}`);
      await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
      for(const withPhoto of [false,true]){
        for(const template of ['perf','min','streak']){
          await click('#open');await until(`!!document.querySelector('#wa-publish')`);
          assert.equal(await run(`getComputedStyle(document.querySelector('#wa-caption')).backgroundColor`),'rgb(26, 26, 27)','Caption stays readable without community.css');
          await click(`[data-template="${template}"]`);
          if(withPhoto){
            await attach();await until(`!document.querySelector('#wa-photo-controls').hidden`);
            await run(`for(const [id,value] of [['wa-x',23],['wa-y',75],['wa-zoom',1.5]]){
              const input=document.getElementById(id);input.value=value;input.dispatchEvent(new Event('input'));}`);
          }
          assert.equal(await run(`document.documentElement.scrollWidth<=${width}`),true,'Horizontal overflow');
          assert.ok(await run(`(()=>{const r=document.querySelector('.wa-card').getBoundingClientRect();return Math.abs(r.height/r.width-1.25)<.001})()`),'4:5 card ratio');
          assert.equal(await run(`document.querySelector('[aria-pressed=true]').dataset.template`),template);
          await until(`document.querySelector('.wa-brand img').naturalWidth>0`);
          await screenshot(`${template}-${withPhoto?'photo':'plain'}-${width}`);
          await run(`document.querySelector('#wa-caption').value='A saved workout';document.querySelector('#wa-caption').dispatchEvent(new Event('input'));window.failPublish=true;`);
          await click('#wa-publish');await until(`!document.querySelector('#wa-error').hidden`);
          assert.equal(await run(`document.querySelector('#wa-caption').value`),'A saved workout');
          await run('window.failPublish=false');await click('#wa-publish');
          await until(`!document.querySelector('.wa-dialog')`);
          assert.equal(await run(`last.achievement.template`),template);
          assert.equal(await run(`document.querySelector('#published .wa-card').classList.contains('wa-card--${template}')`),true);
          if(withPhoto)assert.equal(await run(`document.querySelector('#published .wa-photo').style.objectPosition`),'23% 75%');
        }
      }
    }
    await click('#open');await attach();await until(`!document.querySelector('#wa-photo-controls').hidden`);
    const point=await run(`(()=>{const r=document.querySelector('#wa-preview').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+80}})()`);
    await call('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+20,y:point.y+10,button:'left',buttons:1});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x+20,y:point.y+10,button:'left',clickCount:1});
    assert.ok(await run(`Number(document.querySelector('#wa-x').value)<50`),'Dragging adjusts framing');
    await click('#wa-reset');
    assert.equal(await run(`document.querySelector('#wa-x').value`),'50');
    await run(`document.querySelector('#wa-x').focus()`);
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});
    await call('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight'});
    assert.equal(await run(`document.querySelector('#wa-x').value`),'51','Keyboard slider adjusts framing');
    await click('#wa-remove');
    assert.equal(await run(`document.querySelector('#wa-photo-controls').hidden`),true);
    await run('window.failUpload=true');await attach();
    await until(`!document.querySelector('#wa-error').hidden`);
    assert.equal(await run(`document.querySelector('#wa-publish').disabled`),false);
    await run('window.failUpload=false;window.holdUpload=true');await attach();
    await until(`!document.querySelector('#wa-cancel-upload').hidden`);
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    await until('window.cancelled && !document.querySelector(".wa-dialog")');
    assert.equal(await run(`document.activeElement.id`),'open');
    await click('#ordinary');await until(`!!document.querySelector('#pd-go')`);
    assert.equal(await run(`document.querySelector('#pd-go').disabled`),true);
    assert.equal(await run(`!!document.querySelector('#pd-file')`),true);
    await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
    assert.deepEqual(errors,[]);
    console.log('PASS: 18 template/photo/viewport combinations; framing/drag/reset/keyboard, publish retry, upload failure/cancel, focus return and ordinary composer. Captures: '+output);
  }finally{
    ws?.close();chrome?.kill();await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
