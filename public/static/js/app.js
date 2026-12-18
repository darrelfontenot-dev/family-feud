/* Family Feud: routing, the setup screen and the survey manager. */
(function (global) {
  'use strict';

  var FF = global.FF, esc = FF.esc, api = FF.api;
  var $ = function (id) { return document.getElementById(id); };

  var games = [], listInfo = { source: 'sample', warning: null }, me = { isAdmin: false };
  var prefs = FF.loadPrefs();
  var lobby = null, phones = false;

  var DEFAULT_OPTS = { sound: 1, hostPanel: 0, multipliers: 1, fastMoney: 1 };
  // The host panel used to default to on; reset any saved value once so it starts hidden.
  if (!prefs.hostPanelHidden) {
    prefs.hostPanelHidden = true;
    prefs.hostPanel = false;
    if (prefs.opts) prefs.opts.hostPanel = 0;
    FF.savePrefs(prefs);
  }
  var opts = Object.assign({}, DEFAULT_OPTS, prefs.opts || {});

  var SCREENS = ['setup', 'admin', 'game', 'player', 'mod'];
  function show(name) {
    SCREENS.forEach(function (n) { $('screen-' + n).hidden = n !== name; });
    document.body.classList.toggle('in-player', name === 'player');
    if (name === 'setup') { if (phones) lobby.open(); loadModLink(); } else if (lobby) lobby.pause();
  }

  function savePrefs() {
    prefs.opts = opts;
    prefs.team0 = $('team0').value;
    prefs.team1 = $('team1').value;
    prefs.target = Number($('opt-target').value) || 200;
    prefs.rounds = Number($('opt-rounds').value) || 5;
    prefs.phones = phones;
    prefs.hostPanel = !!opts.hostPanel;
    prefs.sound = !!opts.sound;
    FF.savePrefs(prefs);
  }

  /* ------------------------------------------------------------------ setup */

  function loadGames() {
    return api('GET', '/api/games').then(function (r) {
      games = r.games;
      listInfo = r;
      renderGames();
    }).catch(function (e) {
      $('game-warning').hidden = false;
      $('game-warning').textContent = e.message;
    });
  }

  function renderGames() {
    var sel = $('sel-game'), cur = sel.value || prefs.game;
    sel.innerHTML = games.map(function (g) { return '<option value="' + esc(g.id) + '">' + esc(g.title) + '</option>'; }).join('');
    if (games.some(function (g) { return g.id === cur; })) sel.value = cur;
    $('game-warning').hidden = !listInfo.warning;
    $('game-warning').textContent = listInfo.warning || '';
    showGameInfo();
  }

  function showGameInfo() {
    var g = games.filter(function (x) { return x.id === $('sel-game').value; })[0];
    $('game-info').textContent = g ? g.rounds + ' rounds, ' + g.fastMoney + ' Fast Money questions' + (g.source === 'sample' ? ' (built-in)' : '') : '';
    if (g) {
      $('opt-rounds').max = Math.max(1, g.rounds);
      if (Number($('opt-rounds').value) > g.rounds) $('opt-rounds').value = Math.max(1, g.rounds);
    }
    $('btn-start').disabled = !g;
  }

  function paintToggles() {
    document.querySelectorAll('[data-opt-toggle]').forEach(function (grp) {
      var on = opts[grp.dataset.optToggle] ? '1' : '0';
      grp.querySelectorAll('.toggle-pill').forEach(function (p) { p.classList.toggle('active', p.dataset.v === on); });
    });
    $('ring-mode').querySelectorAll('.toggle-pill').forEach(function (p) { p.classList.toggle('active', (p.dataset.v === '1') === phones); });
    $('room-panel').hidden = !phones;
  }

  /* Copy and QR buttons next to a link box. */
  function wireLink(inputId, copyId, qrId, boxId) {
    $(copyId).onclick = function () {
      var inp = $(inputId), btn = $(copyId);
      if (!inp.value) return;
      inp.select();
      if (navigator.clipboard) navigator.clipboard.writeText(inp.value).catch(function () { document.execCommand('copy'); });
      else document.execCommand('copy');
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = 'Copy'; }, 1500);
    };
    $(qrId).onclick = function () {
      var box = $(boxId), inp = $(inputId);
      if (!box.hidden) { box.hidden = true; $(qrId).textContent = 'QR Code'; return; }
      if (!inp.value) return;
      box.innerHTML = FF.qrSvg(inp.value) || '<p class="notice">Could not make a QR code for this link.</p>';
      box.hidden = false;
      $(qrId).textContent = 'Hide QR';
    };
  }

  function loadModLink() {
    var input = $('mod-link-input'), err = $('mod-error');
    if (input.value) return;
    global.FFGame.modLinkUrl().then(function (url) {
      input.value = url;
      if (!$('qr-mod').hidden) $('qr-mod').innerHTML = FF.qrSvg(url);
      err.hidden = true;
    }, function (e) {
      err.hidden = false;
      err.textContent = 'Could not make the moderator link: ' + e.message;
    });
  }

  function renderRoom() {
    var room = lobby.room;
    $('room-code').textContent = room ? room.code : '\u2026';
    var url = room ? FF.joinLink(room.code) : '';
    if ($('room-link').value !== url) {
      $('room-link').value = url;
      if (!$('qr-link').hidden) $('qr-link').innerHTML = url ? FF.qrSvg(url) : '';
    }
    $('room-error').hidden = !lobby.error;
    $('room-error').textContent = lobby.error || '';
    $('room-count').textContent = lobby.players.length;
    $('rt-h0').textContent = $('team0').value || 'Team 1';
    $('rt-h1').textContent = $('team1').value || 'Team 2';
    [0, 1].forEach(function (t) {
      var mine = lobby.players.filter(function (p) { return p.team === t; });
      $('room-players' + t).innerHTML = mine.length ? mine.map(function (p) {
        return '<li><span class="rp-dot' + (p.online ? ' on' : '') + '"></span><span class="rp-name">' + esc(p.name) + '</span>' +
          '<button class="btn rp-kick" type="button" data-move="' + esc(p.id) + '" data-to="' + (1 - t) + '">Switch</button>' +
          '<button class="btn rp-kick" type="button" data-kick="' + esc(p.id) + '">Remove</button></li>';
      }).join('') : '<li class="rp-empty">Nobody yet</li>';
    });
  }

  function resumeBox() {
    var box = $('resume-box'), saved = null;
    try { saved = JSON.parse(localStorage.getItem(FF.SAVE_KEY)); } catch (e) { saved = null; }
    if (!saved || !saved.teams) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<div><b>Game in progress</b><div class="field-note">' + esc(saved.teams[0].name) + ' ' + saved.teams[0].score + ' &middot; ' + esc(saved.teams[1].name) + ' ' + saved.teams[1].score + '</div></div>' +
      '<button class="btn btn-primary" id="btn-resume" type="button">Resume</button><button class="btn" id="btn-discard" type="button">Discard</button>';
    $('btn-resume').onclick = function () {
      show('game');
      global.FFGame.resume(localStorage.getItem(FF.SAVE_KEY), onGameExit);
    };
    $('btn-discard').onclick = function () {
      if (confirm('Discard the saved game?')) { localStorage.removeItem(FF.SAVE_KEY); resumeBox(); }
    };
  }

  function onGameExit() {
    show('setup');
    resumeBox();
  }

  function startGame() {
    var id = $('sel-game').value;
    if (!id) return;
    savePrefs();
    $('btn-start').disabled = true;
    $('start-note').textContent = 'Loading the survey\u2026';
    api('GET', '/api/games/' + encodeURIComponent(id)).then(function (g) {
      var n = Math.max(1, Math.min(Number($('opt-rounds').value) || 5, g.rounds.length));
      var cfg = {
        title: g.title,
        teams: [$('team0').value.trim() || 'Team 1', $('team1').value.trim() || 'Team 2'],
        rounds: g.rounds.slice(0, n), fastMoney: g.fastMoney || [],
        opts: { sound: !!opts.sound, multipliers: !!opts.multipliers, fastMoney: !!opts.fastMoney, fmTarget: Number($('opt-target').value) || 200 }
      };
      if (!cfg.rounds.length) throw new Error('That survey set has no rounds.');
      var begin = function (room) {
        if (room) cfg.room = room;
        $('start-note').textContent = '';
        show('game');
        global.FFGame.start(cfg, onGameExit);
      };
      if (phones && lobby.room) return lobby.start().then(begin);
      return begin(null);
    }).catch(function (e) {
      $('start-note').textContent = e.message;
    }).then(function () { $('btn-start').disabled = false; });
  }

  function wireSetup() {
    $('team0').value = prefs.team0 || 'The Reds';
    $('team1').value = prefs.team1 || 'The Blues';
    $('opt-target').value = prefs.target || 200;
    $('opt-rounds').value = prefs.rounds || 5;
    phones = !!prefs.phones;
    lobby = new global.FFRemote.Lobby(renderRoom);

    document.querySelectorAll('[data-opt-toggle]').forEach(function (grp) {
      grp.addEventListener('click', function (e) {
        var p = e.target.closest('.toggle-pill');
        if (!p) return;
        opts[grp.dataset.optToggle] = p.dataset.v === '1' ? 1 : 0;
        savePrefs();
        paintToggles();
      });
    });
    $('ring-mode').addEventListener('click', function (e) {
      var p = e.target.closest('.toggle-pill');
      if (!p) return;
      phones = p.dataset.v === '1';
      savePrefs();
      paintToggles();
      if (phones) lobby.open(); else lobby.close();
    });
    ['team0', 'team1', 'opt-target', 'opt-rounds'].forEach(function (id) { $(id).addEventListener('change', savePrefs); });
    $('team0').addEventListener('input', renderRoom);
    $('team1').addEventListener('input', renderRoom);
    $('sel-game').addEventListener('change', function () { prefs.game = $('sel-game').value; FF.savePrefs(prefs); showGameInfo(); });
    $('btn-reload-games').onclick = loadGames;
    $('btn-start').onclick = startGame;
    $('btn-tour').onclick = function () { global.FFTour.start(); };
    wireLink('room-link', 'btn-copy-link', 'btn-qr-link', 'qr-link');
    wireLink('mod-link-input', 'btn-copy-mod', 'btn-qr-mod', 'qr-mod');
    $('room-joined').addEventListener('click', function (e) {
      var k = e.target.closest('[data-kick]'), m = e.target.closest('[data-move]');
      if (k && confirm('Remove this player from the game?')) lobby.kick(k.dataset.kick).catch(function (err) { alert(err.message); });
      if (m) lobby.move(m.dataset.move, Number(m.dataset.to)).catch(function (err) { alert(err.message); });
    });
    paintToggles();
  }

  /* ------------------------------------------------------------------ survey manager */

  function unlockAdmin() {
    if (me.isAdmin) return Promise.resolve(true);
    var pw = prompt('Admin password');
    if (!pw) return Promise.resolve(false);
    try { localStorage.setItem(FF.ADMIN_KEY, pw); } catch (e) { /* ignore */ }
    return loadMe().then(function () {
      if (!me.isAdmin) { try { localStorage.removeItem(FF.ADMIN_KEY); } catch (e) { /* ignore */ } alert(me.adminConfigured ? 'That password is not right.' : 'No admin password is set up for this app (ADMIN_PASSWORD).'); }
      return me.isAdmin;
    });
  }

  function loadMe() { return api('GET', '/api/me').then(function (r) { me = r; }).catch(function () { me = { isAdmin: false }; }); }

  var NEW_SET = '__new__';

  function renderAdmin() {
    return api('GET', '/api/games?refresh=true').then(function (r) {
      games = r.games;
      listInfo = r;
      var real = r.source === 'supabase';
      $('sets-table').innerHTML = '<table class="ui-table"><thead><tr><th>Set</th><th>Rounds</th><th>Fast Money</th><th>Updated</th><th></th></tr></thead><tbody>' +
        r.games.map(function (g) {
          var builtin = (g.source === 'sample');
          var wasBuiltin = ['family-favorites', 'holiday-fun', 'sports-showdown', 'movie-night', 'kitchen-cooking', 'road-trip', 'back-to-school', 'pets-animals', 'summer-vacation', 'halloween', 'birthday-party', 'office-life', 'music-concerts', 'fast-food', 'at-the-beach', 'technology', 'weddings', 'thanksgiving'].indexOf(g.id) >= 0;
          return '<tr><td>' + esc(g.title) + (builtin ? ' <span class="badge-review">Built-In</span>' : '') + '</td><td>' + g.rounds + '</td><td>' + g.fastMoney + '</td>' +
            '<td>' + (g.updated ? esc(g.updated.replace('T', ' ').slice(0, 16)) : '') + '</td><td class="row-actions">' +
            '<button class="btn" data-preview="' + esc(g.id) + '" type="button">Preview</button>' +
            '<button class="btn" data-download="' + esc(g.id) + '" type="button">Download</button>' +
            (real && !builtin ? '<button class="btn" data-delete="' + esc(g.id) + '" data-builtin="' + (wasBuiltin ? 1 : 0) + '" type="button">' + (wasBuiltin ? 'Reset' : 'Delete') + '</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>' + (r.warning ? '<p class="notice">' + esc(r.warning) + '</p>' : '');
      var sel = $('up-set'), cur = sel.value;
      sel.innerHTML = r.games.map(function (g) { return '<option value="' + esc(g.id) + '">' + esc(g.title) + '</option>'; }).join('') + '<option value="' + NEW_SET + '">+ New Survey Set&hellip;</option>';
      sel.value = r.games.some(function (g) { return g.id === cur; }) || cur === NEW_SET ? cur : (r.games.length ? r.games[0].id : NEW_SET);
      $('up-name').hidden = sel.value !== NEW_SET;
    }).catch(function (e) { $('sets-table').innerHTML = '<p class="notice">' + esc(e.message) + '</p>'; });
  }

  function upload() {
    var f = $('up-file').files[0], name = $('up-set').value === NEW_SET ? $('up-name').value.trim() : $('up-set').value;
    var out = $('upload-result');
    var say = function (cls, html) { out.hidden = false; out.className = 'upload-result ' + cls; out.innerHTML = html; };
    if (!f) return say('bad', 'Choose a file first.');
    if (!name) return say('bad', 'Type a name for the new survey set.');
    $('btn-upload').disabled = true;
    f.arrayBuffer().then(function (buf) {
      return fetch('/api/admin/import?game_id=' + encodeURIComponent(name) + '&filename=' + encodeURIComponent(f.name), { method: 'POST', body: buf });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok) throw new Error(b.detail || 'Upload failed (' + r.status + ')');
        var sets = Object.keys(b.imported).map(function (k) { return esc(k) + ' (' + b.imported[k] + ' answers)'; }).join(', ');
        say('good', 'Saved: ' + sets + '.' + (b.warnings && b.warnings.length ? '<ul>' + b.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : ''));
        $('up-file').value = '';
        renderAdmin();
      });
    }).catch(function (e) { say('bad', esc(e.message)); }).then(function () { $('btn-upload').disabled = false; });
  }

  function preview(id) {
    api('GET', '/api/games/' + encodeURIComponent(id)).then(function (g) {
      var block = function (r, n) {
        return '<div class="pv-q"><b>' + (n ? n + '. ' : '') + esc(r.question) + '</b><ol>' + r.answers.map(function (a) { return '<li>' + esc(a.text) + ' <span class="pv-pts">' + a.points + '</span></li>'; }).join('') + '</ol></div>';
      };
      $('preview-title').textContent = 'Preview: ' + g.title;
      $('preview-body').innerHTML = '<h3>Rounds</h3>' + g.rounds.map(function (r, i) { return block(r, i + 1); }).join('') + '<h3>Fast Money</h3>' + (g.fastMoney || []).map(function (r, i) { return block(r, i + 1); }).join('');
      $('preview-card').hidden = false;
      $('preview-card').scrollIntoView({ behavior: 'smooth' });
    }).catch(function (e) { alert(e.message); });
  }

  function wireAdmin() {
    $('up-set').onchange = function () { $('up-name').hidden = $('up-set').value !== NEW_SET; };
    $('btn-upload').onclick = upload;
    $('btn-close-preview').onclick = function () { $('preview-card').hidden = true; };
    $('btn-admin-signout').onclick = function () {
      try { localStorage.removeItem(FF.ADMIN_KEY); } catch (e) { /* ignore */ }
      me.isAdmin = false;
      show('setup');
    };
    $('sets-table').addEventListener('click', function (e) {
      var p = e.target.closest('[data-preview]'), d = e.target.closest('[data-delete]'), dl = e.target.closest('[data-download]');
      if (p) preview(p.dataset.preview);
      if (dl) { var a = document.createElement('a'); a.href = '/api/games/' + encodeURIComponent(dl.dataset.download) + '/download'; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); }
      if (d) {
        var reset = d.dataset.builtin === '1';
        if (!confirm(reset ? 'Reset "' + d.dataset.delete + '" to the built-in version? Your uploaded changes will be lost.' : 'Delete the survey set "' + d.dataset.delete + '"? This cannot be undone.')) return;
        fetch('/api/admin/games/' + encodeURIComponent(d.dataset.delete), { method: 'DELETE' }).then(function (r) {
          if (!r.ok) return r.json().then(function (b) { throw new Error(b.detail || 'Failed'); });
          renderAdmin(); loadGames();
        }).catch(function (err) { alert(err.message); });
      }
    });
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.nav === 'admin') unlockAdmin().then(function (ok) { if (ok) { show('admin'); renderAdmin(); } });
        else { show('setup'); loadGames(); }
      });
    });
  }

  /* ------------------------------------------------------------------ start */

  function init() {
    var params = new URLSearchParams(location.search);
    if (params.get('join') !== null) {
      show('player');
      global.FFPlayer.init($('screen-player'));
      global.FFPlayer.mount($('screen-player'), params.get('join'));
      return;
    }
    if (params.get('mod')) {
      show('mod');
      global.FFMod.mount($('screen-mod'), params.get('mod'), params.get('k') || '');
      return;
    }
    wireSetup();
    wireAdmin();
    show('setup');
    resumeBox();
    loadMe();
    loadGames().then(function () { global.FFTour.maybeAutoStart(); });
  }

  init();
})(window);
