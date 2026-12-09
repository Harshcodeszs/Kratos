// Owner: set only your Supabase project URL and PUBLISHABLE key here, or
// provide globalThis.KRATOS_CONFIG before loading a page module.
// Never place a secret/service-role key in browser code.
const PUBLIC_PROJECT_URL='https://bbbgzhcykzcmzkhwabmk.supabase.co';
const PUBLIC_PUBLISHABLE_KEY='sb_publishable_lGlEmT3ZWjFsqPPIrVMAYQ_faX66T7U';
export const SUPABASE_URL=globalThis.KRATOS_CONFIG?.SUPABASE_URL || PUBLIC_PROJECT_URL;
export const SUPABASE_PUBLISHABLE_KEY=globalThis.KRATOS_CONFIG?.SUPABASE_PUBLISHABLE_KEY || PUBLIC_PUBLISHABLE_KEY;
const IS_LOCAL = ['localhost', '127.0.0.1'].includes(window.location.hostname);

export const API_BASE = globalThis.KRATOS_CONFIG?.API_BASE ||
  (IS_LOCAL
    ? 'http://127.0.0.1:8000/api'
    : 'https://kratos-backend-qiev.onrender.com/api');
export const USE_MOCK=false;
