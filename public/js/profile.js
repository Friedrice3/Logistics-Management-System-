import { request } from './shared/api.js';
import {
  initWorkspace,
  notify,
  redirectToLogin,
  setFormBusy,
  showFeedback,
  updateWorkspaceUser,
} from './shared/workspace.js';

const form = document.getElementById('profile-form');
const submit = document.getElementById('profile-submit');
const feedback = document.getElementById('profile-feedback');
let editing = false;
form.addEventListener('input', () => {
  editing = true;
});

function fillProfile(user) {
  const profile = {
    username: user.name,
    familyName: user.familyName,
    givenName: user.givenName,
    email: user.email,
    phone: user.phone,
    location: user.location,
  };
  for (const [name, value] of Object.entries(profile)) {
    form.elements.namedItem(name).value = value || '';
  }
}

await initWorkspace('profile', {
  onUserChanged(user) {
    if (!editing) fillProfile(user);
  },
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;

  const data = Object.fromEntries(new FormData(form));
  showFeedback(feedback, '');
  setFormBusy(form, submit, true, '儲存個人資料', '儲存中…');

  try {
    const { user: updated } = await request('/api/me/profile', { method: 'POST', body: data });
    updateWorkspaceUser(updated);
    fillProfile(updated);
    editing = false;
    showFeedback(feedback, '');
    notify('個人資料已儲存。');
  } catch (error) {
    if (error.status === 401) redirectToLogin({ message: error.message });
    else showFeedback(feedback, error.message);
  } finally {
    setFormBusy(form, submit, false, '儲存個人資料', '儲存中…');
  }
});
