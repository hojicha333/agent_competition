try {
  const theme = localStorage.getItem('siyuan-theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {}
