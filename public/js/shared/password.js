export const PASSWORD_MIN_LENGTH = 12;

export function passwordLengthHint(value) {
  const length = [...String(value ?? '')].length;
  return length >= PASSWORD_MIN_LENGTH
    ? `已符合 ${PASSWORD_MIN_LENGTH} 字元長度要求`
    : `已輸入 ${length} / ${PASSWORD_MIN_LENGTH} 字元`;
}

export function passwordLengthPercent(value) {
  const length = [...String(value ?? '')].length;
  return Math.min(100, Math.round((length / PASSWORD_MIN_LENGTH) * 100));
}

export function passwordToggleLabel(visible, label = '密碼') {
  return `${visible ? '隱藏' : '顯示'}${label}`;
}

export function initPasswordFields(root = document) {
  for (const field of root.querySelectorAll('.password-field')) {
    const input = field.querySelector('input');
    const button = field.querySelector('button');
    if (!input || !button) continue;

    const label = field.dataset.passwordLabel || '密碼';
    const hint = input.dataset.passwordHint
      ? input.ownerDocument.getElementById(input.dataset.passwordHint)
      : null;
    let meterTrack = null;
    let meterBar = null;
    if (hint) {
      meterTrack = input.ownerDocument.createElement('div');
      meterTrack.className = 'password-strength-track';
      meterTrack.setAttribute('aria-hidden', 'true');
      meterTrack.hidden = true;
      meterBar = input.ownerDocument.createElement('div');
      meterBar.className = 'password-strength-bar';
      meterTrack.append(meterBar);
      hint.insertAdjacentElement('afterend', meterTrack);
    }

    const syncHint = () => {
      if (!hint) return;
      const valid = [...input.value].length >= PASSWORD_MIN_LENGTH;
      hint.textContent = passwordLengthHint(input.value);
      hint.classList.toggle('is-valid', valid);
      if (meterTrack && meterBar) {
        meterTrack.hidden = false;
        meterBar.style.width = `${passwordLengthPercent(input.value)}%`;
      }
    };
    const syncToggle = () => {
      const visible = input.type === 'text';
      button.textContent = visible ? '隱藏' : '顯示';
      button.setAttribute('aria-pressed', String(visible));
      button.setAttribute('aria-label', passwordToggleLabel(visible, label));
    };

    button.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      syncToggle();
      input.focus();
    });
    input.addEventListener('input', syncHint);
    input.addEventListener('focus', syncHint);
    input.form?.addEventListener('reset', () => {
      input.type = 'password';
      if (hint) {
        hint.textContent = '';
        hint.classList.remove('is-valid');
      }
      if (meterTrack && meterBar) {
        meterTrack.hidden = true;
        meterBar.style.width = '0%';
      }
      syncToggle();
    });

    syncToggle();
    if (input.value) syncHint();
  }
}
