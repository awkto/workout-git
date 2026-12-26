'use strict';
/* Diary tab: thoughts and feelings on a day. #words in the text are tags. Loaded after app.js. */

let dyEdit = null, dyTag = '';
const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const tagged = s => esc(s).replace(/(^|[^\w&])#(\w[\w-]*)/g, (_, a, t) => `${a}<button type="button" class="tag" data-tag="${t.toLowerCase()}">#${t}</button>`);

function renderDiary() {
  const all = S.diary || [], count = {};
  for (const x of all) for (const t of x.tags) count[t] = (count[t] || 0) + 1;
  if (dyTag && !count[dyTag]) dyTag = '';
  const L = all.filter(x => !dyTag || x.tags.includes(dyTag)), box = $('#diaryList');
  if (box.contains(document.activeElement) && document.activeElement.matches('textarea')) return;   // don't wipe what is being typed
  $('#diaryTags').innerHTML = Object.entries(count).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20)
    .map(([t, n]) => `<button type="button" class="tag" data-tag="${t}" aria-pressed="${t === dyTag}">#${t} ${n}</button>`).join('');
  let day = '';
  box.innerHTML = L.map(x => {
    const ses = [...new Set(S.entries.filter(e => e.day === x.day && e.session).map(e => e.session))];
    const head = x.day === day ? '' : `<h3>${dow(x.day)} ${short(x.day)}<small>${esc(ses.join(', '))}</small></h3>`; day = x.day;
    return head + (dyEdit === x.uid ? `<form class="card dyform" data-id="${x.uid}"><div class="row"><label>Date <input type="date" name="day" value="${x.day}" required></label><label>Time <input type="time" name="time" value="${x.time}"></label></div>
        <textarea name="text" aria-label="Diary entry" required>${esc(x.text)}</textarea><div class="row"><button class="primary" type="submit">Save</button><button type="button" data-cancel>Cancel</button><span class="spacer"></span><button type="button" class="danger" data-del="${x.uid}">Delete</button></div></form>`
      : `<div class="card dy"><p>${tagged(x.text)}</p><div class="dymeta"><span>${[x.time, x.author === 'me' ? '' : esc(x.author)].filter(Boolean).join(', ')}</span><button type="button" class="link" data-edit="${x.uid}">Edit</button></div></div>`);
  }).join('') || '<p class="muted">Nothing written yet.</p>';
}

document.addEventListener('DOMContentLoaded', () => {
  const sec = $('#tab-diary'), f = $('#diaryNew');
  f.day.value = iso(new Date());
  sec.addEventListener('submit', async ev => {
    ev.preventDefault();
    const t = ev.target, b = Object.fromEntries(new FormData(t)), id = t.dataset.id;
    if (!b.text.trim()) return toast('Write something first');
    try {
      if (id) { const old = S.diary.find(x => x.uid === id); await api('PUT', '/api/diary/' + id, { ...b, author: old.author }); dyEdit = null; }
      else { await api('PUT', '/api/diary/d' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), { ...b, time: b.day === iso(new Date()) ? nowHM() : '' }); t.reset(); f.day.value = iso(new Date()); }
      document.activeElement.blur(); await load(); toast('Saved');
    } catch (err) { toast(err.message); }
  });
  sec.addEventListener('click', async ev => {
    const d = ev.target.dataset;
    if (d.tag != null) { dyTag = dyTag === d.tag ? '' : d.tag; renderDiary(); }
    else if (d.edit) { dyEdit = d.edit; renderDiary(); }
    else if ('cancel' in d) { dyEdit = null; renderDiary(); }
    else if (d.del && confirm('Delete this diary entry?')) { try { await api('DELETE', '/api/diary/' + d.del); dyEdit = null; document.activeElement.blur(); await load(); } catch (err) { toast(err.message); } }
  });
});
