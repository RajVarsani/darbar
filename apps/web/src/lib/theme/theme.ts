// light and dark follow the system; one palette (neutral blue). No in-app appearance menu.
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');

function apply() {
  root.dataset.theme = system.matches ? 'dark' : 'light';
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.append(meta); }
  meta.content = getComputedStyle(root).getPropertyValue('--bg-canvas').trim();
}
apply();
system.addEventListener('change', apply);
