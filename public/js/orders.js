import { initWorkspace, roleDetails } from './shared/workspace.js';

const user = await initWorkspace('orders');
if (user) {
  document.getElementById('page-description').textContent = roleDetails[user.role].description;
  document.getElementById('orders-description').textContent = roleDetails[user.role].orders;
}
