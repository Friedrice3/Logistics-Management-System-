import { request } from './shared/api.js';
import { setFormBusy, showFeedback } from './shared/workspace.js';

const form = document.getElementById('forgot-form');
const submit = document.getElementById('forgot-submit');
const feedback = document.getElementById('forgot-feedback');
let waitingUntil = 0;

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled || Date.now() < waitingUntil) return;
  showFeedback(feedback, '');
  setFormBusy(form, submit, true, '寄送重設連結', '正在申請…');
  try {
    const data = await request('/api/forgot-password', {
      method: 'POST',
      body: { email: document.getElementById('recovery-email').value.trim() },
    });
    showFeedback(feedback, data.message, true);
    waitingUntil = Date.now() + 60000;
  } catch (error) {
    showFeedback(feedback, error.message);
    if (error.status === 429) waitingUntil = Date.now() + 60000;
  } finally {
    setFormBusy(form, submit, false, '寄送重設連結', '正在申請…');
    updateCooldown();
  }
});

function updateCooldown() {
  const seconds = Math.ceil((waitingUntil - Date.now()) / 1000);
  submit.disabled = seconds > 0;
  submit.textContent = seconds > 0 ? `${seconds} 秒後可重新申請` : '寄送重設連結';
  if (seconds > 0) setTimeout(updateCooldown, 1000);
}
