const KEY='kratos_session';
export const getSession=()=>JSON.parse(localStorage.getItem(KEY)||'null');
export const setSession=s=>localStorage.setItem(KEY,JSON.stringify(s));
export const clearSession=()=>localStorage.removeItem(KEY);
export function requireAuth(){ if(!getSession()) location.href='../auth/login.html'; }
export function requireAdmin(){ const s=getSession(); if(!s||s.role!=='admin') location.href='../auth/login.html'; }
