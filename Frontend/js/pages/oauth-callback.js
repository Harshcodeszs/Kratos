import {completeGoogleLogin} from '../services/auth.service.js';

const status = document.querySelector('#oauth-status');
const retry = document.querySelector('#oauth-retry');

async function handleCallback() {
  const params = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.slice(1));
  const code = params.get('code');
  const error = params.get('error') || fragment.get('error');

  history.replaceState(null, '', location.pathname);

  try {
    if (error || !code) {
      throw new Error('Google authentication was cancelled or failed.');
    }

    const result = await completeGoogleLogin(code);
    location.replace(result.redirect);

  } catch {
    sessionStorage.removeItem('kratos_google_pkce');

    document.querySelector('h1').textContent = 'Sign-in unsuccessful';
    status.textContent = 'Unable to sign in with Google. Please try again.';
    retry.hidden = false;
  }
}

handleCallback();