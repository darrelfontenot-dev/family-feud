/* The game screen: the survey board on the big display, the host panel beside it, and the links to phones. */
(function (global) {
  'use strict';

  var E = global.FeudEngine, FF = global.FF, S = global.FFSound, esc = FF.esc, Controls = global.FFControls;
  var $ = function (id) { return document.getElementById(id); };

  var engine = null, link = null, onExit = null, prefs = {};
  var lastRevealed = '', lastPhase = '', strikeTimer = null, timerTick = null;

  /* ------------------------------------------------------------------ lifecycle */

  function start(cfg, exitFn) {
    onExit = exitFn;
    attach(E.create(cfg));
  }

  function resume(json, exitFn) {
    onExit = exitFn;
    attach(E.restore(json));
  }

  function attach(e) {
    engine = e;
    lastRevealed = '';
    lastPhase = '';
    prefs = FF.loadPrefs();
    S.setEnabled(engine.s.opts.sound !== false && prefs.sound !== false);
    engine.onChange = onChange;
    engine.onCue = onCue;
    $('screen-game').hidden = false;
    $('ff-join').hidden = !engine.s.room;
    if (engine.s.room) {
      $('ff-join').innerHTML = 'Join: <b>' + esc(engine.s.room.code) + '</b>';
      link = new global.FFRemote.Link(engine, {
        buzz: function (team) { engine.exec('buzz', [team]); },
        onRoster: function () { /* roster changes need no redraw on the board */ }
      });
      link.start();
    }
    applyPanelPref();
    wire();
    if (localStorage.getItem(FF.MOD_KEY)) modOpen().catch(function () {});
    S.preload();
    onChange(engine.s);
    if (engine.s.phase === 'intro') S.play('intro');
  }

  function stop() {
    if (link) { link.stop(); link = null; }
    if (timerTick) { clearInterval(timerTick); timerTick = null; }
    engine = null;
    $('screen-game').hidden = true;
  }

  function leave() {
    var room = engine && engine.s.room;
    if (room) global.FF.api('DELETE', '/api/rooms/' + encodeURIComponent(room.code) + '?key=' + encodeURIComponent(room.hostKey)).catch(function () {});
    localStorage.removeItem(FF.SAVE_KEY);
    stop();
    if (onExit) onExit();
  }

  function exec(name, args) {
    if (!engine) return false;
    S.unlock();
    return engine.exec(name, args);
  }

  /* ------------------------------------------------------------------ state changes */

  function onChange(s) {
    if (!engine) return;
    if (s.phase === 'over') localStorage.removeItem(FF.SAVE_KEY);
    else { try { localStorage.setItem(FF.SAVE_KEY, engine.serialize()); } catch (e) { /* storage full */ } }
    render(s);
    if (link) link.push();
    modPush();
  }

  function onCue(name, d) {
    if (name === 'strike') showStrike(d.n || 1);
    S.play(name);
  }

  function showStrike(n) {
    var ov = $('ff-strike');
    var x = '';
    for (var i = 0; i < Math.max(1, Math.min(3, n)); i++) x += '<span>X</span>';
    ov.innerHTML = x;
    ov.hidden = false;
    clearTimeout(strikeTimer);
    strikeTimer = setTimeout(function () { ov.hidden = true; }, 1300);
  }

  /* ------------------------------------------------------------------ rendering */

  function teamBox(s, i) {
    var q = s.q, active = (s.phase === 'play' || s.phase === 'steal') && q.control === i;
    var buzzer = s.phase === 'faceoff' && q.face.buzzer === i;
    var win = s.phase === 'round_end' && q.result && q.result.team === i;
    var strikes = '';
    if (active) {
      var n = s.phase === 'steal' ? 3 : q.strikes;
      for (var k = 0; k < 3; k++) strikes += '<i class="' + (k < n ? 'on' : '') + '">X</i>';
    }
    return '<div class="ff-team t' + i + (active ? ' is-active' : '') + (buzzer ? ' is-buzz' : '') + (win ? ' is-win' : '') + '">' +
      '<div class="ff-tname">' + esc(s.teams[i].name) + '</div><div class="ff-tscore">' + s.teams[i].score + '</div>' +
      '<div class="ff-strikes">' + strikes + '</div></div>';
  }

  function boardHtml(s) {
    var q = s.q, b = s.boards[s.round], showQ = s.phase !== 'intro';
    var slots = b.answers.map(function (a, i) {
      var open = q.revealed[i], rest = open && q.restRevealed && !(q.revealedBefore && q.revealedBefore[i]);
      return '<div class="ff-slot' + (open ? ' is-open' : '') + '" data-i="' + i + '"><div class="ff-flip"><div class="ff-front"><span class="ff-num">' + (i + 1) + '</span></div>' +
        '<div class="ff-back"><span class="ff-ans">' + esc(a.text) + '</span><span class="ff-pts">' + a.points + '</span></div></div></div>';
    }).join('');
    var mult = s.mults[s.round] || 1;
    var bank = '<div class="ff-bank"><span>TOTAL</span><b>' + q.bank + '</b>' + (mult > 1 ? '<em>&times;' + mult + '</em>' : '') + '</div>';
    return '<div class="ff-question">' + (showQ ? esc(b.question) : '&nbsp;') + '</div><div class="ff-grid" style="--rows:' + Math.min(4, Math.ceil(b.answers.length / 2)) + '">' + slots + '</div>' + bank;
  }

  function notice(s) {
    var q = s.q, T = function (i) { return esc(s.teams[i].name); };
    switch (s.phase) {
      case 'faceoff':
        if (q.face.step === 'buzz') return q.note ? esc(q.note) : 'FACE-OFF! Who buzzed first?';
        return T(q.face.step === 'first' ? q.face.buzzer : 1 - q.face.buzzer) + ', give us your answer!';
      case 'choice': return T(q.winner) + ' wins the face-off. PLAY or PASS?';
      case 'play': return T(q.control) + ' is in control. Find the answers!';
      case 'steal': return 'STEAL! ' + T(1 - q.control) + ', one chance to take it all.';
      case 'round_end':
        return q.result ? (q.result.stolen ? 'STOLEN! ' : '') + T(q.result.team) + ' takes ' + q.result.points + ' points' + (q.result.mult > 1 ? ' (' + q.bank + ' &times; ' + q.result.mult + ')' : '') + '!' : '';
      default: return '';
    }
  }

  function fmHtml(s) {
    var f = s.fmS, rows = '', revealP1 = f.step === 'p1_reveal' ? f.ri : (f.step === 'p1_input' ? 0 : s.fm.length), revealP2 = f.step === 'p2_reveal' ? f.ri : (f.step === 'done' ? s.fm.length : 0);
    function cell(p, qi, limit) {
      var idx = f.a[p][qi], shown = qi < limit;
      if (!shown) return '<td class="ff-fmcell"><span class="ff-fmhide">&nbsp;</span></td><td class="ff-fmpts">&nbsp;</td>';
      var a = idx != null && idx >= 0 ? s.fm[qi].answers[idx] : null;
      return '<td class="ff-fmcell' + (a ? '' : ' is-miss') + '">' + (a ? esc(a.text) : '&mdash;') + '</td><td class="ff-fmpts">' + (a ? a.points : 0) + '</td>';
    }
    s.fm.forEach(function (r, qi) { rows += '<tr>' + cell('p1', qi, revealP1) + '<td class="ff-fmq">' + (qi + 1) + '</td>' + cell('p2', qi, revealP2) + '</tr>'; });
    var total = 0;
    ['p1', 'p2'].forEach(function (p) { s.fm.forEach(function (r, qi) { var lim = p === 'p1' ? revealP1 : revealP2; if (qi < lim && f.a[p][qi] >= 0) total += r.answers[f.a[p][qi]].points; }); });
    var cur = f.step.indexOf('p1') === 0 ? 0 : 1;
    var qText = (f.step === 'p1_input' || f.step === 'p2_input') ? '' : '';
    return '<div class="ff-fm"><div class="ff-fmhead"><span>PLAYER 1</span><b>' + esc(s.teams[f.team].name) + ' &mdash; FAST MONEY</b><span>PLAYER 2</span></div>' +
      '<table class="ff-fmtable"><tbody>' + rows + '</tbody></table><div class="ff-fmtotal"><span>TOTAL</span><b>' + total + '</b><em>/ ' + f.target + '</em></div>' +
      '<div class="ff-fmtimer" id="ff-fmtimer"></div>' + qText + (f.step === 'done' ? '<div class="ff-fmresult ' + (f.total >= f.target ? 'win' : 'lose') + '">' + (f.total >= f.target ? 'YOU WIN FAST MONEY!' : 'So close! ' + (f.target - f.total) + ' short.') + '</div>' : '') + '</div>';
  }

  function render(s) {
    var stage = $('ff-stage'), html = '';
    $('ff-round').textContent = FF.roundLabel(s);
    $('t-undo').disabled = !engine.canUndo();
    if (s.phase === 'intro') {
      html = '<div class="ff-card"><div class="ff-kicker">' + esc(FF.roundLabel(s)) + '</div><div class="ff-bigtitle">SURVEY SAYS&hellip;</div><div class="ff-sub">' + s.boards[s.round].answers.length + ' answers on the board</div></div>';
    } else if (s.phase === 'fm_intro') {
      var lead = s.teams[0].score === s.teams[1].score ? '' : (s.teams[0].score > s.teams[1].score ? 0 : 1);
      html = '<div class="ff-card"><div class="ff-kicker">FAST MONEY</div><div class="ff-bigtitle">' + (lead === '' ? 'WHO PLAYS?' : esc(s.teams[lead].name) + ' PLAYS!') + '</div><div class="ff-sub">Score ' + (s.opts.fmTarget || 200) + ' points between two players to win.</div></div>';
    } else if (s.phase === 'fm') {
      html = fmHtml(s);
    } else if (s.phase === 'over') {
      var w = engine.winners(), tie = w.length > 1;
      html = '<div class="ff-card"><div class="ff-kicker">GAME OVER</div><div class="ff-bigtitle">' + (tie ? 'IT&rsquo;S A TIE!' : esc(s.teams[w[0]].name) + ' WINS!') + '</div>' +
        '<div class="ff-sub">' + esc(s.teams[0].name) + ' ' + s.teams[0].score + ' &middot; ' + esc(s.teams[1].name) + ' ' + s.teams[1].score + '</div></div>';
    } else {
      html = boardHtml(s) + '<div class="ff-notice">' + notice(s) + '</div>';
    }
    stage.innerHTML = '<div class="ff-side">' + teamBox(s, 0) + '</div><div class="ff-center">' + html + '</div><div class="ff-side">' + teamBox(s, 1) + '</div>';
    stage.className = 'ff-stage ph-' + s.phase;
    flipNew(s);
    renderPanel(s);
    startTimer(s);
  }

  /* Answers that just turned over play the flip animation; everything already open stays put. */
  function flipNew(s) {
    var key = s.round + ':' + s.phase;
    var now = s.q.revealed.map(function (r) { return r ? 1 : 0; }).join('');
    var prev = lastRevealed.indexOf(s.round + '|') === 0 ? lastRevealed.split('|')[1] : '';
    document.querySelectorAll('.ff-slot').forEach(function (el) {
      var i = Number(el.dataset.i);
      if (now[i] === '1' && prev[i] !== '1' && prev !== '') {
        el.classList.remove('is-open');
        void el.offsetWidth;
        el.classList.add('is-open');
      }
    });
    lastRevealed = s.round + '|' + now;
    lastPhase = key;
  }

  function startTimer(s) {
    if (timerTick) { clearInterval(timerTick); timerTick = null; }
    var f = s.fmS;
    if (s.phase !== 'fm' || !f || !f.deadline) return;
    var el = $('ff-fmtimer');
    var step = function () {
      var left = Math.max(0, Math.ceil((f.deadline - Date.now()) / 1000));
      var node = $('ff-fmtimer');
      if (node) node.textContent = left;
      if (left <= 0) { clearInterval(timerTick); timerTick = null; S.play('strike'); }
    };
    step();
    if (el) timerTick = setInterval(step, 250);
  }

  function renderPanel(s) {
    var p = $('ff-panel');
    if (p.hidden) return;
    p.querySelector('.hp-body').innerHTML = Controls.html(s, { hint: engine.hint() });
  }

  function applyPanelPref() {
    var on = prefs.hostPanel !== false;
    $('ff-panel').hidden = !on;
    $('ff-game-wrap').classList.toggle('has-panel', on);
    if (engine) renderPanel(engine.s);
  }

  /* ------------------------------------------------------------------ moderator feed: the host panel on any phone */

  var mod = { keys: null, sent: '', busy: false, again: false, ready: null, looping: null };

  function modLink(k) { return location.origin + location.pathname + '?mod=' + encodeURIComponent(k.id) + '&k=' + encodeURIComponent(k.viewKey); }

  function modOpen() {
    if (mod.ready) return mod.ready;
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(FF.MOD_KEY) || 'null'); } catch (e) { saved = null; }
    mod.ready = FF.api('POST', '/api/mod', saved || {}).then(function (k) {
      mod.keys = k;
      mod.sent = '';
      try { localStorage.setItem(FF.MOD_KEY, JSON.stringify(k)); } catch (e) { /* link just won't survive a reload */ }
      modPush();
      modCmdLoop(k);
      return k;
    }, function (err) {
      mod.ready = null;
      if (err.status === 403) localStorage.removeItem(FF.MOD_KEY);
      throw err;
    });
    return mod.ready;
  }

  function modState() {
    if (!engine) return { phase: 'none' };
    var p = Object.assign({}, engine.s);
    if (p.room) p.room = { code: p.room.code };
    p.canUndo = engine.canUndo();
    p.hint = engine.hint();
    return p;
  }

  function modCmdLoop(keys) {
    if (mod.looping === keys) return;
    mod.looping = keys;
    var url = function (since) { return '/api/mod/' + encodeURIComponent(keys.id) + '/cmds?key=' + encodeURIComponent(keys.hostKey) + '&since=' + since; };
    var step = function (since) {
      if (mod.keys !== keys) { mod.looping = null; return; }
      fetch(url(since), { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('feed');
        return r.json();
      }).then(function (b) {
        (b.cmds || []).forEach(function (c) { if (c.n > since) { try { exec(c.name, c.args || []); } catch (e) { /* a bad command must not stop the loop */ } } });
        step(Math.max(since, b.seq));
      }, function () { setTimeout(function () { step(since); }, 3000); });
    };
    // Start from the current sequence so old commands are never replayed.
    fetch(url(-1), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (b) { step(b.seq || 0); },
      function () { mod.looping = null; setTimeout(function () { if (mod.keys === keys) modCmdLoop(keys); }, 3000); });
  }

  function modPush() {
    if (!mod.keys) return;
    if (mod.busy) { mod.again = true; return; }
    var st = modState(), body = JSON.stringify(st);
    if (body === mod.sent) return;
    mod.busy = true;
    fetch('/api/mod/' + encodeURIComponent(mod.keys.id) + '/state?key=' + encodeURIComponent(mod.keys.hostKey), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign(st, { at: Date.now() }))
    }).then(function (r) {
      if (r.ok) mod.sent = body;
      else if (r.status === 404) { mod.keys = null; mod.ready = null; modOpen().catch(function () {}); }
    }).catch(function () { /* offline: the next change retries */ }).then(function () {
      mod.busy = false;
      if (mod.again) { mod.again = false; modPush(); }
    });
  }

  function openModDialog() {
    var dlg = $('dlg-mod');
    var paint = function (inner) {
      dlg.innerHTML = '<div class="dlg-h"><h2>Moderator Link</h2><button class="dlg-x" type="button" data-close>&times;</button></div><div class="dlg-b">' + inner + '</div>';
    };
    paint('<p>Connecting&hellip;</p>');
    if (!dlg.open) dlg.showModal();
    modOpen().then(function (k) {
      var url = modLink(k);
      paint('<p>Open this link on the moderator&rsquo;s phone. It shows the survey answers and has every host button, so the host can run the game from it. Keep it away from the players.</p>' +
        '<div class="wager-row"><input id="mod-link" class="text-input mod-link" readonly value="' + esc(url) + '"></div>' +
        '<div class="dlg-actions"><button type="button" class="btn btn-primary" data-mod="copy">Copy Link</button><button type="button" class="btn" data-mod="qr">QR Code</button></div>' +
        '<div class="qr-box" id="mod-qr" hidden></div>');
    }, function (err) { paint('<p>Could not create the moderator link: ' + esc(err.message) + '</p>'); });
  }

  function onModDialogClick(e) {
    var b = e.target.closest('[data-mod]');
    if (!b) return;
    var inp = $('mod-link'), what = b.dataset.mod;
    if (what === 'copy' && inp) {
      inp.select();
      var copied = function () { b.textContent = 'Copied!'; setTimeout(function () { b.textContent = 'Copy Link'; }, 1800); };
      (navigator.clipboard ? navigator.clipboard.writeText(inp.value) : Promise.reject()).then(copied, function () { document.execCommand('copy'); copied(); });
    } else if (what === 'qr' && inp) {
      var box = $('mod-qr');
      if (box.hidden) { box.innerHTML = FF.qrSvg(inp.value) || 'Could not make a QR code.'; box.hidden = false; b.textContent = 'Hide QR'; }
      else { box.hidden = true; b.textContent = 'QR Code'; }
    }
  }

  /* ------------------------------------------------------------------ menu, keys, buttons */

  function openMenu() {
    var dlg = $('dlg-menu'), s = engine.s;
    var tog = function (key, label, on) {
      return '<div class="opt-row"><span>' + label + '</span><div class="toggle-group toggle-group--small" data-set="' + key + '">' +
        '<button type="button" class="toggle-pill' + (on ? ' active' : '') + '" data-v="1">On</button>' +
        '<button type="button" class="toggle-pill' + (!on ? ' active' : '') + '" data-v="0">Off</button></div></div>';
    };
    dlg.innerHTML = '<div class="dlg-h"><h2>Game Menu</h2><button class="dlg-x" type="button" data-close>&times;</button></div><div class="dlg-b">' +
      '<div class="dlg-actions"><button type="button" class="btn" data-m="mod">Moderator Link</button>' +
      '<button type="button" class="btn" data-m="full">Full Screen (F)</button>' +
      '<button type="button" class="btn" data-m="help">Keys &amp; Rules (?)</button>' +
      (s.room ? '<button type="button" class="btn" data-m="code">Show Join Code Big</button>' : '') +
      '<button type="button" class="btn" data-m="quit">Leave Game</button></div>' +
      '<h3>Settings</h3>' + tog('sound', 'Sound Effects', S.isEnabled()) + tog('hostPanel', 'Show Host Panel on This Screen', prefs.hostPanel !== false) + '</div>';
    if (!dlg.open) dlg.showModal();
  }

  function openHelp() {
    var dlg = $('dlg-help');
    dlg.innerHTML = '<div class="dlg-h"><h2>Keys &amp; Rules</h2><button class="dlg-x" type="button" data-close>&times;</button></div><div class="dlg-b">' +
      '<table class="keys"><tbody>' +
      '<tr><td><kbd>Space</kbd></td><td>Next step: start the round, reveal the rest, next round</td></tr>' +
      '<tr><td><kbd>A</kbd> / <kbd>L</kbd></td><td>Team 1 / Team 2 buzzed in at the face-off</td></tr>' +
      '<tr><td><kbd>1</kbd>&ndash;<kbd>8</kbd></td><td>The answer they gave is number 1&ndash;8 on the board</td></tr>' +
      '<tr><td><kbd>X</kbd></td><td>Wrong answer (a strike)</td></tr>' +
      '<tr><td><kbd>U</kbd></td><td>Undo the last action</td></tr>' +
      '<tr><td><kbd>M</kbd></td><td>Sound on / off</td></tr>' +
      '<tr><td><kbd>H</kbd></td><td>Show / hide the host panel</td></tr>' +
      '<tr><td><kbd>F</kbd></td><td>Full screen</td></tr>' +
      '<tr><td><kbd>Esc</kbd></td><td>Game menu</td></tr></tbody></table>' +
      '<ul class="rules"><li>Face-off: one player from each team buzzes. The #1 answer wins it outright; otherwise the higher answer wins.</li>' +
      '<li>The winning team plays or passes. Three strikes and the other team gets one guess to steal the bank.</li>' +
      '<li>Rounds 4 and 5 score double and triple.</li>' +
      '<li>Fast Money: two players, five questions each. Together they need 200 points. The second player cannot repeat an answer.</li></ul></div>';
    if ($('dlg-menu').open) $('dlg-menu').close();
    dlg.showModal();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
  }

  var wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    Controls.bind($('ff-panel'), function (name, args) { exec(name, args); });
    $('t-undo').onclick = function () { exec('undo'); };
    $('t-sound').onclick = function () { S.setEnabled(!S.isEnabled()); prefs.sound = S.isEnabled(); FF.savePrefs(prefs); $('t-sound').textContent = S.isEnabled() ? '\uD83D\uDD0A' : '\uD83D\uDD07'; };
    $('t-full').onclick = toggleFullscreen;
    $('t-menu').onclick = openMenu;
    $('t-panel').onclick = function () { prefs.hostPanel = prefs.hostPanel === false; FF.savePrefs(prefs); applyPanelPref(); };
    ['dlg-menu', 'dlg-help', 'dlg-mod'].forEach(function (id) {
      var d = $(id);
      d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    });
    $('dlg-mod').addEventListener('click', onModDialogClick);
    document.addEventListener('click', function (e) {
      var close = e.target.closest('[data-close]');
      if (close) close.closest('dialog').close();
    });
    $('dlg-menu').addEventListener('click', function (e) {
      var pill = e.target.closest('.toggle-pill'), m = e.target.closest('[data-m]');
      if (pill) {
        var key = pill.parentNode.dataset.set, on = pill.dataset.v === '1';
        if (key === 'sound') { S.setEnabled(on); prefs.sound = on; $('t-sound').textContent = on ? '\uD83D\uDD0A' : '\uD83D\uDD07'; }
        if (key === 'hostPanel') prefs.hostPanel = on;
        FF.savePrefs(prefs);
        applyPanelPref();
        openMenu();
        return;
      }
      if (!m) return;
      var what = m.dataset.m;
      $('dlg-menu').close();
      if (what === 'mod') openModDialog();
      else if (what === 'full') toggleFullscreen();
      else if (what === 'help') openHelp();
      else if (what === 'code') bigCode();
      else if (what === 'quit') { if (confirm('Leave this game? The game in progress will be lost.')) leave(); }
    });
    document.addEventListener('keydown', onKey);
  }

  function bigCode() {
    var room = engine.s.room;
    var dlg = $('dlg-help');
    var url = FF.joinLink(room.code);
    dlg.innerHTML = '<div class="dlg-h"><h2>Join the Game</h2><button class="dlg-x" type="button" data-close>&times;</button></div><div class="dlg-b" style="text-align:center">' +
      '<p>Open the player link on a phone, or scan:</p><div class="qr-box" style="margin:0 auto;width:220px">' + FF.qrSvg(url) + '</div><div class="room-code" style="margin-top:12px">' + esc(room.code) + '</div></div>';
    dlg.showModal();
  }

  function onKey(e) {
    if (!engine || $('screen-game').hidden) return;
    var tag = (e.target && e.target.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]') && e.key !== 'Escape') return;
    var k = e.key.toLowerCase();
    if (k === 'escape') { var d = document.querySelector('dialog[open]'); if (d) d.close(); else openMenu(); return; }
    if (k === ' ') { e.preventDefault(); exec('advance'); }
    else if (k === 'a') exec('buzz', [0]);
    else if (k === 'l') exec('buzz', [1]);
    else if (/^[1-8]$/.test(k)) exec('pick', [Number(k) - 1]);
    else if (k === 'x') exec('wrong');
    else if (k === 'u') exec('undo');
    else if (k === 'm') $('t-sound').click();
    else if (k === 'h') $('t-panel').click();
    else if (k === 'f') toggleFullscreen();
    else if (k === '?') openHelp();
  }

  global.FFGame = {
    start: start, resume: resume, stop: stop, leave: leave,
    modLinkUrl: function () { return modOpen().then(modLink); },
    active: function () { return !!engine; }
  };
})(window);
