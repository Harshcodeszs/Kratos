import {API_BASE,USE_MOCK} from './config.js';
import {getAccessToken, clearSession} from './auth.js';

// Error codes the pages understand (err.code). The server should send {code, message} in the JSON body of a failed response.
// If it only sends an HTTP status, the rules below pick the code from the status and the path (a fallback, so the server can add `code` later).
// TODO: backend: send `code` in every error body and delete the fallback rules.
const CODE_RULES = [
  [401, /^\/auth\/login/, 'INVALID_CREDENTIALS'],
  [409, /^\/auth\/signup/, 'EMAIL_TAKEN'],
  [409, /^\/me($|\?)/, 'EMAIL_TAKEN'],
  [403, /^\/me\/password/, 'WRONG_PASSWORD'],
  [422, /^\/me\/password/, 'WEAK_PASSWORD'],
  [400, /^\/auth\/reset-password/, 'TOKEN_INVALID'],
  [410, /^\/auth\/reset-password/, 'TOKEN_INVALID'],
  [409, /^\/auth\/reset-password/, 'REUSED_PASSWORD'],
  [422, /^\/auth\/reset-password/, 'WEAK_PASSWORD'],
  [422, /^\/auth\/signup/, 'WEAK_PASSWORD'],
];

export async function api(path,opts={}){
  if(USE_MOCK) throw new Error('Mock mode: use the service mock branch');
  const token = await getAccessToken();
  if (!token) throw Object.assign(new Error('Please log in'), {code:'UNAUTHORIZED',status:401});
  const isForm=typeof FormData!=='undefined'&&opts.body instanceof FormData; // FormData: let the browser set the multipart header
  const {headers,...rest}=opts;
  let r;
  try{
    r=await fetch(API_BASE+path,{...rest,headers:{...(isForm?{}:{'Content-Type':'application/json'}),...headers,Authorization:`Bearer ${token}`}});
  }catch(err){
    if(err?.name==='AbortError') throw err; // a cancelled upload is not an error to show
    throw Object.assign(new Error('Network error'),{code:'NETWORK'});
  }
  if(!r.ok){
    if(r.status===401) clearSession();
    const body=await r.json().catch(()=>({}));
    const detail=body.detail&&typeof body.detail==='object'?body.detail:null;
    const code=body.code??detail?.code??CODE_RULES.find(([status,re])=>status===r.status&&re.test(path))?.[2]??'REQUEST_FAILED';
    throw Object.assign(new Error(
  body.message ??
  detail?.message ??
  (typeof body.detail === 'string' ? body.detail : 'Request failed')
), {
      code, status:r.status, fields:detail?.fields
    });
  }
  return r.status===204?null:r.json();
}
