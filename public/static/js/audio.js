/* Sound effects: the mp3 files in public/static/sounds/ where mapped below, otherwise synthesised with Web Audio. */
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

  /* Sound files in public/static/sounds/ that play for each cue. A cue not listed here uses the synthesised sound;
   * null means the cue is silent (the steal chance follows a strike, which already played the buzzer). */
  var DIR = '/static/sounds/';
  var FILES = {
    intro: 'intro-family-feud.mp3',
    roundstart: 'family-feud-you-said.mp3',
    buzz: 'family-feud-answer-buzzer.mp3',
    reveal: 'family-feud-good-answer.mp3',
    strike: 'family-feud-wrong-answer-buzzer.mp3',
    steal: null,
    facewon: 'family-feud-ding.mp3',
    roundwon: 'family-feud-win-sound-effect.mp3',
    stealwon: 'family-feud-win-sound-effect.mp3',
    gameover: 'family-feud-win-sound-effect.mp3',
    fmhit: 'family-feud-ding.mp3',
    fmmiss: 'family-feud-wrong-answer-buzzer.mp3',
    fmwin: 'fast-money-round-win-family-feud.mp3'
  };
  var audios = {};      // file -> preloaded Audio
  var current = null;   // the long intro/jingle currently playing

  function load(file) {
    if (!audios[file]) { audios[file] = new Audio(DIR + file); audios[file].preload = 'auto'; }
    return audios[file];
  }

  function playFile(name) {
    if (!Object.prototype.hasOwnProperty.call(FILES, name)) return false;
    var file = FILES[name];
    if (current) { current.pause(); current = null; }   // a new cue cuts off the intro
    if (!file) return true;
    var a = load(file).cloneNode();
    a.volume = 1;
    if (name === 'intro') current = a;
    var p = a.play();
    if (p && p.catch) p.catch(function () {
      // Autoplay was blocked: start the intro on the first tap or key press instead.
      if (name !== 'intro' || current !== a) return;
      var retry = function () {
        document.removeEventListener('pointerdown', retry, true);
        document.removeEventListener('keydown', retry, true);
        if (current === a && enabled) a.play().catch(function () {});
      };
      document.addEventListener('pointerdown', retry, true);
      document.addEventListener('keydown', retry, true);
    });
    return true;
  }

  global.FFSound = {
    preload: function () { Object.keys(FILES).forEach(function (k) { if (FILES[k]) load(FILES[k]); }); },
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
