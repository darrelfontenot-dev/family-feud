/* Player screen (?join=CODE): a phone or laptop joins with a code, picks a team and buzzes in for the face-off. */
(function (global) {
  'use strict';

  var FF = global.FF, esc = FF.esc, api = FF.api;
  var KEY = 'ff.player.v1';
  var root = null, me = null, view = null, started = false, players = [], ver = -1, gen = 0;
  var pressed = false, lastFaceKey = '', teamPick = null, joinError = '';
  var teamNames = ['Team 1', 'Team 2'];

  function save() { try { localStorage.setItem(KEY, JSON.stringify(me)); } catch (e) { /* private mode */ } }

  function mount(el, code) {
    root = el;
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* none */ }
    if (saved && saved.token && (!code || saved.code === code.toUpperCase())) {
      me = saved;
      render();
      poll(++gen);
    } else {
      me = { code: (code || '').toUpperCase(), token: null, name: '', team: null };
      render();
    }
  }

  function teamName(i) { return view && view.teams && view.teams[i] ? view.teams[i].name : teamNames[i]; }

  /* ------------------------------------------------------------------ join */

  function joinForm() {
    var t = teamPick;
    return '<div class="pl-shell"><div class="pl-brand">FAMILY FEUD</div><form class="pl-card" id="pl-join" autocomplete="off">' +
      '<h1>Join the Game</h1>' +
      '<label for="pl-code">Game code</label><input id="pl-code" class="pl-input pl-code" maxlength="4" value="' + esc(me.code) + '" autocapitalize="characters" spellcheck="false">' +
      '<label for="pl-name">Your name</label><input id="pl-name" class="pl-input" maxlength="20" value="' + esc(me.name) + '">' +
      '<label>Your team</label><div class="pl-teams"><button type="button" class="pl-team t0' + (t === 0 ? ' on' : '') + '" data-team="0">Team 1</button><button type="button" class="pl-team t1' + (t === 1 ? ' on' : '') + '" data-team="1">Team 2</button></div>' +
      '<button class="pl-btn" type="submit">Join</button><p class="pl-err">' + esc(joinError) + '</p></form></div>';
  }

  function submitJoin() {
    var code = root.querySelector('#pl-code').value.trim().toUpperCase(), name = root.querySelector('#pl-name').value.trim();
    me.code = code; me.name = name;
    if (code.length !== 4) { joinError = 'The game code has 4 letters.'; return render(); }
    if (!name) { joinError = 'Type your name.'; return render(); }
    if (teamPick == null) { joinError = 'Pick a team.'; return render(); }
    joinError = '';
    api('POST', '/api/rooms/' + encodeURIComponent(code) + '/join', { name: name, team: teamPick, token: me.token || undefined }).then(function (r) {
      me = { code: code, token: r.token, name: r.name, team: r.team, id: r.id };
      save();
      ver = -1;
      render();
      poll(++gen);
    }, function (e) { joinError = e.message; render(); });
  }

  /* ------------------------------------------------------------------ live */

  function poll(g) {
    if (g !== gen || !me || !me.token) return;
    api('GET', '/api/rooms/' + encodeURIComponent(me.code) + '/player?token=' + encodeURIComponent(me.token) + '&since=' + ver).then(function (d) {
      if (g !== gen) return;
      ver = d.ver;
      started = d.started;
      players = d.players;
      view = d.state;
      me.team = d.me.team; me.slot = d.me.slot; me.name = d.me.name;
      render();
      poll(g);
    }, function (e) {
      if (g !== gen) return;
      if (e.status === 403 || e.status === 404) {
        try { localStorage.removeItem(KEY); } catch (x) { /* ignore */ }
        me = { code: me.code, token: null, name: me.name, team: null };
        joinError = e.message;
        render();
        return;
      }
      setTimeout(function () { poll(g); }, 2000);
    });
  }

  function buzzState() {
    var f = view && view.face;
    if (!started || !view || view.phase !== 'faceoff' || !f) return { cls: 'wait', big: '', small: '' };
    var key = view.round + ':' + (f.open ? 'open' : 'closed');
    if (key !== lastFaceKey) { lastFaceKey = key; pressed = false; }
    if (f.open) return pressed ? { cls: 'sent', big: 'Buzzed!', small: 'Waiting to see if you were first\u2026' } : { cls: 'live', big: 'BUZZ!', small: 'Tap as fast as you can', press: true };
    if (f.buzzer === me.team) return { cls: 'you', big: 'You\u2019re up!', small: esc(teamName(f.buzzer)) + ' buzzed first. Answer out loud!' };
    return { cls: 'other', big: 'Too slow', small: esc(teamName(f.buzzer)) + ' buzzed first.' };
  }

  function message() {
    if (!started) return 'You\u2019re in! Waiting for the host to start the game\u2026';
    if (!view) return 'Look at the main screen.';
    var T = function (i) { return teamName(i); };
    switch (view.phase) {
      case 'intro': return 'Get ready for the next round!';
      case 'faceoff': return '';
      case 'choice': return T(view.winner) + ' won the face-off and is choosing: play or pass.';
      case 'play': return T(view.control) + (view.control === me.team ? ' (your team) is playing. Help them out!' : ' is playing.') + ' Strikes: ' + view.strikes + ' of 3.';
      case 'steal': return view.control === me.team ? 'Three strikes! The other team can steal. Fingers crossed\u2026' : 'STEAL! Your team gets one guess to take the bank!';
      case 'round_end': return 'Round over. Check the main screen!';
      case 'fm_intro': return 'Fast Money is next!';
      case 'fm': return T(view.fmTeam) + ' is playing Fast Money' + (view.fmTeam === me.team ? ' \u2014 that\u2019s your team!' : '.');
      case 'over': return view.winners && view.winners.length === 1 ? (view.winners[0] === me.team ? 'Your team won! \uD83C\uDF89' : T(view.winners[0]) + ' won. Great game!') : 'It\u2019s a tie!';
      default: return '';
    }
  }

  function liveView() {
    var b = buzzState(), mine = me.team;
    var scores = view && view.teams ? '<ul class="pl-scores">' + view.teams.map(function (t, i) {
      return '<li class="' + (i === mine ? 'mine' : '') + '"><span>' + esc(t.name) + '</span><b>' + t.score + '</b></li>';
    }).join('') + '</ul>' : '';
    var buzzer = started && view && view.phase === 'faceoff'
      ? '<button type="button" class="pl-buzz is-' + b.cls + '" id="pl-buzz"' + (b.press ? '' : ' aria-disabled="true"') + '><span class="pl-big">' + esc(b.big) + '</span><span class="pl-small">' + b.small + '</span></button>'
      : '';
    return '<div class="pl-shell pl-live"><header class="pl-top"><div><div class="pl-me">' + esc(me.name) + '</div><div class="pl-round">' + esc(teamName(mine)) + (view ? ' \u00b7 ' + esc(view.round) : '') + '</div></div></header>' +
      '<main class="pl-main">' + buzzer + '<p class="pl-msg">' + esc(message()) + '</p></main>' + scores +
      '<footer class="pl-foot">Game ' + esc(me.code) + ' &middot; <button type="button" class="pl-link" data-pl="leave">Leave</button></footer></div>';
  }

  function render() {
    if (!root) return;
    root.innerHTML = me && me.token ? liveView() : joinForm();
  }

  function onClick(e) {
    var t = e.target.closest('[data-team]');
    if (t) { teamPick = Number(t.dataset.team); me.name = (root.querySelector('#pl-name') || {}).value || me.name; me.code = (root.querySelector('#pl-code') || {}).value || me.code; render(); return; }
    if (e.target.closest('#pl-buzz')) {
      var b = buzzState();
      if (!b.press) return;
      pressed = true;
      if (navigator.vibrate) navigator.vibrate(30);
      render();
      api('POST', '/api/rooms/' + encodeURIComponent(me.code) + '/buzz', { token: me.token }).catch(function () { pressed = false; render(); });
      return;
    }
    if (e.target.closest('[data-pl="leave"]')) {
      if (!confirm('Leave this game?')) return;
      gen++;
      try { localStorage.removeItem(KEY); } catch (x) { /* ignore */ }
      me = { code: me.code, token: null, name: me.name, team: null };
      render();
    }
  }

  function init(el) {
    root = el;
    el.addEventListener('click', onClick);
    el.addEventListener('submit', function (e) { e.preventDefault(); submitJoin(); });
    // A buzz should register on touch-down, not after the finger lifts.
    el.addEventListener('pointerdown', function (e) {
      if (e.target.closest('#pl-buzz')) { e.preventDefault(); onClick(e); }
    });
  }

  global.FFPlayer = { init: init, mount: mount };
})(window);
