import { request } from './shared/api.js';
import { initPasswordFields } from './shared/password.js';
import { redirectToLogin, setFormBusy, showFeedback } from './shared/workspace.js';

initPasswordFields();

const token = new URLSearchParams(location.search).get('token');
if (location.search) history.replaceState(null, '', '/reset-password');
const form = document.getElementById('reset-form');
const submit = document.getElementById('reset-submit');
const feedback = document.getElementById('reset-feedback');
const status = document.getElementById('reset-status');
const restart = document.getElementById('reset-restart');

try {
  await request('/api/reset-password/verify', {
    method: 'POST',
    body: { token: token || '' },
  });
  form.hidden = false;
  status.hidden = true;
} catch (error) {
  status.hidden = true;
  showFeedback(feedback, error.message);
  restart.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const newPassword = document.getElementById('reset-new-password').value;
  if (newPassword !== document.getElementById('reset-confirm-password').value) {
    showFeedback(feedback, '兩次輸入的新密碼不一致。');
    return;
  }
  showFeedback(feedback, '');
  setFormBusy(form, submit, true, '重設密碼', '正在重設…');
  try {
    const data = await request('/api/reset-password', {
      method: 'POST',
      body: { token, newPassword },
    });
    form.reset();
    redirectToLogin({ message: data.message, success: true });
  } catch (error) {
    showFeedback(feedback, error.message);
    if (error.status === 400) restart.hidden = false;
  } finally {
    setFormBusy(form, submit, false, '重設密碼', '正在重設…');
  }
});
