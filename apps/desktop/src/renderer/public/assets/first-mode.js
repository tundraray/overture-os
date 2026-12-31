// Puts the mode that next-themes saved and the colour theme the window saved on the page before its first frame.
{
  const mode = localStorage.getItem('theme');

  const dark =
    mode === 'dark' ||
    (mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);

  document.documentElement.classList.add(dark ? 'dark' : 'light');
  const theme = localStorage.getItem('aos_window_theme');
  if (theme !== null) document.documentElement.dataset.theme = theme;
}
