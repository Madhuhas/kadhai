/**
 * resume.html for the Job hunt kit: a fixed page, written by Kadhai and never by a model, that shows a
 * resume kept as Markdown as a printable, single-column page. The agents only ever write the Markdown
 * (about a third of the tokens of styled HTML); the look costs nothing per resume.
 *
 * It reads ?f=<path to a .md file in this folder> (resume.md when there is none) from its own origin, so
 * it works in Kadhai's browser tab or any local web server, not from file://. Text is escaped before the
 * few Markdown marks are turned into tags.
 */
export const RESUME_VIEWER = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Resume</title>
<style>
  @page { size: auto; margin: 0.5in; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #e9e9e9; color: #1d1d1d; font: 10.5pt/1.38 "Segoe UI", Calibri, Arial, sans-serif; }
  .bar { display: flex; gap: 8px; align-items: center; padding: 8px 12px; background: #333; color: #eee; font-size: 13px; }
  .bar input { flex: 1; min-width: 0; padding: 4px 6px; font: inherit; }
  .bar button { font: inherit; padding: 4px 10px; cursor: pointer; }
  main { max-width: 8.5in; margin: 16px auto; padding: 0.5in; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.2); }
  h1 { margin: 0 0 2px; font-size: 20pt; letter-spacing: .5px; color: #233d5c; }
  h1 + p { margin: 0 0 8px; color: #444; }
  h2 { margin: 12px 0 4px; padding-bottom: 2px; border-bottom: 1.5px solid #3d5a80; font-size: 11.5pt; text-transform: uppercase; letter-spacing: 1px; color: #3d5a80; }
  h3 { display: flex; justify-content: space-between; gap: 12px; margin: 8px 0 2px; font-size: 10.5pt; }
  h3 span { font-weight: normal; color: #555; white-space: nowrap; }
  p { margin: 2px 0; }
  ul { margin: 2px 0 4px; padding-left: 18px; }
  li { margin: 1px 0; }
  a { color: inherit; }
  .msg { color: #a33; }
  @media print { body { background: #fff; } .bar { display: none; } main { margin: 0; padding: 0; max-width: none; box-shadow: none; } }
</style>
</head>
<body>
<div class="bar"><label for="f">File</label><input id="f" aria-label="Markdown file to show"><button id="go" type="button">Show</button><button id="print" type="button">Save as PDF</button></div>
<main id="page"></main>
<script>
(() => {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = (s) => esc(s)
    .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\\*([^*]+)\\*/g, '$1<em>$2</em>')
    .replace(/\\[([^\\]]+)\\]\\(((?:https?:|mailto:)[^)\\s]+)\\)/g, '<a href="$2">$1</a>');
  function render(md) {
    const out = [];
    let list = false;
    const close = () => { if (list) { out.push('</ul>'); list = false; } };
    for (const raw of md.replace(/<!--[\\s\\S]*?-->/g, '').split(/\\r?\\n/)) {
      const line = raw.trimEnd();
      if (/^\\s*[-*] /.test(line)) {
        if (!list) { out.push('<ul>'); list = true; }
        out.push('<li>' + inline(line.replace(/^\\s*[-*] /, '')) + '</li>');
        continue;
      }
      close();
      if (!line.trim()) continue;
      const head = /^(#{1,3}) (.*)$/.exec(line);
      if (!head) { out.push('<p>' + inline(line) + '</p>'); continue; }
      const level = head[1].length;
      if (level === 3) {
        // "### Title, Company | Jan 2024 - Present": the part after the last " | " sits on the right.
        const at = head[2].lastIndexOf(' | ');
        out.push(at < 0 ? '<h3>' + inline(head[2]) + '</h3>' : '<h3><b>' + inline(head[2].slice(0, at)) + '</b><span>' + inline(head[2].slice(at + 3)) + '</span></h3>');
      } else out.push('<h' + level + '>' + inline(head[2]) + '</h' + level + '>');
    }
    close();
    return out.join('\\n');
  }
  const page = document.getElementById('page');
  const box = document.getElementById('f');
  async function show(file) {
    // Only a .md file of this folder: no address, no way up and out.
    if (!/^[\\w ./-]+\\.md$/i.test(file) || file.split('/').includes('..')) { page.innerHTML = '<p class="msg">Give the path of a .md file in this folder, like output/Acme_Developer_2026-12-02/resume.md</p>'; return; }
    try {
      const res = await fetch(encodeURI(file), { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status === 404 ? file + ' is not there yet' : 'error ' + res.status);
      const md = await res.text();
      page.innerHTML = render(md);
      const name = /^# (.+)$/m.exec(md);
      document.title = (name ? name[1] + ' - ' : '') + file.split('/').slice(-2).join(' ');
    } catch (err) {
      page.innerHTML = '<p class="msg">' + esc(location.protocol === 'file:' ? 'Open this page in Kadhai\\'s browser tab: a page opened from the disk cannot read files.' : String(err.message)) + '</p>';
    }
  }
  box.value = new URLSearchParams(location.search).get('f') || 'resume.md';
  document.getElementById('go').onclick = () => { history.replaceState(null, '', '?f=' + encodeURIComponent(box.value)); show(box.value); };
  box.onkeydown = (e) => { if (e.key === 'Enter') document.getElementById('go').click(); };
  document.getElementById('print').onclick = () => print();
  show(box.value);
})();
</script>
</body>
</html>
`;
