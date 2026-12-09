/* Moderator phone (?mod=ID&k=KEY): follows the game through /api/mod, shows the survey answers and sends the host's
 * commands back. The game screen pushes its full state and runs every command exactly as if it were tapped there. */
(function (global) {
  'use strict';

  var FF = global.FF, esc = FF.esc;
  var fid = '', key = '', ver = -1, gen = 0, root = null, state = null, notice = '';

  function send(name, args) {
    fetch('/api/mod/' + encodeURIComponent(fid) + '/cmd?view=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, args: args })
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (b) { setNotice(b.detail || 'Command failed (' + r.status + ')'); });
      setNotice('');
    }).catch(function () { setNotice('Connection lost - that tap may not have been sent.'); });
    if (navigator.vibrate) navigator.vibrate(15);
  }

  function setNotice(t) {
    notice = t;
    var n = root && root.querySelector('.mod-notice');
    if (n) { n.textContent = t; n.hidden = !t; }
  }

  function render() {
    var s = state;
    var head = '<header class="host-head"><img class="host-logo" src="/static/img/logo-dark.svg" alt=""><div><div class="host-title">Family Feud &middot; Host Panel</div>' +
      '<div class="host-sub">' + (s && s.teams ? esc(s.teams[0].name) + ' ' + s.teams[0].score + ' &middot; ' + esc(s.teams[1].name) + ' ' + s.teams[1].score : 'Waiting for the game') + '</div></div></header>';
    var body;
    if (!s || !s.teams) body = '<div class="host-wait">Waiting for the game screen&hellip; Start a game, then this page fills in.</div>';
    else body = '<div class="hp-label">' + esc(FF.roundLabel(s)) + '</div><div class="hp-body">' + global.FFControls.html(s, { hint: s.hint }) + '</div>';
    root.innerHTML = head + '<div class="host-body"><p class="notice mod-notice"' + (notice ? '' : ' hidden') + '>' + esc(notice) + '</p>' + body + '</div>';
  }

  function mount(el, id, k) {
    root = el; fid = id; key = k;
    root.addEventListener('click', function () { /* delegated below */ });
    global.FFControls.bind(root, send);
    render();
    poll(++gen);
  }

  function poll(g) {
    if (g !== gen) return;
    fetch('/api/mod/' + encodeURIComponent(fid) + '?view=' + encodeURIComponent(key) + '&since=' + ver, { cache: 'no-store' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (b) {
          if (!r.ok) { var e = new Error(b.detail || 'Request failed (' + r.status + ')'); e.status = r.status; throw e; }
          return b;
        });
      })
      .then(function (b) {
        notice = '';
        if (b.ver !== ver) { ver = b.ver; state = b.state; render(); }
        poll(g);
      }, function (e) {
        setNotice((e.message || 'Connection lost') + ' \u2014 retrying\u2026');
        if (e.status === 404 || e.status === 403) ver = -1;
        setTimeout(function () { poll(g); }, e.status === 403 ? 15000 : 3000);
      });
  }

  global.FFMod = { mount: mount };
})(window);
