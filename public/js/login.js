import { request } from './shared/api.js';
import { cacheWorkspaceUser, clearWorkspaceCache, showFeedback } from './shared/workspace.js';

const form = document.getElementById('login-form');
const username = document.getElementById('account');
const password = document.getElementById('password');
const toggle = document.getElementById('toggle-password');
const feedback = document.getElementById('login-error');
const submit = document.getElementById('login-submit');
const label = document.getElementById('login-submit-label');
let interacting = false;

const legacyRoutes = {
  '#register': '/register',
  '#orders': '/orders',
  '#profile': '/profile',
  '#security': '/password',
  '#login': '/login',
};
const legacyRoute = legacyRoutes[location.hash];
const redirecting = legacyRoute && legacyRoute !== location.pathname;
if (redirecting) {
  location.replace(legacyRoute);
} else {
  if (location.hash) history.replaceState(null, '', '/login');
  try {
    const saved = JSON.parse(sessionStorage.getItem('parcel-login-feedback') || 'null');
    sessionStorage.removeItem('parcel-login-feedback');
    if (saved) {
      username.value = saved.username || '';
      showFeedback(feedback, saved.message || '', Boolean(saved.success));
    }
  } catch {
    // Feedback is optional; the login form is already visible and usable.
  }
}

function setBusy(busy) {
  for (const control of form.elements) control.disabled = busy;
  form.setAttribute('aria-busy', String(busy));
  label.textContent = busy ? '登入中…' : '登入工作台';
}

form.addEventListener('input', () => {
  interacting = true;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  interacting = true;

  const credentials = { username: username.value.trim(), password: password.value };
  showFeedback(feedback, '');
  setBusy(true);
  try {
    const { user } = await request('/api/login', { method: 'POST', body: credentials });
    cacheWorkspaceUser(user);
    password.value = '';
    location.assign('/orders');
  } catch (error) {
    showFeedback(feedback, error.message);
  } finally {
    setBusy(false);
  }
});

toggle.addEventListener('click', () => {
  const visible = password.type === 'password';
  password.type = visible ? 'text' : 'password';
  toggle.textContent = visible ? '隱藏' : '顯示';
  toggle.setAttribute('aria-pressed', String(visible));
});

// Do not block the form or interrupt a login already in progress.
if (!redirecting) {
  request('/api/me')
    .then(({ user }) => {
      if (interacting) return;
      cacheWorkspaceUser(user);
      location.replace('/orders');
    })
    .catch((error) => {
      if (interacting) return;
      if (error.status === 401) clearWorkspaceCache();
      else showFeedback(feedback, error.message);
    });
}
