/* The host panel: the same buttons on the game screen and on the moderator's phone.
 * html(s, meta) draws it from the full game state (answers included); bind(root, send) turns taps into commands. */
(function (global) {
  'use strict';

  var esc = global.FF.esc;

  function btn(cmd, args, label, cls, key) {
    return '<button type="button" class="btn ' + (cls || '') + '" data-cmd="' + cmd + '" data-args="' + esc(JSON.stringify(args || [])) + '">' + label + (key ? ' <kbd>' + key + '</kbd>' : '') + '</button>';
  }

  function answersList(s, pickable) {
    var q = s.q, b = s.boards[s.round];
    return '<ol class="hp-answers">' + b.answers.map(function (a, i) {
      var shown = q.revealed[i];
      var inner = '<span class="hp-rank">' + (i + 1) + '</span><span class="hp-text">' + esc(a.text) + '</span><span class="hp-pts">' + a.points + '</span>';
      if (pickable && !shown) return '<li><button type="button" class="hp-ans" data-cmd="pick" data-args="[' + i + ']">' + inner + '</button></li>';
      return '<li class="' + (shown ? 'is-shown' : '') + '"><span class="hp-ans">' + inner + '</span></li>';
    }).join('') + '</ol>';
  }

  function fmInputs(s) {
    var f = s.fmS, p = f.step === 'p1_input' ? 'p1' : f.step === 'p2_input' ? 'p2' : null;
    if (!p) return '';
    var other = p === 'p1' ? null : f.a.p1;
    return '<div class="hp-fm">' + s.fm.map(function (r, qi) {
      var cur = f.a[p][qi] == null ? -1 : f.a[p][qi];
      var opts = '<option value="-1"' + (cur === -1 ? ' selected' : '') + '>No answer / not on the board</option>' + r.answers.map(function (a, ai) {
        var taken = other && other[qi] === ai;
        return '<option value="' + ai + '"' + (cur === ai ? ' selected' : '') + (taken ? ' disabled' : '') + '>' + esc(a.text) + ' (' + a.points + ')' + (taken ? ' - already said' : '') + '</option>';
      }).join('');
      return '<label class="hp-fmq"><span>' + (qi + 1) + '. ' + esc(r.question) + '</span><select class="dropdown" data-fm="' + (p === 'p1' ? 1 : 2) + '" data-q="' + qi + '">' + opts + '</select></label>';
    }).join('') + '</div>';
  }

  /* Host-only: the question being revealed, what the player said, and the full answer list. */
  function fmRevealInfo(s) {
    var f = s.fmS, p = f.step === 'p1_reveal' ? 'p1' : f.step === 'p2_reveal' ? 'p2' : null;
    if (!p) return '';
    var n = s.fm.length;
    if (f.ri >= n) return '<p class="hp-who">' + (p === 'p1' ? 'Player 1' : 'Player 2') + ': all answers revealed</p>';
    var qi = f.ri;
    var r = s.fm[qi], idx = f.a[p][qi] == null ? -1 : f.a[p][qi];
    var said = idx >= 0 ? '#' + (idx + 1) + ' answer: ' + esc(r.answers[idx].text) + ' (' + r.answers[idx].points + ')' : 'Not on the board';
    var list = '<ol class="hp-answers">' + r.answers.map(function (a, i) {
      return '<li class="' + (i === idx ? 'is-shown' : '') + '"><span class="hp-ans"><span class="hp-rank">' + (i + 1) + '</span><span class="hp-text">' + esc(a.text) + '</span><span class="hp-pts">' + a.points + '</span></span></li>';
    }).join('') + '</ol>';
    return '<p class="hp-who">' + (p === 'p1' ? 'Player 1' : 'Player 2') + ' &middot; Next to reveal: Q' + (qi + 1) + '</p><p class="hp-q">' + esc(r.question) + '</p>' +
      '<p class="hp-who">They said &mdash; ' + said + '</p>' + list;
  }

  function html(s, meta) {
    meta = meta || {};
    var q = s.q, f = q.face, T = function (i) { return esc(s.teams[i].name); };
    var h = '<div class="hp-hint">' + esc(meta.hint || '') + '</div>';
    var main = '';
    switch (s.phase) {
      case 'intro':
        main = '<p class="hp-q">' + esc(s.boards[s.round].question) + '</p>' + answersList(s, false) + '<div class="hp-row">' + btn('advance', [], 'Start the Round', 'btn-primary', 'Space') + '</div>';
        break;
      case 'faceoff':
        main = '<p class="hp-q">' + esc(s.boards[s.round].question) + '</p>';
        if (f.step === 'buzz') {
          main += answersList(s, false) + '<div class="hp-row">' + btn('buzz', [0], T(0) + ' buzzed', 'btn-primary', 'A') + btn('buzz', [1], T(1) + ' buzzed', 'btn-primary', 'L') + '</div>';
        } else {
          var who = f.step === 'first' ? f.buzzer : 1 - f.buzzer;
          main += '<p class="hp-who">' + T(who) + ' &mdash; tap the answer they gave</p>' + answersList(s, true) + '<div class="hp-row">' + btn('wrong', [], 'Not on the board', 'bad', 'X') + '</div>';
        }
        break;
      case 'choice':
        main = '<p class="hp-who">' + T(q.winner) + ' won the face-off</p><div class="hp-row">' + btn('choose', ['play'], 'Play', 'good') + btn('choose', ['pass'], 'Pass', 'btn-primary') + '</div>' + answersList(s, false);
        break;
      case 'play':
        main = '<p class="hp-who">' + T(q.control) + ' is playing &middot; Strikes ' + q.strikes + '/3 &middot; Bank ' + q.bank + '</p>' + answersList(s, true) + '<div class="hp-row">' + btn('wrong', [], 'Strike', 'bad', 'X') + '</div>';
        break;
      case 'steal':
        main = '<p class="hp-who">' + T(1 - q.control) + ' can steal &middot; Bank ' + q.bank + '</p>' + answersList(s, true) + '<div class="hp-row">' + btn('wrong', [], 'Wrong', 'bad', 'X') + '</div>';
        break;
      case 'round_end': {
        var left = q.revealed.some(function (r) { return !r; });
        var last = s.round + 1 >= s.boards.length;
        main = answersList(s, false) + '<div class="hp-row">' + btn('advance', [], left ? 'Reveal the Rest' : (last ? (s.opts.fastMoney && s.fm.length ? 'On to Fast Money' : 'Finish the Game') : 'Next Round'), 'btn-primary', 'Space') + '</div>';
        break;
      }
      case 'fm_intro':
        main = '<div class="hp-row">' + btn('choose', [0], T(0) + ' plays Fast Money', s.teams[0].score >= s.teams[1].score ? 'btn-primary' : '') + btn('choose', [1], T(1) + ' plays Fast Money', s.teams[1].score >= s.teams[0].score ? 'btn-primary' : '') + '</div>' +
          '<div class="hp-row">' + btn('advance', [], 'Skip Fast Money', '') + '</div>';
        break;
      case 'fm': {
        var f2 = s.fmS;
        if (f2.step === 'p1_input' || f2.step === 'p2_input') {
          main = '<p class="hp-who">' + (f2.step === 'p1_input' ? 'Player 1' : 'Player 2') + ': pick what they said for each question</p>' + fmInputs(s) +
            '<div class="hp-row">' + btn('fmtimer', [], f2.deadline ? 'Stop Timer' : 'Start Timer (45s)', '') + btn('advance', [], 'Show the Answers', 'btn-primary', 'Space') + '</div>';
        } else if (f2.step === 'done') {
          main = '<p class="hp-who">Total ' + f2.total + ' of ' + f2.target + (f2.total >= f2.target ? ' &mdash; a winner!' : '') + '</p><div class="hp-row">' + btn('advance', [], 'Finish the Game', 'btn-primary', 'Space') + '</div>';
        } else {
          main = fmRevealInfo(s) + '<div class="hp-row">' + btn('advance', [], 'Reveal Next', 'btn-primary', 'Space') + '</div>';
        }
        break;
      }
      case 'over':
        main = '<p class="hp-who">Game over. Thanks for playing!</p>';
        break;
    }
    var tools = '<div class="hp-tools"><div class="hp-row">' + btn('undo', [], '&#8630; Undo', '', 'U') + (['intro', 'faceoff', 'choice', 'play', 'steal'].indexOf(s.phase) >= 0 ? '<button type="button" class="btn" data-confirm="End this round now? Nobody scores for it." data-cmd="skipRound" data-args="[]">Skip Round</button>' : '') + '</div>' +
      '<div class="hp-row hp-adjust">' + [0, 1].map(function (i) {
        return '<span>' + T(i) + ' ' + s.teams[i].score + '</span>' + btn('adjust', [i, -50], '&minus;50') + btn('adjust', [i, 50], '+50');
      }).join('') + '</div></div>';
    return h + main + tools;
  }

  function bind(root, send, onFm) {
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cmd]');
      if (!b || b.disabled) return;
      if (b.dataset.confirm && !global.confirm(b.dataset.confirm)) return;
      var args = [];
      try { args = JSON.parse(b.dataset.args || '[]'); } catch (err) { /* none */ }
      send(b.dataset.cmd, args);
    });
    root.addEventListener('change', function (e) {
      var sel = e.target.closest('select[data-fm]');
      if (sel) send('fm', [Number(sel.dataset.fm), Number(sel.dataset.q), Number(sel.value)]);
    });
  }

  global.FFControls = { html: html, bind: bind };
})(window);
