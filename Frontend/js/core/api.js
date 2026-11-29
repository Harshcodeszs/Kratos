import {API_BASE,USE_MOCK} from './config.js';
export async function api(path,opts={}){
  if(USE_MOCK) throw new Error('Mock mode: use the service mock branch');
  const r=await fetch(API_BASE+path,{headers:{'Content-Type':'application/json'},credentials:'include',...opts});
  if(!r.ok) throw new Error((await r.json().catch(()=>({}))).message||'Request failed');
  return r.json();
}
