function selectTab(drawer, selected, focus = false) {
  for (const tab of drawer.querySelectorAll('[role="tab"]')) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
  }
  drawer.querySelector('.dialog-body').scrollTop = 0;
  const panels = drawer.querySelector('.order-modal-panels');
  if (panels) panels.scrollTop = 0;
  if (focus) selected.focus();
}

export function initDrawers() {
  for (const drawer of document.querySelectorAll('dialog.drawer')) {
    drawer.addEventListener('close', () => {
      document.documentElement.classList.toggle(
        'drawer-open',
        Boolean(document.querySelector('dialog.drawer[open]')),
      );
    });
    drawer.addEventListener('click', (event) => {
      if (event.target !== drawer) return;
      const bounds = drawer.getBoundingClientRect();
      if (
        event.clientX >= bounds.left &&
        event.clientX <= bounds.right &&
        event.clientY >= bounds.top &&
        event.clientY <= bounds.bottom
      ) {
        return;
      }
      // Reuse the Escape handler so a pending submission can prevent dismissal.
      if (drawer.dispatchEvent(new Event('cancel', { cancelable: true }))) drawer.close();
    });

    const tabs = [...drawer.querySelectorAll('[role="tab"]')];
    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener('click', () => selectTab(drawer, tab));
      tab.addEventListener('keydown', (event) => {
        const positions = {
          ArrowRight: (index + 1) % tabs.length,
          ArrowLeft: (index - 1 + tabs.length) % tabs.length,
          Home: 0,
          End: tabs.length - 1,
        };
        if (!(event.key in positions)) return;
        event.preventDefault();
        selectTab(drawer, tabs[positions[event.key]], true);
      });
    }
  }
}

export function openDrawer(drawer) {
  const firstTab = drawer.querySelector('[role="tab"]');
  if (firstTab) selectTab(drawer, firstTab);
  drawer.showModal();
  drawer.querySelector('.dialog-body').scrollTop = 0;
  document.documentElement.classList.add('drawer-open');
}
