'use strict';
/* First-time setup and the "Saving" dialog */
const SETUP_LINK = Store.readSetupLink();   // before nav.js puts its own route in the address
const tokenUrl = repo => 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
  name: 'workout app', description: 'Lets the workout app save to ' + (repo || 'my data repo'), contents: 'write', expires_in: '365', ...(repo?.includes('/') ? { target_name: repo.split('/')[0] } : {}) });

let setupTo = null;   // 'github' or 'server', as chosen in the form
const toServer = () => (setupTo || (Store.info().mode === 'server' || !Store.cfg().repo && Store.cfg().server ? 'server' : 'github')) === 'server';
function setupForm() {
  const pick = window.APP_CONFIG?.repo ? '' : `<div class="row" id="setupTo">${[['github', 'GitHub'], ['server', 'My server']].map(([k, t]) => `<button type="button" data-to="${k}" class="${toServer() === (k === 'server') ? 'primary' : ''}" aria-pressed="${toServer() === (k === 'server')}">${t}</button>`).join('')}</div>`;
  return `<div id="setupBox">${pick}${toServer() ? serverForm() : githubForm()}</div>`;
}
const serverForm = () => `<form id="connect">
    <label>Address <input name="server" type="url" value="${esc(Store.cfg().server || '')}" placeholder="https://workout.example.com" required autocapitalize="none" autocorrect="off" spellcheck="false"></label>
    <label>Key <input name="token" type="password" required autocomplete="off"></label>
    <p class="muted small">The server shows its setup link when you start it; opening that link fills this in. The key stays on this device.</p>
    <div class="err" id="connectErr" hidden></div>
    <button class="primary">Connect</button>
  </form>`;
function githubForm() {
  const c = Store.cfg(), fixed = !!window.APP_CONFIG?.repo;
  const guess = c.repo || (location.hostname.endsWith('.github.io') ? `${location.hostname.split('.')[0]}/workout-data` : '');
  return `<form id="connect">
    ${fixed ? '' : `<p>1. <a href="https://github.com/new?${new URLSearchParams({ name: 'workout-data', visibility: 'private' })}" target="_blank" rel="noopener">Make a <b>private</b> repo</a> for your data, for example <code>workout-data</code>.</p>`}
    <label>Data repo <input name="repo" value="${esc(guess)}" placeholder="yourname/workout-data" ${fixed ? 'readonly' : ''} required autocapitalize="none" autocorrect="off" spellcheck="false"></label>
    <p>${fixed ? '1' : '2'}. <a id="tokenLink" href="${esc(tokenUrl(guess))}" target="_blank" rel="noopener">Make a token</a>. Choose <b>Only select repositories</b> and pick that repo. Under Permissions, <b>Contents</b> must be <b>Read and write</b>.</p>
    <label>Token <input name="token" type="password" placeholder="github_pat_…" required autocomplete="off"></label>
    <p class="muted small">The token stays on this device and is only sent to GitHub. Anyone who has it can read and change that repo.</p>
    <div class="err" id="connectErr" hidden></div>
    <button class="primary">Connect</button>
  </form>`;
}
function openDialog(html) {
  const d = $('#dialog');
  d.innerHTML = html;
  if (!d.open) d.showModal();
}
function showWelcome() {
  openDialog(`<h2>Welcome</h2><p>Your workouts are saved in your own private GitHub repo${window.APP_CONFIG?.repo ? '' : ' or on your own server'}. Set this up once per phone.</p>
    ${setupForm()}<hr><button id="tryIt">Try it first, without either</button><p class="muted small">Saved only in this browser until you connect.</p>`);
}
function showSaving() {
  const i = Store.info();
  if (!i.mode) return showWelcome();
  const line = i.mode === 'local' ? 'Saved only in this browser. Connect GitHub or your own server to keep it safe and use it on other devices; what you logged comes along.'
    : i.state === 'error' ? `<span class="bad">${esc(i.message)}</span>` : i.state === 'offline' ? esc(i.message)
      : i.pending ? `${i.pending} change${i.pending > 1 ? 's' : ''} waiting to be sent.` : `Everything is saved on ${i.place}.`;
  openDialog(`<h2>Saving</h2><p>${line}</p>
    ${i.mode === 'local' ? setupForm() : `<p class="muted small">${i.mode === 'server' ? `Server: ${esc(i.server)}` : `Data repo: <a href="https://github.com/${esc(i.repo)}" target="_blank" rel="noopener">${esc(i.repo)}</a>`}</p>
    <div class="row"><button id="syncNow" class="primary">Sync now</button><button id="linkCopy">Copy link for another phone</button><a href="phone.html">Phone app</a></div>
    <p class="muted small">That link contains the key to your data: send it only to yourself or the person this app is for.</p>
    <details ${i.state === 'error' ? 'open' : ''}><summary>Change where it is saved</summary>${setupForm()}</details>
    <details><summary>Sign out on this device</summary><p>Removes the data and key from this browser. What is saved on ${i.place} is not touched.</p><button id="signOut" class="danger">Sign out</button></details>`}
    <div class="row"><span class="spacer"></span><button id="dlgClose">Close</button></div>`);
}
function renderStatus() {
  const i = Store.info(), b = $('#sync');
  const [cls, txt] = !i.mode ? ['bad', 'Set up'] : i.mode === 'local' ? ['wait', 'This device only'] : i.state === 'error' ? ['bad', 'Not saved'] : i.state === 'offline' ? ['wait', i.pending ? `Offline · ${i.pending}` : 'Offline']
    : i.pending || i.state === 'saving' ? ['wait', 'Saving…'] : ['ok', 'Saved'];
  b.className = cls; b.textContent = txt;
}

document.addEventListener('DOMContentLoaded', () => {
  const dlg = $('#dialog'), name = window.APP_CONFIG?.name || 'workout';
  $('h1').textContent = name; document.title = name;
  $('#sync').onclick = showSaving;
  dlg.addEventListener('cancel', ev => { if (!Store.info().mode) ev.preventDefault(); });
  dlg.addEventListener('input', ev => { if (ev.target.name === 'repo') { const a = $('#tokenLink', dlg); if (a) a.href = tokenUrl(ev.target.value.trim()); } });
  dlg.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, btn = $('button', f), err = $('#connectErr', f);
    btn.disabled = true; btn.textContent = 'Connecting…'; err.hidden = true;
    try { await Store.connect(f.server ? { server: f.server.value, token: f.token.value } : { repo: f.repo.value, token: f.token.value }); dlg.close(); await load(); toast('Connected'); }
    catch (e) { err.textContent = e.message; err.hidden = false; }
    btn.disabled = false; btn.textContent = 'Connect';
  });
  dlg.addEventListener('click', async ev => {
    const id = ev.target.id;
    if (ev.target.dataset.to) { setupTo = ev.target.dataset.to; $('#setupBox').outerHTML = setupForm(); }
    else if (id === 'dlgClose') dlg.close();
    else if (id === 'tryIt') { try { await Store.tryLocally(); dlg.close(); await load(); } catch { toast("Couldn't load the starter plan"); } }
    else if (id === 'syncNow') { ev.target.disabled = true; await Store.sync(); showSaving(); }
    else if (id === 'linkCopy') { try { await navigator.clipboard.writeText(Store.setupLink()); toast('Link copied'); } catch { prompt('Copy this link:', Store.setupLink()); } }
    else if (id === 'signOut') {
      const n = Store.info().pending;
      if (confirm(n ? `${n} changes were not sent yet and will be lost. Sign out?` : 'Sign out on this device?')) { Store.disconnect(); location.reload(); }
    }
  });

  let stale = false;
  const busy = () => dlg.open || tab === 'plan' || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  const refresh = () => { if (stale && !busy()) { stale = false; load().catch(e => toast(e.message)); } };
  Store.onChange(kind => {
    renderStatus();
    if (kind === 'data') { stale = true; refresh(); }   // never redraw under someone who is typing
    if (kind.dropped) toast(`${kind.dropped.length} change${kind.dropped.length > 1 ? 's' : ''} no longer fit the saved data and were skipped`);
  });
  document.addEventListener('focusout', () => setTimeout(refresh, 300));
  dlg.addEventListener('close', () => setTimeout(refresh, 0));
  document.addEventListener('click', ev => { if (ev.target.closest('nav')) setTimeout(refresh, 0); });

  const link = SETUP_LINK;
  renderStatus();
  if (link) {
    setupTo = link.server ? 'server' : 'github'; showWelcome();
    const f = $('#connect'); if (link.server) f.server.value = link.server; else f.repo.value = link.repo || ''; f.token.value = link.token || '';
    f.requestSubmit();
  } else if (!Store.info().mode) showWelcome();
  else Store.sync();
});
