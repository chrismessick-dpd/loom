/* Loom's tab in People & access (Chris, 2026-12-15): who is on each customer project (docs/projects.md),
   and, for Dovetail staff and the project's creator, adding and removing people. GitHub lets only the
   owning account change collaborators on these repos, so every list and change goes through the sign-in
   Worker's /project-people (signoff-auth/README.md), which checks who may.

   Self-contained (no LM): drawn inside Loom (app.js registers it with SignoffPeople) and on its own page,
   people.html, which the sheet frames in the other tools.
     LoomPeople.mount(el, { token(), owner, worker, projects?() -> [{ name, slug, repo }], fetch?, demo? })
   Without `projects`, the projects are the loom-project-* repos the sign-in can open. */
(function () {
  'use strict';
  var PREFIX = 'loom-project-';
  var PROD = 'https://signoff-auth.misty-dawn-b371.workers.dev', DEV = 'https://signoff-auth-dev.misty-dawn-b371.workers.dev';
  // Keep in step with store.js WORKERS.
  var WORKERS = { 'https://chrismessick-dpd.github.io': PROD, 'http://localhost:8774': DEV, 'http://localhost:8771': DEV };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function storedToken() {
    try { return String(sessionStorage.getItem('signoff.token') || localStorage.getItem('signoff.token') || '').replace(/[\s​-‍⁠﻿]/g, ''); } catch (e) { return ''; }
  }
  function storedOwner() {
    try { var s = JSON.parse(localStorage.getItem('signoff.v1.settings') || '{}'); if (s && s.owner) return String(s.owner); } catch (e) { /* default */ }
    return 'chrismessick-dpd';
  }

  function mount(el, opts) {
    opts = opts || {};
    if (el._loomPeople) { el._loomPeople.reload(); return el._loomPeople; }   // drawn again: refresh, no second set of listeners
    var f = opts.fetch || window.fetch.bind(window);
    var tok = function () { return (opts.token ? opts.token() : storedToken()) || ''; };
    var owner = opts.owner || storedOwner(), worker = opts.worker || WORKERS[location.origin] || '';
    var st = { loading: true, error: '', projects: [], data: {}, busy: {}, msg: {} };

    function call(slug, action, login) {
      return f(worker + '/project-people', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: tok(), project: slug, action: action, login: login || '' }) })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (b) {
            if (!r.ok) {
              // Until Chris deploys /project-people, the live Worker has no such route.
              var msg = b.error === 'not_found' ? 'The sign-in service needs updating before project people can be shown here.' : b.error_description || ('The sign-in service answered ' + r.status + '.');
              var e = new Error(msg); e.code = b.error || ''; throw e;
            }
            return b;
          });
        }, function () { throw new Error('Couldn’t reach the sign-in service. Try again.'); });
    }
    // The loom-project-* repos this sign-in can open, from GitHub.
    function listRepos() {
      var out = [];
      function page(n) {
        return f('https://api.github.com/user/repos?per_page=100&page=' + n, { headers: { Authorization: 'token ' + tok(), Accept: 'application/vnd.github+json' } })
          .then(function (r) { if (!r.ok) throw new Error('GitHub answered ' + r.status + '.'); return r.json(); })
          .then(function (list) {
            list.forEach(function (r) {
              if (r.owner && String(r.owner.login).toLowerCase() === owner.toLowerCase() && r.name.indexOf(PREFIX) === 0) {
                out.push({ name: r.name.slice(PREFIX.length), slug: r.name.slice(PREFIX.length), repo: r.full_name });
              }
            });
            return list.length === 100 && n < 10 ? page(n + 1) : out;
          });
      }
      return page(1);
    }
    function load() {
      st.loading = true; st.error = ''; draw();
      if (opts.demo) { st.loading = false; st.error = 'Customer projects aren’t in the demo. Sign in on Loom without ?demo to see yours.'; draw(); return; }
      if (!tok()) { st.loading = false; st.error = 'Sign in with GitHub to see your customer projects.'; draw(); return; }
      if (!worker) { st.loading = false; st.error = 'Customer projects’ people are managed from the hosted Loom.'; draw(); return; }
      // The projects the tool knows (Loom's last sync), else the repos this sign-in can open.
      Promise.resolve(opts.projects ? opts.projects() : null).then(function (l) { return l && l.length ? l : listRepos(); }).then(function (list) {
        st.projects = (list || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
        st.loading = false; draw();
        st.projects.forEach(function (p) { refresh(p.slug); });
      }).catch(function (e) { st.loading = false; st.error = e.message; draw(); });
    }
    function refresh(slug) {
      call(slug, 'list').then(function (b) { st.data[slug] = b; draw(); })
        .catch(function (e) { st.data[slug] = { error: e.message }; draw(); });
    }
    function change(slug, action, login) {
      st.busy[slug] = true; st.msg[slug] = ''; draw();
      call(slug, action, login).then(function (b) {
        st.data[slug] = b; st.busy[slug] = false;
        st.msg[slug] = action === 'add' ? '@' + login.replace(/^@/, '') + ' is invited. They accept from GitHub or Loom’s invitations card.' : '@' + login + ' is off the project.';
        draw();
      }).catch(function (e) { st.busy[slug] = false; st.msg[slug] = e.message; draw(); });
    }

    function personRow(p, d, slug) {
      var tags = [];
      if (p.login === owner.toLowerCase()) tags.push('Owner');
      else if (p.fte) tags.push('Dovetail');
      if (p.creator) tags.push('Made it');
      if (p.login === d.login) tags.push('You');
      var canRemove = d.canManage && p.login !== owner.toLowerCase() && (d.staff || !p.fte);
      return '<div class="pp-row"><span class="pp-who">@' + esc(p.login) + '</span>' +
        tags.map(function (t) { return '<span class="pp-tag">' + esc(t) + '</span>'; }).join('') +
        (p.state === 'invited' ? '<span class="pp-tag pp-inv" title="Hasn’t accepted the invitation yet">Invited</span>' : '') +
        '<span class="pp-sp"></span>' +
        (canRemove ? '<button type="button" class="btn pp-rm" data-pp-rm="' + esc(slug) + '" data-login="' + esc(p.login) + '"' + (st.busy[slug] ? ' disabled' : '') + '>' + (p.state === 'invited' ? 'Cancel invitation' : p.login === d.login ? 'Leave' : 'Remove') + '</button>' : '') +
        '</div>';
    }
    function projHtml(p) {
      var d = st.data[p.slug];
      var name = d && d.project ? d.project.name : p.name;
      var head = '<div class="pp-head"><b>' + esc(name) + '</b><span class="pp-repo">' + esc(p.repo) + '</span></div>';
      if (!d) return '<section class="pp-proj">' + head + '<div class="pp-note">Loading…</div></section>';
      if (d.error) return '<section class="pp-proj">' + head + '<div class="pp-note pp-err">' + esc(d.error) + '</div></section>';
      var add = d.canManage ? '<form class="pp-add" data-pp-add="' + esc(p.slug) + '"><input class="input" name="login" placeholder="GitHub username" autocomplete="off" spellcheck="false"' + (st.busy[p.slug] ? ' disabled' : '') + '>' +
        '<button type="submit" class="btn primary"' + (st.busy[p.slug] ? ' disabled' : '') + '>Add person</button></form>'
        : '<div class="pp-note">Only Dovetail staff and ' + (d.project.createdBy ? '@' + esc(d.project.createdBy) : 'the person who made it') + ' can change who is on this project.</div>';
      return '<section class="pp-proj">' + head + '<div class="pp-sub">' + (d.project.createdBy ? 'Made by @' + esc(d.project.createdBy) + '. ' : '') + 'Everyone on it sees and edits all its harnesses.</div>' +
        d.people.map(function (x) { return personRow(x, d, p.slug); }).join('') + add +
        (st.msg[p.slug] ? '<div class="pp-note">' + esc(st.msg[p.slug]) + '</div>' : '') + '</section>';
    }
    function draw() {
      var body = st.loading ? '<div class="pp-note">Loading customer projects…</div>'
        : st.error ? '<div class="pp-note">' + esc(st.error) + '</div>'
        : !st.projects.length ? '<div class="pp-note">No customer projects yet. In Loom, New project… under a harness’s Project makes one.</div>'
        : st.projects.map(projHtml).join('');
      el.innerHTML = '<div class="pp"><p class="pp-intro">Loom’s customer projects: each is a private repository with its harnesses, and everyone on it sees all of them. Dovetail staff and the person who made a project can add or remove people.</p>' + body + '</div>';
    }

    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pp-rm]');
      if (!b || !el.contains(b)) return;
      var login = b.dataset.login, slug = b.dataset.ppRm;
      var d = st.data[slug] || {};
      if (!window.confirm(login === d.login ? 'Leave this project? You lose access to all its harnesses until someone adds you again.' : 'Take @' + login + ' off this project? They lose access to all its harnesses.')) return;
      change(slug, 'remove', login);
    });
    el.addEventListener('submit', function (e) {
      var form = e.target.closest('[data-pp-add]');
      if (!form) return;
      e.preventDefault();
      var login = String(form.elements.login.value || '').trim().replace(/^@/, '');
      if (!login) return;
      change(form.dataset.ppAdd, 'add', login);
    });
    el._loomPeople = { reload: load };
    load();
    return el._loomPeople;
  }

  window.LoomPeople = { mount: mount, WORKERS: WORKERS };
})();
