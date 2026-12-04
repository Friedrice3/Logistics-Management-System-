import { request } from './shared/api.js';
import { initPasswordFields } from './shared/password.js';
import { initWorkspace, redirectToLogin, setFormBusy, showFeedback } from './shared/workspace.js';

initPasswordFields();

const form = document.getElementById('password-form');
const submit = document.getElementById('password-submit');
const feedback = document.getElementById('password-feedback');
const user = await initWorkspace('password');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled || !user) return;

  const data = Object.fromEntries(new FormData(form));
  if (data.newPassword !== data.confirmPassword) {
    showFeedback(feedback, '兩次輸入的新密碼不一致。');
    return;
  }
  delete data.confirmPassword;
  showFeedback(feedback, '');
  setFormBusy(form, submit, true, '更新密碼', '更新中…');

  try {
    await request('/api/me/password', { method: 'POST', body: data });
    form.reset();
    redirectToLogin({
      message: '密碼已更新，請使用新密碼重新登入。',
      username: user.name,
      success: true,
    });
  } catch (error) {
    if (error.status === 401) redirectToLogin({ message: error.message });
    else showFeedback(feedback, error.message);
  } finally {
    setFormBusy(form, submit, false, '更新密碼', '更新中…');
  }
});
