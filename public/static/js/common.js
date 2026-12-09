/* Small helpers shared by every Family Feud screen. */
(function (global) {
  'use strict';

  var FF = {};

  FF.esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  FF.ADMIN_KEY = 'ff.admin.v1';
  FF.SAVE_KEY = 'ff.save.v1';
  FF.PREFS_KEY = 'ff.prefs.v1';
  FF.MOD_KEY = 'ff.modfeed.v1';
  FF.LOBBY_KEY = 'ff.lobby.v1';

  /* The admin password (saved by the Manage surveys unlock prompt) rides along on admin calls. */
  var nativeFetch = global.fetch.bind(global);
  global.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/^\/api\/(admin|me)/.test(url)) {
      var key = '';
      try { key = localStorage.getItem(FF.ADMIN_KEY) || ''; } catch (e) { /* storage blocked */ }
      if (key) { init = Object.assign({}, init); init.headers = Object.assign({}, init.headers, { 'x-admin-key': key }); }
    }
    return nativeFetch(input, init);
  };

  /* JSON request helper; errors carry the server's message and the HTTP status. */
  FF.api = function (method, url, body) {
    return fetch(url, {
      method: method, cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok) { var e = new Error(b.detail || 'Request failed (' + r.status + ')'); e.status = r.status; throw e; }
        return b;
      });
    });
  };

  FF.loadPrefs = function () {
    try { return JSON.parse(localStorage.getItem(FF.PREFS_KEY)) || {}; } catch (e) { return {}; }
  };
  FF.savePrefs = function (p) {
    try { localStorage.setItem(FF.PREFS_KEY, JSON.stringify(p)); } catch (e) { /* storage full or blocked */ }
  };

  /* Returns an <svg> QR code (as HTML) for the text, or '' when it cannot be encoded. */
  FF.qrSvg = function (text) {
    try {
      var qr = global.qrcode(0, 'M');
      qr.addData(String(text));
      qr.make();
      return qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
    } catch (e) { return ''; }
  };

  FF.roundLabel = function (s) {
    if (s.phase === 'fm_intro' || s.phase === 'fm') return 'FAST MONEY';
    if (s.phase === 'over') return 'GAME OVER';
    var m = s.mults[s.round] || 1;
    return 'ROUND ' + (s.round + 1) + (m > 1 ? ' \u00b7 ' + (m === 2 ? 'DOUBLE' : 'TRIPLE') + ' POINTS' : '');
  };

  FF.joinLink = function (code) { return location.origin + location.pathname + '?join=' + encodeURIComponent(code); };

  global.FF = FF;
})(window);
