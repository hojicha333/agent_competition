export function mountWorkspace() {
  const $ = id => document.getElementById(id);
  const panels = { assistant: $('assistantView'), plans: $('plansView'), audit: $('auditView'), schedule: $('scheduleView') };
  const heading = $('workspaceTitle');
  const sidebar = $('sidebar');
  const menu = $('openSidebar');
  const mobile = matchMedia('(max-width: 760px), (max-width: 950px) and (pointer: coarse)');
  const navigation = $('workspaceNav').querySelectorAll('[data-view]');
  let role = 'teacher';
  let view = 'assistant';
  let drawerOpen = false;

  function setDrawer(open) {
    drawerOpen = mobile.matches && open;
    const workspace = $('workspace');
    const close = $('closeSidebar');
    sidebar.classList.toggle('is-open', drawerOpen);
    menu.setAttribute('aria-expanded', String(drawerOpen));
    if (drawerOpen) {
      sidebar.inert = false;
      close.focus();
      workspace.inert = true;
    } else {
      workspace.inert = false;
      if (mobile.matches && sidebar.contains(document.activeElement)) menu.focus();
      sidebar.inert = mobile.matches;
    }
    $('sidebarBackdrop').hidden = !drawerOpen;
  }

  function updateHeading() {
    const titles = { assistant: 'AI 助手', plans: '培养方案', audit: role === 'student' ? '个人自查' : '学业审查', schedule: '学期课表' };
    heading.textContent = titles[view];
    $('auditNav').textContent = titles.audit;
  }

  function openView(next) {
    if (next !== view) {
      view = next;
      for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== view;
      for (const button of navigation) {
        if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
      $('workspaceMain').scrollTop = 0;
      updateHeading();
    }
    setDrawer(false);
    heading.focus({ preventScroll: true });
  }

  for (const button of document.querySelectorAll('[data-view]')) {
    button.addEventListener('click', () => openView(button.dataset.view));
  }
  menu.addEventListener('click', () => setDrawer(true));
  $('closeSidebar').addEventListener('click', () => setDrawer(false));
  $('sidebarBackdrop').addEventListener('click', () => setDrawer(false));
  mobile.addEventListener('change', () => setDrawer(false));
  sidebar.addEventListener('keydown', event => {
    if (!drawerOpen) return;
    if (event.key === 'Escape') {
      setDrawer(false);
    } else if (event.key === 'Tab') {
      const buttons = [...sidebar.querySelectorAll('button:not(:disabled)')].filter(button => button.getClientRects().length);
      if (event.shiftKey && event.target === buttons[0]) {
        event.preventDefault();
        buttons.at(-1).focus();
      } else if (!event.shiftKey && event.target === buttons.at(-1)) {
        event.preventDefault();
        buttons[0].focus();
      }
    }
  });

  $('loginOpen').addEventListener('click', () => $('loginDialog').showModal());
  $('settingsOpen').addEventListener('click', () => $('settingsDialog').showModal());
  for (const button of document.querySelectorAll('[data-close-dialog]')) {
    button.addEventListener('click', () => button.closest('dialog').close());
  }
  setDrawer(false);
  return {
    openAssistant: () => openView('assistant'), openAudit: () => openView('audit'),
    setRole(value) {
      role = value;
      $('scheduleNav').hidden = role !== 'student';
      if (role !== 'student' && view === 'schedule') openView('audit');
      updateHeading();
    },
  };
}
