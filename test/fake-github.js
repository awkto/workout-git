/* A tiny in-memory GitHub: just the calls the app makes. */
const crypto = require('crypto');
module.exports = function fakeGitHub({ isPrivate = true, files = {}, empty = false } = {}) {
  const blobs = {}, commits = {}, sha = s => crypto.createHash('sha1').update(s).digest('hex');
  let live = null, head = null, fail = null, n = 0; const log = [];
  const blob = s => { const h = sha(`blob ${Buffer.byteLength(s)}\0${s}`); blobs[h] = s; return h; };
  function commit(tree, parent, message) { const h = sha('c' + ++n + message); commits[h] = { tree, parent, message }; return h; }
  const trees = {};
  if (!empty) head = commit(Object.fromEntries(Object.entries({ 'README.md': 'x', ...files }).map(([p, s]) => [p, blob(s)])), null, 'init');
  const isAncestor = (a, b) => { for (let c = b; c; c = commits[c].parent) if (c === a) return true; return false; };
  const api = {
    log, fail: f => { fail = f; }, get head() { return head; }, commits, get private() { return isPrivate; },
    live: () => live && { text: blobs[commits[live].tree['live.md']], files: Object.keys(commits[live].tree), parent: commits[live].parent },
    liveText: () => live && blobs[commits[live].tree['live.json']], liveLog() { const out = []; for (let c = live; c; c = commits[c].parent) out.push(commits[c].message); return out; }, liveHas: h => isAncestor(h, live),
    editLive(s, message = 'gpt') { live = commit({ ...(live ? commits[live].tree : {}), 'live.json': blob(s) }, live, message); return live; },
    read: p => head && blobs[commits[head].tree[p]] !== undefined ? blobs[commits[head].tree[p]] : null,
    edit(p, s, message = 'edit') { head = commit({ ...commits[head].tree, [p]: blob(s) }, head, message); },
    messages() { const out = []; for (let c = head; c; c = commits[c].parent) out.push(commits[c].message); return out; },
    handle(method, path, body) {
      const j = (status, o) => ({ status, body: o }), p = path.replace(/^\/repos\/[^/]+\/[^/?]+/, '');
      let m;
      if (p === '') return j(200, { private: isPrivate });
      if (method === 'GET' && p.startsWith('/git/ref/heads/')) return !head ? j(409, { message: 'Git Repository is empty.' }) : p.endsWith('/main') ? j(200, { object: { sha: head } }) : p.endsWith('/live') && live ? j(200, { object: { sha: live } }) : j(404, {});
      if (method === 'GET' && (m = p.match(/^\/contents\/(\w+)\?ref=(\w+)$/))) {
        const l = Object.entries(commits[m[2]].tree).filter(([f]) => f.startsWith(m[1] + '/')).map(([f, s]) => ({ name: f.slice(m[1].length + 1), sha: s }));
        return l.length ? j(200, l) : j(404, {});
      }
      if (method === 'GET' && (m = p.match(/^\/git\/blobs\/(\w+)$/))) return j(200, { content: Buffer.from(blobs[m[1]]).toString('base64').replace(/.{60}/g, '$&\n') });
      if (method === 'POST' && p === '/git/blobs') return j(201, { sha: blob(body.content) });
      if (method === 'GET' && (m = p.match(/^\/git\/commits\/(\w+)$/))) return j(200, { message: commits[m[1]].message, tree: { sha: 't' + m[1] } });
      if (method === 'GET' && (m = p.match(/^\/git\/trees\/(\w+)(\?recursive=1)?$/))) return j(200, { tree: Object.entries(commits[m[1]].tree).map(([path, sha]) => ({ path, sha, type: 'blob' })) });
      if (method === 'POST' && p === '/git/trees') { const t = body.base_tree ? { ...commits[body.base_tree.slice(1)].tree } : {}; for (const f of body.tree) if (f.sha === null) delete t[f.path]; else t[f.path] = blob(f.content); const h = sha('t' + ++n); trees[h] = t; return j(201, { sha: h }); }
      if (method === 'POST' && p === '/git/commits') return j(201, { sha: commit(trees[body.tree], body.parents[0] ?? null, body.message) });
      if (method === 'PATCH' && p.endsWith('/live')) { if (!live) return j(422, { message: 'Reference does not exist' }); if (!body.force && commits[body.sha].parent !== live) return j(422, { message: 'Update is not a fast forward' }); live = body.sha; return j(200, {}); }
      if (method === 'POST' && p === '/git/refs') { if (live) return j(422, { message: 'Reference already exists' }); live = body.sha; return j(201, {}); }
      if (method === 'PATCH') { if (commits[body.sha].parent !== head) return j(422, { message: 'Update is not a fast forward' }); head = body.sha; return j(200, {}); }
      if (method === 'PUT' && (m = p.match(/^\/contents\/(.+)$/))) { const t = head ? commits[head].tree : {}; head = commit({ ...t, [m[1]]: blob(Buffer.from(body.content, 'base64').toString()) }, head, body.message); return j(201, {}); }
      if (method === 'GET' && (m = p.match(/^\/compare\/(\w+)\.\.\.(\w+)$/))) return !commits[m[1]] ? j(404, {}) : j(200, { status: m[1] === m[2] ? 'identical' : isAncestor(m[1], m[2]) ? 'ahead' : isAncestor(m[2], m[1]) ? 'behind' : 'diverged' });
      return j(500, { message: 'fake: ' + method + ' ' + path });
    },
    async fetch(url, o = {}) {
      const u = String(url).replace('https://api.github.com', ''), method = o.method || 'GET', body = o.body ? JSON.parse(o.body) : null;
      log.push(method + ' ' + u);
      const f = fail?.(method, u, api);
      if (f === 'offline') throw new TypeError('Failed to fetch');
      if (typeof f === 'number') return new Response(JSON.stringify({ message: 'no' }), { status: f });
      const r = api.handle(method, u, body);
      if (f === 'lost') throw new TypeError('answer lost');
      return new Response(JSON.stringify(r.body), { status: r.status });
    },
  };
  return api;
};
