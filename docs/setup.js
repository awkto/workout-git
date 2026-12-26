'use strict';
/* First-time setup and the "Saving" dialog */
const SETUP_LINK = Store.readSetupLink();   // before nav.js puts its own route in the address
const tokenUrl = repo => 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
  name: 'workout app', description: 'Lets the workout app save to ' + (repo || 'my data repo'), contents: 'write', expires_in: '365', ...(repo?.includes('/') ? { target_name: repo.split('/')[0] } : {}) });

function setupForm() {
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
  openDialog(`<h2>Welcome</h2><p>Your workouts are saved in your own private GitHub repo. Set this up once per phone.</p>
    ${setupForm()}<hr><button id="tryIt">Try it first, without GitHub</button><p class="muted small">Saved only in this browser until you connect.</p>`);
}
function showSaving() {
  const i = Store.info();
  if (!i.mode) return showWelcome();
  const line = i.mode === 'local' ? 'Saved only in this browser. Connect GitHub to keep it safe and use it on other devices; what you logged comes along.'
    : i.state === 'error' ? `<span class="bad">${esc(i.message)}</span>` : i.state === 'offline' ? esc(i.message)
      : i.pending ? `${i.pending} change${i.pending > 1 ? 's' : ''} waiting to be sent.` : 'Everything is saved on GitHub.';
  openDialog(`<h2>Saving</h2><p>${line}</p>
    ${i.mode === 'local' ? setupForm() : `<p class="muted small">Data repo: <a href="https://github.com/${esc(i.repo)}" target="_blank" rel="noopener">${esc(i.repo)}</a></p>
    <div class="row"><button id="syncNow" class="primary">Sync now</button><button id="linkCopy">Copy link for another phone</button><a href="phone.html">Phone app</a></div>
    <p class="muted small">That link contains the token: send it only to yourself or the person this app is for.</p>
    <details ${i.state === 'error' ? 'open' : ''}><summary>Change the token or repo</summary>${setupForm()}</details>
    <details><summary>Sign out on this device</summary><p>Removes the data and token from this browser. Your repo is not touched.</p><button id="signOut" class="danger">Sign out</button></details>`}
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
    try { await Store.connect({ repo: f.repo.value, token: f.token.value }); dlg.close(); await load(); toast('Connected'); }
    catch (e) { err.textContent = e.message; err.hidden = false; }
    btn.disabled = false; btn.textContent = 'Connect';
  });
  dlg.addEventListener('click', async ev => {
    const id = ev.target.id;
    if (id === 'dlgClose') dlg.close();
    else if (id === 'tryIt') { try { await Store.tryLocally(); dlg.close(); await load(); } catch { toast("Couldn't load the starter plan"); } }
    else if (id === 'syncNow') { ev.target.disabled = true; await Store.sync(); showSaving(); }
    else if (id === 'linkCopy') { try { await navigator.clipboard.writeText(Store.setupLink()); toast('Link copied'); } catch { prompt('Copy this link:', Store.setupLink()); } }
    else if (id === 'signOut') {
      const n = Store.info().pending;
      if (confirm(n ? `${n} changes were not sent to GitHub yet and will be lost. Sign out?` : 'Sign out on this device?')) { Store.disconnect(); location.reload(); }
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
    showWelcome();
    const f = $('#connect'); f.repo.value = link.repo || ''; f.token.value = link.token || '';
    f.requestSubmit();
  } else if (!Store.info().mode) showWelcome();
  else Store.sync();
});
