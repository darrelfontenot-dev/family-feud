/* Family Feud rules engine: a plain state machine with undo. No DOM in here.
 *
 * A round goes: intro -> faceoff -> choice (play or pass) -> play (3 strikes) -> steal -> round_end.
 * After the last round the leading team can play Fast Money (fm_intro -> fm), then the game is over.
 * Everything the host does is one call to exec(name, args), so the keyboard, the on-screen host panel and the
 * moderator's phone all go through the same door. */
(function (global) {
  'use strict';

  var MAX_STRIKES = 3;
  var MAX_HISTORY = 60;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function other(t) { return 1 - t; }
  function isInt(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n; }

  function Engine(state) {
    this.s = state;
    this.history = [];
    this.onChange = function () {};
    this.onCue = function () {};
  }

  function freshRound(board) {
    return {
      revealed: board.answers.map(function () { return false; }),
      bank: 0, strikes: 0, control: null, winner: null, result: null, restRevealed: false, note: '',
      face: { step: 'buzz', buzzer: null, tries: [] }
    };
  }

  /* cfg: { title, teams: [name, name], rounds: [{question, answers}], fastMoney: [...], opts, room } */
  Engine.create = function (cfg) {
    var opts = Object.assign({ sound: true, multipliers: true, fastMoney: true, fmTarget: 200 }, cfg.opts || {});
    var boards = cfg.rounds.map(function (r) { return { question: r.question, answers: r.answers.slice(0, 8) }; });
    var s = {
      v: 1, title: cfg.title || 'Family Feud', opts: opts, room: cfg.room || null,
      teams: [0, 1].map(function (i) { return { name: (cfg.teams && cfg.teams[i]) || 'Team ' + (i + 1), score: 0 }; }),
      boards: boards,
      mults: boards.map(function (b, i) { return opts.multipliers ? (i === 3 ? 2 : i >= 4 ? 3 : 1) : 1; }),
      fm: (cfg.fastMoney || []).map(function (r) { return { question: r.question, answers: r.answers.slice(0, 8) }; }),
      phase: 'intro', round: 0, q: freshRound(boards[0]), fmS: null
    };
    return new Engine(s);
  };

  Engine.restore = function (json) {
    var s = typeof json === 'string' ? JSON.parse(json) : json;
    var e = new Engine(s);
    e.history = s.history || [];
    delete s.history;
    return e;
  };

  Engine.prototype.serialize = function () {
    var copy = Object.assign({}, this.s, { history: this.history });
    return JSON.stringify(copy);
  };

  Engine.prototype._snapshot = function () {
    this.history.push(JSON.stringify(this.s));
    if (this.history.length > MAX_HISTORY) this.history.shift();
  };
  Engine.prototype._cue = function (name, data) { this.onCue(name, data || {}); };
  Engine.prototype._emit = function () { this.onChange(this.s); };
  Engine.prototype.canUndo = function () { return this.history.length > 0; };

  Engine.prototype.undo = function () {
    if (!this.history.length) return false;
    this.s = JSON.parse(this.history.pop());
    this._cue('undo');
    this._emit();
    return true;
  };

  Engine.prototype.board = function () { return this.s.boards[this.s.round]; };
  Engine.prototype.mult = function () { return this.s.mults[this.s.round] || 1; };

  Engine.prototype.exec = function (name, args) {
    args = args || [];
    switch (name) {
      case 'advance': return this.advance();
      case 'buzz': return this.buzz(args[0]);
      case 'pick': return this.pick(args[0]);
      case 'wrong': return this.wrong();
      case 'choose': return this.choose(args[0]);
      case 'undo': return this.undo();
      case 'adjust': return this.adjust(args[0], args[1]);
      case 'skipRound': return this.skipRound();
      case 'fm': return this.fmSet(args[0], args[1], args[2]);
      case 'fmtimer': return this.fmTimer();
      default: return false;
    }
  };

  /* ---------------------------------------------------------------- main game */

  Engine.prototype.advance = function () {
    var s = this.s, q = s.q;
    switch (s.phase) {
      case 'intro':
        this._snapshot();
        s.phase = 'faceoff';
        this._cue('roundstart');
        break;
      case 'round_end':
        this._snapshot();
        if (q.revealed.some(function (r) { return !r; })) {
          q.revealed = q.revealed.map(function () { return true; });
          q.restRevealed = true;
          this._cue('revealrest');
        } else this._nextRound();
        break;
      case 'fm_intro':
        this._snapshot();
        s.phase = 'over';
        this._cue('gameover');
        break;
      case 'fm':
        return this._fmAdvance();
      case 'over':
      default:
        return false;
    }
    this._emit();
    return true;
  };

  Engine.prototype._nextRound = function () {
    var s = this.s;
    if (s.round + 1 < s.boards.length) {
      s.round += 1;
      s.q = freshRound(s.boards[s.round]);
      s.phase = 'intro';
      return;
    }
    if (s.opts.fastMoney && s.fm.length) { s.phase = 'fm_intro'; this._cue('roundend'); return; }
    s.phase = 'over';
    this._cue('gameover');
  };

  Engine.prototype.skipRound = function () {
    var s = this.s;
    if (['intro', 'faceoff', 'choice', 'play', 'steal'].indexOf(s.phase) < 0) return false;
    this._snapshot();
    this._nextRound();
    this._emit();
    return true;
  };

  Engine.prototype.buzz = function (team) {
    var s = this.s, f = s.q.face;
    if (s.phase !== 'faceoff' || f.step !== 'buzz' || (team !== 0 && team !== 1)) return false;
    this._snapshot();
    f.buzzer = team;
    f.step = 'first';
    this._cue('buzz', { team: team });
    this._emit();
    return true;
  };

  Engine.prototype._reveal = function (idx) {
    var q = this.s.q, a = this.board().answers[idx];
    q.revealed[idx] = true;
    q.bank += a.points;
    this._cue('reveal', { idx: idx, points: a.points });
  };

  Engine.prototype.pick = function (idx) {
    var s = this.s, q = s.q, f = q.face;
    if (!isInt(idx) || idx < 0 || idx >= q.revealed.length || q.revealed[idx]) return false;
    if (s.phase === 'faceoff' && (f.step === 'first' || f.step === 'second')) {
      this._snapshot();
      var team = f.step === 'first' ? f.buzzer : other(f.buzzer);
      this._reveal(idx);
      f.tries.push({ team: team, idx: idx });
      if (f.step === 'first' && idx === 0) this._faceWon(team);
      else if (f.step === 'first') f.step = 'second';
      else this._resolveFace();
    } else if (s.phase === 'play') {
      this._snapshot();
      this._reveal(idx);
      if (q.revealed.every(function (r) { return r; })) this._finish(q.control);
    } else if (s.phase === 'steal') {
      this._snapshot();
      this._reveal(idx);
      this._finish(other(q.control), true);
    } else return false;
    this._emit();
    return true;
  };

  Engine.prototype.wrong = function () {
    var s = this.s, q = s.q, f = q.face;
    if (s.phase === 'faceoff' && (f.step === 'first' || f.step === 'second')) {
      this._snapshot();
      var team = f.step === 'first' ? f.buzzer : other(f.buzzer);
      f.tries.push({ team: team, idx: -1 });
      this._cue('strike', { n: 1 });
      if (f.step === 'first') f.step = 'second'; else this._resolveFace();
    } else if (s.phase === 'play') {
      this._snapshot();
      q.strikes += 1;
      this._cue('strike', { n: q.strikes });
      if (q.strikes >= MAX_STRIKES) { s.phase = 'steal'; this._cue('steal'); }
    } else if (s.phase === 'steal') {
      this._snapshot();
      this._cue('strike', { n: 1 });
      this._finish(q.control, false);
    } else return false;
    this._emit();
    return true;
  };

  Engine.prototype._resolveFace = function () {
    var q = this.s.q, f = q.face, a = f.tries[0], b = f.tries[1];
    if (a.idx < 0 && b.idx < 0) {
      q.face = { step: 'buzz', buzzer: null, tries: [] };
      q.note = 'Nobody got it. Buzz in again.';
      return;
    }
    var win = a.idx < 0 ? b.team : b.idx < 0 ? a.team : (a.idx < b.idx ? a.team : b.team);
    this._faceWon(win);
  };

  Engine.prototype._faceWon = function (team) {
    var s = this.s;
    s.q.winner = team;
    s.q.note = '';
    s.phase = 'choice';
    this._cue('facewon', { team: team });
  };

  Engine.prototype.choose = function (v) {
    var s = this.s;
    if (s.phase === 'choice') {
      if (v !== 'play' && v !== 'pass') return false;
      this._snapshot();
      s.q.control = v === 'play' ? s.q.winner : other(s.q.winner);
      s.phase = 'play';
      this._cue('roundstart');
    } else if (s.phase === 'fm_intro') {
      if (v !== 0 && v !== 1) return false;
      this._snapshot();
      s.fmS = { team: v, target: s.opts.fmTarget || 200, step: 'p1_input', a: { p1: [], p2: [] }, ri: 0, deadline: null, total: 0 };
      s.phase = 'fm';
      this._cue('roundstart');
    } else return false;
    this._emit();
    return true;
  };

  Engine.prototype._finish = function (team, stolen) {
    var s = this.s, q = s.q, mult = this.mult();
    var points = q.bank * mult;
    s.teams[team].score += points;
    q.result = { team: team, points: points, bank: q.bank, mult: mult, stolen: !!stolen };
    s.phase = 'round_end';
    this._cue(stolen ? 'stealwon' : 'roundwon', { team: team });
  };

  Engine.prototype.adjust = function (team, delta) {
    delta = Number(delta);
    if ((team !== 0 && team !== 1) || !isFinite(delta) || !delta) return false;
    this._snapshot();
    this.s.teams[team].score += Math.round(delta);
    this._emit();
    return true;
  };

  Engine.prototype.winners = function () {
    var t = this.s.teams, top = Math.max(t[0].score, t[1].score);
    return t.map(function (x, i) { return x.score === top ? i : -1; }).filter(function (i) { return i >= 0; });
  };

  /* ---------------------------------------------------------------- Fast Money */

  Engine.prototype.fmSet = function (player, qi, idx) {
    var s = this.s, f = s.fmS;
    if (s.phase !== 'fm' || !f || (player !== 1 && player !== 2) || f.step !== 'p' + player + '_input') return false;
    if (!isInt(qi) || qi < 0 || qi >= s.fm.length || !isInt(idx) || idx < -1 || idx >= s.fm[qi].answers.length) return false;
    if (player === 2 && idx >= 0 && f.a.p1[qi] === idx) return false;   // the second player cannot repeat an answer
    this._snapshot();
    f.a['p' + player][qi] = idx;
    this._emit();
    return true;
  };

  Engine.prototype.fmTimer = function () {
    var f = this.s.fmS;
    if (this.s.phase !== 'fm' || !f || (f.step !== 'p1_input' && f.step !== 'p2_input')) return false;
    f.deadline = f.deadline ? null : Date.now() + (f.step === 'p1_input' ? 20000 : 25000);
    this._cue(f.deadline ? 'timer' : 'timerstop');
    this._emit();
    return true;
  };

  Engine.prototype._fmPoints = function (qi, idx) {
    return idx >= 0 && this.s.fm[qi] ? this.s.fm[qi].answers[idx].points : 0;
  };

  Engine.prototype.fmTotal = function () {
    var f = this.s.fmS, self = this, total = 0;
    if (!f) return 0;
    ['p1', 'p2'].forEach(function (p) {
      self.s.fm.forEach(function (_, qi) { total += self._fmPoints(qi, f.a[p][qi] == null ? -1 : f.a[p][qi]); });
    });
    return total;
  };

  Engine.prototype._fmAdvance = function () {
    var s = this.s, f = s.fmS, n = s.fm.length;
    this._snapshot();
    f.deadline = null;
    if (f.step === 'p1_input') { f.step = 'p1_reveal'; f.ri = 0; }
    else if (f.step === 'p1_reveal') {
      if (f.ri < n) { f.ri += 1; this._fmRevealCue('p1', f.ri - 1); }
      else { f.step = 'p2_input'; f.ri = 0; }
    } else if (f.step === 'p2_input') { f.step = 'p2_reveal'; f.ri = 0; }
    else if (f.step === 'p2_reveal') {
      if (f.ri < n) { f.ri += 1; this._fmRevealCue('p2', f.ri - 1); }
      else { f.step = 'done'; f.total = this.fmTotal(); this._cue(f.total >= f.target ? 'fmwin' : 'fmlose'); }
    } else if (f.step === 'done') { s.phase = 'over'; this._cue('gameover'); }
    this._emit();
    return true;
  };

  Engine.prototype._fmRevealCue = function (p, qi) {
    var idx = this.s.fmS.a[p][qi];
    this._cue(idx != null && idx >= 0 ? 'fmhit' : 'fmmiss', { points: this._fmPoints(qi, idx == null ? -1 : idx) });
  };

  /* A short line telling the host what is expected next. */
  Engine.prototype.hint = function () {
    var s = this.s, q = s.q, f = q.face, t = function (i) { return s.teams[i].name; };
    switch (s.phase) {
      case 'intro': return 'Read the question, then start the round';
      case 'faceoff':
        if (f.step === 'buzz') return q.note || 'Face-off: who buzzed first?';
        if (f.step === 'first') return t(f.buzzer) + ' answers';
        return t(other(f.buzzer)) + ' answers';
      case 'choice': return t(q.winner) + ' won the face-off: play or pass?';
      case 'play': return t(q.control) + ' is playing (' + q.strikes + ' of 3 strikes)';
      case 'steal': return t(other(q.control)) + ' can steal: one guess';
      case 'round_end': return q.result ? t(q.result.team) + ' wins ' + q.result.points + ' points' : '';
      case 'fm_intro': return 'Pick the team that plays Fast Money';
      case 'fm': return { p1_input: 'Player 1: enter the answers', p1_reveal: 'Reveal player 1\'s answers', p2_input: 'Player 2: enter the answers', p2_reveal: 'Reveal player 2\'s answers', done: 'Fast Money is done' }[s.fmS.step] || '';
      case 'over': return 'Game over';
      default: return '';
    }
  };

  global.FeudEngine = Engine;
})(window);
