/* Sound effects, synthesised with Web Audio (no audio files). All of it is original to this app. */
(function (global) {
  'use strict';

  var ctx = null, enabled = true, master = null;

  function ensure() {
    if (!enabled) return false;
    if (!ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  function tone(freq, start, dur, o) {
    o = o || {};
    var osc = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + start;
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(o.slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain || 0.3, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  var SOUNDS = {
    // The big "ding" when an answer flips over.
    reveal: function () { tone(1318, 0, 0.5, { type: 'triangle', gain: 0.35 }); tone(1976, 0.02, 0.7, { type: 'sine', gain: 0.25 }); tone(2637, 0.04, 0.9, { type: 'sine', gain: 0.12 }); },
    // The low buzzer for a strike.
    strike: function () { tone(110, 0, 0.7, { type: 'sawtooth', gain: 0.35 }); tone(104, 0, 0.7, { type: 'square', gain: 0.2 }); },
    buzz: function () { tone(880, 0, 0.12, { type: 'square', gain: 0.25 }); tone(1175, 0.1, 0.25, { type: 'square', gain: 0.25 }); },
    facewon: function () { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, i * 0.09, 0.3, { type: 'triangle', gain: 0.3 }); }); },
    roundstart: function () { [392, 523, 659].forEach(function (f, i) { tone(f, i * 0.1, 0.35, { type: 'triangle', gain: 0.28 }); }); },
    roundwon: function () { [523, 659, 784, 1047, 1319].forEach(function (f, i) { tone(f, i * 0.1, 0.45, { type: 'triangle', gain: 0.3 }); }); },
    stealwon: function () { [784, 988, 1175, 1568].forEach(function (f, i) { tone(f, i * 0.08, 0.4, { type: 'square', gain: 0.2 }); }); },
    steal: function () { tone(330, 0, 0.18, { type: 'square', gain: 0.25 }); tone(247, 0.2, 0.3, { type: 'square', gain: 0.25 }); },
    fmhit: function () { tone(1568, 0, 0.35, { type: 'triangle', gain: 0.35 }); tone(2093, 0.05, 0.5, { type: 'sine', gain: 0.2 }); },
    fmmiss: function () { tone(220, 0, 0.35, { type: 'sawtooth', gain: 0.3, slideTo: 160 }); },
    fmwin: function () { [523, 659, 784, 1047, 784, 1047, 1319].forEach(function (f, i) { tone(f, i * 0.12, 0.4, { type: 'triangle', gain: 0.32 }); }); },
    fmlose: function () { [392, 330, 262].forEach(function (f, i) { tone(f, i * 0.22, 0.5, { type: 'sine', gain: 0.3 }); }); },
    timer: function () { tone(1000, 0, 0.08, { type: 'square', gain: 0.18 }); },
    gameover: function () { [523, 659, 784, 1047, 1319, 1568].forEach(function (f, i) { tone(f, i * 0.12, 0.6, { type: 'triangle', gain: 0.3 }); }); },
    tick: function () { tone(1400, 0, 0.04, { type: 'square', gain: 0.1 }); }
  };

  /* Optional sound files: drop an mp3 named after a cue (reveal.mp3, strike.mp3, ...) into public/static/sounds/ and it
   * replaces the built-in synthesised sound for that cue. Each file is probed once; no file means the synth plays. */
  var fileState = {};   // name -> 'checking' | 'yes' | 'no'
  var EXTS = ['mp3', 'wav', 'ogg', 'm4a'];

  function probe(name, i) {
    i = i || 0;
    if (i >= EXTS.length) { fileState[name] = 'no'; return; }
    var url = '/static/sounds/' + name + '.' + EXTS[i];
    fetch(url, { method: 'HEAD' }).then(function (r) {
      var type = r.headers.get('content-type') || '';
      if (r.ok && /audio|ogg|mpeg|wav|octet/i.test(type)) { fileState[name] = { url: url }; }
      else probe(name, i + 1);
    }, function () { probe(name, i + 1); });
  }

  function playFile(name) {
    var st = fileState[name];
    if (st === undefined) { fileState[name] = 'checking'; probe(name); return false; }
    if (!st || typeof st === 'string') return false;
    var a = new Audio(st.url);
    a.volume = 1;
    a.play().catch(function () { /* blocked or broken: nothing more to do */ });
    return true;
  }

  global.FFSound = {
    play: function (name) {
      if (!enabled) return;
      if (playFile(name)) return;
      if (!SOUNDS[name] || !ensure()) return;
      SOUNDS[name]();
    },
    setEnabled: function (on) { enabled = !!on; },
    isEnabled: function () { return enabled; },
    /* Browsers only allow sound after a tap; the game screen calls this from its first click or key press. */
    unlock: function () { ensure(); }
  };
})(window);
