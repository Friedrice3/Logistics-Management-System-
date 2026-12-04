import { request } from './shared/api.js';
import { initPasswordFields } from './shared/password.js';
import {
  cacheWorkspaceUser,
  clearWorkspaceCache,
  redirectToLogin,
  setFormBusy,
  showFeedback,
} from './shared/workspace.js';

initPasswordFields();

const form = document.getElementById('register-form');
const submit = document.getElementById('register-submit');
const feedback = document.getElementById('register-error');
let interacting = false;

form.addEventListener('input', () => {
  interacting = true;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  interacting = true;

  const data = Object.fromEntries(new FormData(form));
  if (data.password !== data.confirmPassword) {
    showFeedback(feedback, '兩次輸入的密碼不一致。');
    return;
  }
  delete data.confirmPassword;
  showFeedback(feedback, '');
  setFormBusy(form, submit, true, '建立客戶帳戶', '建立中…');

  try {
    const { user } = await request('/api/register', { method: 'POST', body: data });
    form.reset();
    redirectToLogin({
      message: '註冊成功，請使用登入名稱及密碼登入。',
      username: user.name,
      success: true,
    });
  } catch (error) {
    showFeedback(feedback, error.message);
  } finally {
    setFormBusy(form, submit, false, '建立客戶帳戶', '建立中…');
  }
});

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
