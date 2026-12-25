/* Browser back/forward: the tab and the workout screen are mirrored in the URL hash
   (#/plan, #/workout, #/workout/3, #/workout/summary), one history entry per screen change. */
let navPopping = false, navReady = false, navExited = null;

function routeNow() {
  if (tab !== 'today') return '#/' + tab;
  const x = sessGet();
  if (!x || x.done) return '#/today';
  return x.view === 'summary' ? '#/workout/summary' : x.view === 'plan' ? '#/workout' : '#/workout/' + x.idx;
}

function syncRoute() {
  if (!navReady) return;
  const r = routeNow();
  if (location.hash === r) return;
  if (navPopping || !location.hash) history.replaceState(null, '', r);
  else history.pushState(null, '', r);
}

function applyRoute() {
  const m = location.hash.match(/^#\/(\w+)(?:\/(\w+))?/);
  if (!m) return;
  const [, t, sub] = m;
  navPopping = true;
  try {
    if (t !== 'workout') {
      if (t === 'today') {
        const x = sessGet();
        if (x && !x.done) {   // back out of a workout to the landing; forward brings it back
          navExited = x; finishRest(); sessSet(null); addOpen = false; editI = null; extraFor = null; startRest(0);
        }
      }
      if ($('#tab-' + t)) showTab(t);
    } else {
      let x = sessGet();
      if ((!x || x.done) && navExited && navExited.day === today()) { x = navExited; x.done = false; }
      navExited = null;
      if (x) {
        if (sub === 'summary') x.view = 'summary';
        else if (sub != null && /^\d+$/.test(sub)) { x.view = 'ex'; x.idx = Math.min(+sub, Math.max(0, sessItems(x).length - 1)); }
        else x.view = 'plan';
        editI = null; extraFor = null; addOpen = false;
        sessSet(x);
      }
      showTab('today');
    }
    renderAll();
  } finally { navPopping = false; }
  syncRoute();   // the hash may not be reachable (no workout running): settle on what is shown
}

window.addEventListener('popstate', applyRoute);
document.addEventListener('DOMContentLoaded', () => {
  // runs after app.js has shown the saved tab: a URL with a route wins over it
  // and the workout screens need the plan, so wait for the first load
  const start = Date.now();
  (function ready() {
    if (!S.summary && Date.now() - start < 15000) return setTimeout(ready, 50);
    navReady = true;
    if (location.hash.startsWith('#/')) applyRoute(); else syncRoute();
  })();
});
