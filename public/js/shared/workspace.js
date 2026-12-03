import { ApiError, request } from './api.js';
import { initDrawers } from './drawers.js';

const sidebarMarkup = `
        <div class="brand" aria-label="Parcel">
          <span class="logo" aria-hidden="true">P</span>
          <span>parcel<span class="brand-dot">.</span></span>
        </div>
        <nav aria-label="主要導覽">
          <p class="nav-label">工作台</p>
          <div class="nav-links">
            <a class="nav-item" href="/orders" data-page="orders">
              <svg
                class="icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <path d="m12 3 9 5-9 5-9-5 9-5Z" />
                <path d="M3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5" />
              </svg>
              <span>訂單管理</span>
            </a>
            <a class="nav-item" href="/routes" data-page="routes" data-driver-only hidden>
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6ZM9 3v15M15 6v15" /></svg>
              <span>配送路線 (Beta)</span>
            </a>
            <a class="nav-item" href="/drivers" data-page="drivers" data-admin-only hidden>
              <svg
                class="icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <circle cx="9" cy="7" r="4" />
                <path d="M2 21v-2a7 7 0 0 1 14 0v2M20 8v8M16 12h8" />
              </svg>
              <span>送貨員名單</span>
            </a>
            <a class="nav-item" href="/admins" data-page="admins" data-admin-only hidden>
              <svg
                class="icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <path d="M12 3 4 7v6c0 5 3.4 7.8 8 9 4.6-1.2 8-4 8-9V7l-8-4Z" />
                <path d="m9.5 12 1.8 1.8 3.7-3.8" />
              </svg>
              <span>管理員名單</span>
            </a>
            <a class="nav-item" href="/profile" data-page="profile">
              <svg
                class="icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21v-2a8 8 0 0 1 16 0v2" />
              </svg>
              <span>個人資料</span>
            </a>
            <a class="nav-item" href="/password" data-page="password">
              <svg
                class="icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <rect x="5" y="10" width="14" height="11" rx="2" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
              </svg>
              <span>修改密碼</span>
            </a>
          </div>
        </nav>
        <div class="profile">
          <span id="avatar" class="avatar" aria-hidden="true"></span>
          <div class="profile-text">
            <strong id="user-name"></strong>
            <small id="user-role"></small>
          </div>
          <button id="logout" class="logout" type="button">登出</button>
        </div>
      `;

export const roleDetails = {
  1: {
    label: '客戶',
    description: '在這裡查看你的物流服務。',
    orders: '查看及搜尋自己的訂單資料與配送進度。',
  },
  2: {
    label: '送貨員',
    description: '在這裡管理你的配送工作。',
    orders: '查看獲指派的訂單，開始配送及確認送達。',
  },
  3: {
    label: '管理員',
    description: '在這裡管理物流訂單與配送安排。',
    orders: '建立訂單、指派送貨員及查看全部訂單狀態。',
  },
};

let currentUser = null;
let notificationTimer;
let lastVerifiedAt = 0;
let verificationPromise = null;
let userRevision = 0;
let workspaceReady = false;
let onUserChanged = () => {};

// Discard account display data cached before the lms -> lms2 switch.
const USER_CACHE_KEY = 'parcel-workspace-view-lms2';
const VERIFY_INTERVAL = 60 * 1000;
const MAX_VIEW_AGE = 5 * 60 * 1000;

export function clearWorkspaceCache() {
  userRevision += 1;
  lastVerifiedAt = 0;
  try {
    sessionStorage.removeItem(USER_CACHE_KEY);
  } catch {
    // The app still works when browser storage is disabled.
  }
}

// This is display data only, never a token or proof of permission.
export function cacheWorkspaceUser(user) {
  lastVerifiedAt = Date.now();
  userRevision += 1;
  try {
    sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify({ user, verifiedAt: lastVerifiedAt }));
  } catch {
    // Fall back to fetching the account on the next page.
  }
}

function readWorkspaceCache() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(USER_CACHE_KEY) || 'null');
    const age = Date.now() - cached?.verifiedAt;
    if (
      cached &&
      typeof cached.user?.name === 'string' &&
      roleDetails[cached.user.role] &&
      age >= 0 &&
      age < MAX_VIEW_AGE
    )
      return cached;
  } catch {
    // Invalid display data is discarded.
  }
  clearWorkspaceCache();
  return null;
}

export function showFeedback(element, message, success = false) {
  element.textContent = message;
  element.classList.toggle('is-success', success);
  if (message && !success) element.focus();
}

export function setFormBusy(form, button, busy, normalLabel, busyLabel) {
  for (const control of form.elements) {
    control.disabled = busy;
  }
  form.setAttribute('aria-busy', String(busy));
  button.textContent = busy ? busyLabel : normalLabel;
}

export function redirectToLogin({ message = '', username = '', success = false } = {}) {
  clearWorkspaceCache();
  currentUser = null;
  try {
    sessionStorage.setItem('parcel-login-feedback', JSON.stringify({ message, username, success }));
  } catch {
    // Login remains usable if browser storage is unavailable.
  }
  location.replace('/login');
}

export function notify(message) {
  const element = document.getElementById('notification');
  clearTimeout(notificationTimer);
  element.textContent = message;
  element.hidden = false;
  notificationTimer = setTimeout(() => {
    element.hidden = true;
    element.textContent = '';
  }, 5000);
}

function renderWorkspaceUser(user) {
  const role = roleDetails[user.role];
  if (!role) throw new ApiError('帳戶角色無效，請聯絡管理員。');

  currentUser = user;
  document.getElementById('user-name').textContent = user.name;
  document.getElementById('user-role').textContent = role.label;
  document.getElementById('avatar').textContent = Array.from(user.name)[0] || '';
  document.getElementById('logout').disabled = false;
  document.getElementById('sidebar').classList.toggle('has-admin-links', user.role === 3);
  for (const link of document.querySelectorAll('[data-admin-only]')) {
    link.hidden = user.role !== 3;
  }
  for (const link of document.querySelectorAll('[data-driver-only]')) {
    link.hidden = user.role !== 2;
  }
  if (!workspaceReady) {
    workspaceReady = true;
    for (const control of document.querySelectorAll('[data-workspace-locked="true"]')) {
      control.disabled = false;
      delete control.dataset.workspaceLocked;
    }
  }
  document.getElementById('session-notice').hidden = true;
  onUserChanged(user);
}

export function updateWorkspaceUser(user) {
  renderWorkspaceUser(user);
  cacheWorkspaceUser(user);
}

function verifySession(force = false) {
  if (verificationPromise) return verificationPromise;
  if (!force && currentUser && Date.now() - lastVerifiedAt < VERIFY_INTERVAL) {
    return Promise.resolve(currentUser);
  }

  const revision = userRevision;
  verificationPromise = request('/api/me')
    .then(({ user }) => {
      // A profile save may already have returned newer data.
      if (revision === userRevision) updateWorkspaceUser(user);
      return currentUser;
    })
    .finally(() => {
      verificationPromise = null;
    });
  return verificationPromise;
}

function handleSessionError(error) {
  if (error.status === 401) {
    redirectToLogin({ message: '登入已過期，請重新登入。' });
  } else if (currentUser) {
    notify(error.message);
  } else {
    const notice = document.getElementById('session-notice');
    notice.textContent = error.message + ' 請重新整理後再試。';
    notice.hidden = false;
  }
}

export async function initWorkspace(page, options = {}) {
  initDrawers();
  onUserChanged = options.onUserChanged || (() => {});
  document.getElementById('sidebar').innerHTML = sidebarMarkup;

  for (const link of document.querySelectorAll('[data-page]')) {
    const active = link.dataset.page === page;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  const logout = document.getElementById('logout');
  logout.disabled = true;
  logout.addEventListener('click', async () => {
    if (logout.disabled) return;
    logout.disabled = true;
    logout.textContent = '登出中…';
    try {
      await request('/api/logout', { method: 'POST', body: {} });
      redirectToLogin();
    } catch (error) {
      notify(error.message);
      logout.disabled = false;
      logout.textContent = '登出';
    }
  });

  window.addEventListener('focus', async () => {
    if (!currentUser || logout.disabled) return;
    try {
      await verifySession();
    } catch (error) {
      handleSessionError(error);
    }
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) verifySession(true).catch(handleSessionError);
  });

  const cached = readWorkspaceCache();
  if (cached) {
    lastVerifiedAt = cached.verifiedAt;
    renderWorkspaceUser(cached.user);
    verifySession().catch(handleSessionError);
    return cached.user;
  }

  // First visit: show the page shell and load only its account fields.
  for (const control of document.querySelectorAll(
    '#workspace form input, #workspace form select, #workspace form button',
  )) {
    if (!control.disabled) {
      control.disabled = true;
      control.dataset.workspaceLocked = 'true';
    }
  }
  const notice = document.getElementById('session-notice');
  notice.textContent = '正在載入帳戶資料…';
  notice.hidden = false;
  try {
    return await verifySession(true);
  } catch (error) {
    handleSessionError(error);
  }
  return null;
}
