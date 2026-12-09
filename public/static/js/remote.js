/* Player devices, host side: the lobby on the setup screen and the live link from the game screen.
 * The game screen stays the referee. Buzzes from phones arrive as events, in the order the server got them,
 * and go through the same engine call as the host's keyboard. The game state is pushed back to the phones
 * without any answers in it. */
(function (global) {
  'use strict';

  var FF = global.FF, api = FF.api;

  function roomUrl(code, path, key, extra) {
    return '/api/rooms/' + encodeURIComponent(code) + path + '?key=' + encodeURIComponent(key) + (extra || '');
  }

  /* ------------------------------------------------------------------ lobby (setup screen) */

  function Lobby(onChange) {
    this.onChange = onChange;
    this.room = null;
    this.players = [];
    this.ver = -1;
    this.gen = 0;
    this.error = '';
  }

  Lobby.prototype.open = function () {
    var self = this, saved = null;
    if (this.room) { this._poll(); return Promise.resolve(this.room); }
    try { saved = JSON.parse(sessionStorage.getItem(FF.LOBBY_KEY)); } catch (e) { /* none */ }
    var check = saved && saved.code
      ? api('GET', roomUrl(saved.code, '/host', saved.hostKey, '&since=-1')).then(function (d) { self.players = d.players; return saved; })
      : Promise.reject(new Error('none'));
    return check.catch(function () { return api('POST', '/api/rooms'); }).then(function (room) {
      self.room = room;
      self.error = '';
      try { sessionStorage.setItem(FF.LOBBY_KEY, JSON.stringify(room)); } catch (e) { /* private mode */ }
      self.ver = -1;
      self._poll();
      self.onChange();
      return room;
    }).catch(function (e) { self.error = e.message; self.onChange(); });
  };

  /* Stop listening (leaving the setup screen). The room stays open so a refresh or return picks it up. */
  Lobby.prototype.pause = function () { this.gen++; };

  Lobby.prototype.close = function () {
    this.gen++;
    if (this.room) api('DELETE', roomUrl(this.room.code, '', this.room.hostKey)).catch(function () {});
    this.forget();
  };

  Lobby.prototype.forget = function () {
    this.gen++;
    this.room = null;
    this.players = [];
    try { sessionStorage.removeItem(FF.LOBBY_KEY); } catch (e) { /* ignore */ }
  };

  Lobby.prototype._poll = function () {
    var self = this, gen = ++this.gen;
    (function loop() {
      if (gen !== self.gen || !self.room) return;
      api('GET', roomUrl(self.room.code, '/host', self.room.hostKey, '&since=' + self.ver)).then(function (d) {
        if (gen !== self.gen) return;
        self.ver = d.ver;
        self.players = d.players;
        self.onChange();
        loop();
      }).catch(function (e) {
        if (gen !== self.gen) return;
        if (e.status === 404 || e.status === 403) { self.forget(); self.open(); return; }
        setTimeout(loop, 2000);
      });
    })();
  };

  Lobby.prototype.kick = function (id) {
    if (!this.room) return Promise.resolve();
    return api('POST', roomUrl(this.room.code, '/kick', this.room.hostKey), { id: id });
  };

  Lobby.prototype.move = function (id, team) {
    if (!this.room) return Promise.resolve();
    return api('POST', roomUrl(this.room.code, '/move', this.room.hostKey), { id: id, team: team });
  };

  /* Fix the roster and hand the room to the game. Resolves to the cfg.room the engine keeps. */
  Lobby.prototype.start = function () {
    var self = this, room = this.room;
    if (!room) return Promise.reject(new Error('The join code is not ready yet.'));
    return api('POST', roomUrl(room.code, '/start', room.hostKey)).then(function (d) {
      self.forget();
      return { code: room.code, hostKey: room.hostKey, roster: d.players.map(function (p) { return { slot: p.slot, name: p.name, team: p.team }; }) };
    });
  };

  /* ------------------------------------------------------------------ live link (game screen) */

  function Link(engine, hooks) {
    this.e = engine;
    this.hooks = hooks;       // { buzz(team, slot), onRoster(players) }
    this.room = engine.s.room;
    this.ver = -1;
    this.after = 0;
    this.gen = 0;
    this.pushing = false;
    this.dirty = false;
    this.players = [];
  }

  Link.prototype.attach = function (engine) { this.e = engine; };

  Link.prototype.start = function () {
    var self = this, gen = ++this.gen;
    this.push();
    (function loop() {
      if (gen !== self.gen) return;
      var r = self.room;
      api('GET', roomUrl(r.code, '/host', r.hostKey, '&since=' + self.ver + '&after=' + self.after)).then(function (d) {
        if (gen !== self.gen) return;
        if (d.seq < self.after) self.after = 0;   // the server restarted and numbering began again
        self.ver = d.ver;
        self.players = d.players;
        d.events.forEach(function (ev) {
          if (ev.seq <= self.after) return;
          self.after = ev.seq;
          if (ev.t === 'buzz') self.hooks.buzz(ev.value, ev.pid);
        });
        if (self.hooks.onRoster) self.hooks.onRoster(d.players);
        loop();
      }).catch(function (e) {
        if (gen !== self.gen) return;
        if (e.status === 404) {
          // The app restarted and forgot the room: bring it back so players can rejoin by name.
          api('POST', '/api/rooms/' + encodeURIComponent(r.code) + '/restore', { hostKey: r.hostKey, roster: r.roster || [] })
            .then(function () { self.ver = -1; self.after = 0; self.push(); loop(); })
            .catch(function () { setTimeout(loop, 3000); });
          return;
        }
        setTimeout(loop, 1500);
      });
    })();
  };

  Link.prototype.stop = function () { this.gen++; this.stopped = true; };

  Link.prototype.push = function () {
    var self = this;
    if (this.stopped) return;
    if (this.pushing) { this.dirty = true; return; }
    this.pushing = true;
    this.dirty = false;
    var failed = false;
    api('POST', roomUrl(this.room.code, '/state', this.room.hostKey), this.view())
      .catch(function () { failed = true; })
      .then(function () {
        self.pushing = false;
        if (failed || self.dirty) setTimeout(function () { self.push(); }, failed ? 1000 : 0);
      });
  };

  /* What the phones see: no question text and no answers. */
  Link.prototype.view = function () {
    var s = this.e.s, f = s.q.face;
    var v = {
      phase: s.phase, round: FF.roundLabel(s),
      teams: s.teams.map(function (t) { return { name: t.name, score: t.score }; }),
      control: s.phase === 'play' || s.phase === 'steal' ? s.q.control : null,
      strikes: s.q.strikes, bank: s.q.bank
    };
    if (s.phase === 'faceoff') v.face = { open: f.step === 'buzz', buzzer: f.buzzer };
    if (s.phase === 'choice') v.winner = s.q.winner;
    if (s.phase === 'over') v.winners = this.e.winners();
    if (s.phase === 'fm' && s.fmS) v.fmTeam = s.fmS.team;
    return v;
  };

  global.FFRemote = { Lobby: Lobby, Link: Link };
})(window);
