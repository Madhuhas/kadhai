// Apply the saved theme, text size and animation setting before first paint to avoid a flash.
// Loaded as a plain (blocking) script from the page head; it is a file of its own so the page
// needs no inline script.
try {
  const root = document.documentElement;
  const saved = localStorage.getItem('kadhai.theme');
  if (saved) root.dataset.theme = saved;
  const size = Number(localStorage.getItem('kadhai.textSize'));
  if (size >= 0.8 && size <= 1.5) root.style.setProperty('--t-scale', String(size));
  if (localStorage.getItem('kadhai.motion') === 'off') root.dataset.motion = 'off';
} catch {
  // No storage (a private window): the defaults are fine.
}
