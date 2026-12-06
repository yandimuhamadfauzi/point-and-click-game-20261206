'use strict';
/* The Clockwork Attic — a point-and-click adventure.
   Wren, a clockmaker's apprentice, must repair the Great Clock before midnight.
   All art is drawn procedurally on canvas; all sound is WebAudio. No network. */
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = 1280, H = 800;

/* ---------- deterministic RNG (seeded, so screenshots are stable) ---------- */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261206);

/* ---------- tiny audio: WebAudio chimes, ticks, clicks (no files) ---------- */
let audioCtx = null, muted = false;
function beep(freq, dur, type, vol, when) {
  if (muted || !audioCtx) return;
  const t = audioCtx.currentTime + (when || 0);
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type || 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(vol || 0.08, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(audioCtx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function sfx(name) {
  if (muted) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (name === 'click') beep(660, 0.06, 'triangle', 0.05);
    else if (name === 'pickup') { beep(523, 0.09, 'sine', 0.07); beep(784, 0.12, 'sine', 0.07, 0.08); }
    else if (name === 'unlock') { beep(392, 0.1, 'square', 0.04); beep(523, 0.1, 'square', 0.04, 0.09); beep(659, 0.16, 'square', 0.04, 0.18); }
    else if (name === 'wrong') beep(180, 0.15, 'sawtooth', 0.03);
    else if (name === 'tick') beep(1200, 0.03, 'square', 0.02);
    else if (name === 'chime') [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.5, 'sine', 0.08, i * 0.22));
  } catch (e) { /* audio unavailable: play silent */ }
}

/* ---------- game state ---------- */
const state = {
  started: false, won: false, winTime: 0,
  scene: 'attic',
  clicks: 0, hintsLeft: 3, hintsUsed: 0,
  startAt: 0, itemsFound: 0,
  inv: ['key', 'oil'],
  selected: null,
  flags: {
    chestUnlocked: false, gearTaken: false,
    hatchOiled: false, mainspringTaken: false,
    lensTaken: false, codeKnown: false,
    comboSolved: false, escapementTaken: false,
    gearPlaced: false, mainspringPlaced: false, escapementPlaced: false,
    clockExamined: false, portraitExamined: false, rugExamined: false,
    blueprintExamined: false, toolboxExamined: false,
  },
  dlg: { who: 'Tick', text: "Mrrp. The Great Clock stopped at 11:47, and midnight is coming. Its heart is missing three pieces, you know." },
  hover: null, hoverBtn: null,
  time: 0, shotMode: null,
};
const ITEMS = {
  key:        { name: 'Brass Key',     short: 'Brass Key',  desc: 'A small brass key, warm from Wren\'s pocket.' },
  oil:        { name: 'Oil Can',       short: 'Oil Can',    desc: 'Clock oil. Smells of metal and patience.' },
  gear:       { name: 'Brass Gear',    short: 'Brass Gear', desc: 'A toothed brass gear, the clock\'s first missing piece.' },
  mainspring: { name: 'Mainspring',    short: 'Mainspring', desc: 'A coiled steel mainspring, still springy.' },
  lens:       { name: 'Star Lens',     short: 'Star Lens',  desc: 'A polished lens. It catches the moonlight oddly.' },
  escapement: { name: 'Escapement Wheel', short: 'Escapement', desc: 'A delicate wheel with pointed teeth. The final piece.' },
};
function partsPlaced() {
  return (state.flags.gearPlaced ? 1 : 0) + (state.flags.mainspringPlaced ? 1 : 0) + (state.flags.escapementPlaced ? 1 : 0);
}
function say(who, text) { state.dlg = { who, text }; }
function addItem(id) {
  if (!state.inv.includes(id)) { state.inv.push(id); state.itemsFound++; }
}
function removeItem(id) {
  const i = state.inv.indexOf(id);
  if (i >= 0) state.inv.splice(i, 1);
  if (state.selected === id) state.selected = null;
}
function giveHint() {
  if (state.hintsLeft <= 0) { say('Tick', 'No more hints, kitten. My whiskers are tired.'); return; }
  state.hintsLeft--; state.hintsUsed++;
  const f = state.flags;
  let h;
  if (!f.chestUnlocked) h = 'That locked chest in the attic is begging for a key. You are carrying one, aren\'t you?';
  else if (!f.gearTaken) h = 'Open the chest, Wren. Something brass glints inside.';
  else if (!f.hatchOiled) h = 'Something rusted squeaks under the workbench. Oil fixes squeaks. Oil fixes most things.';
  else if (!f.mainspringTaken) h = 'The hatch under the bench is open now. Reach in, gently.';
  else if (!f.lensTaken) h = 'Tick\'s favourite plant pot on the balcony hides more than soil. Cats know these things.';
  else if (!f.codeKnown) h = 'Put the lens in the telescope and look at the stars. They spell a number: 3-1-4.';
  else if (!f.comboSolved) h = 'The chest has a secret drawer with a combination dial. The stars told you the code.';
  else if (!f.escapementTaken) h = 'The secret drawer is open. Take the last piece, then feed the clock.';
  else h = 'All three pieces are yours! The Great Clock in the attic is waiting. Place them in, one by one.';
  say('Tick', h); sfx('click');
}

/* ---------- hotspots: x, y, radius, label, examine text, use logic ---------- */
const HOTSPOTS = {
  attic: [
    { id: 'clock', x: 640, y: 300, r: 95, label: 'Great Clock',
      look: 'The Great Clock. Its hands are frozen at 11:47, and its heart — three brass pieces — is gone.',
      use: function (item) {
        const f = state.flags;
        if (item === 'gear' && !f.gearPlaced) { f.gearPlaced = true; removeItem('gear'); say('Wren', 'The brass gear slots home with a satisfying click. One down!'); sfx('unlock'); checkWin(); return true; }
        if (item === 'mainspring' && !f.mainspringPlaced) { f.mainspringPlaced = true; removeItem('mainspring'); say('Wren', 'The mainspring coils into place. It hums, faintly, like a held breath.'); sfx('unlock'); checkWin(); return true; }
        if (item === 'escapement' && !f.escapementPlaced) { f.escapementPlaced = true; removeItem('escapement'); say('Wren', 'The escapement wheel spins once, twice — and catches. That\'s the last piece!'); sfx('unlock'); checkWin(); return true; }
        if (item) { say('Tick', 'Mrrp. That doesn\'t belong in the clock. The clock wants its own three pieces, nothing else.'); sfx('wrong'); return true; }
        if (partsPlaced() === 3) { say('Wren', 'It\'s whole again. Listen — it\'s about to strike!'); return true; }
        if (!f.clockExamined) { f.clockExamined = true; say('Wren', 'Three empty sockets stare back at me: a gear, a mainspring, and an escapement wheel. I can find them. I must.'); }
        else say('Tick', 'Three missing pieces: gear, mainspring, escapement wheel. ' + partsPlaced() + ' of 3 found their home.');
        return true;
      } },
    { id: 'bookshelf', x: 165, y: 330, r: 75, label: 'Bookshelf',
      look: 'Clockmaker\'s manuals, star charts, and a very dusty copy of "Gears for Beginners". Nothing loose — I already pocketed the brass key from here.',
      use: function (item) { if (item) { say('Tick', 'Books don\'t eat keys, Wren. Try the chest.'); sfx('wrong'); } else say('Wren', this.look); return true; } },
    { id: 'chest', x: 1010, y: 560, r: 80, label: 'Locked Chest',
      look: 'A brass-bound chest. Locked tight, and there\'s a little combination dial on its side, too. Two locks, one chest.',
      use: function (item) {
        const f = state.flags;
        if (item === 'key' && !f.chestUnlocked) {
          f.chestUnlocked = true; removeItem('key');
          say('Wren', 'The key turns! Inside: a brass gear, wrapped in velvet. The clock\'s first piece!'); sfx('unlock');
          addItem('gear'); return true;
        }
        if (!f.chestUnlocked) { say('Tick', 'Locked. And before you ask — yes, the key in your pocket fits. Cats notice these things.'); return true; }
        if (f.chestUnlocked && !f.comboSolved) {
          if (state.flags.codeKnown) {
            f.comboSolved = true;
            say('Wren', '3-1-4… the secret drawer clicks open! An escapement wheel, delicate as a snowflake.'); sfx('unlock');
            addItem('escapement'); return true;
          }
          say('Wren', 'The main chest is open, but a secret drawer with a combination dial stays shut. It needs a three-number code.'); return true;
        }
        say('Wren', 'The chest is empty now. Both of its secrets are mine.'); return true;
      } },
    { id: 'window', x: 1010, y: 210, r: 70, label: 'Moonlit Window',
      look: 'Moonlight spills across the floorboards. Beyond the glass: the balcony, the night sky, and somewhere out there, stars that know a secret.',
      use: function (item) { if (item) { say('Tick', 'Don\'t throw things out the window, Wren.'); sfx('wrong'); } else { say('Wren', 'The balcony door is just beside the window. The night air smells of rain and possibility.'); } return true; } },
    { id: 'rug', x: 640, y: 600, r: 70, label: 'Worn Rug',
      look: 'A rug worn thin by a hundred years of clockmakers pacing. Under one corner: dust, a lost button, and nothing else.',
      use: function (item) { if (item) { say('Tick', 'The rug has suffered enough.'); sfx('wrong'); } else { if (!state.flags.rugExamined) { state.flags.rugExamined = true; say('Wren', 'Just dust and a button. Though… the button is shaped like a tiny gear. Cute. Not useful.'); } else say('Wren', 'Still just a rug. Still just dust.'); } return true; } },
    { id: 'portrait', x: 330, y: 190, r: 55, label: 'Portrait',
      look: 'Great-Grandmother Ada, the clockmaker who built the Great Clock. Her painted eyes seem to say: "Well? Get on with it, child."',
      use: function (item) { if (item) { say('Tick', 'Great-Grandmother Ada does not want your oil can.'); sfx('wrong'); } else { if (!state.flags.portraitExamined) { state.flags.portraitExamined = true; say('Wren', '"Well? Get on with it, child." Right. Right! I\'m going.'); } else say('Wren', 'Ada\'s eyes follow me. No pressure. Only the fate of every clock in town.'); } return true; } },
  ],
  workshop: [
    { id: 'workbench', x: 640, y: 420, r: 100, label: 'Workbench',
      look: 'The workbench: screwdrivers in a row, a half-finished cuckoo clock, and a rusted iron hatch set into its side.',
      use: function (item) { if (item) { say('Tick', 'The bench is for working, not for feeding.'); sfx('wrong'); } else say('Wren', this.look); return true; } },
    { id: 'hatch', x: 640, y: 590, r: 60, label: 'Rusted Hatch',
      look: 'A small iron hatch under the bench, rusted shut. Something glints faintly through the gap.',
      use: function (item) {
        const f = state.flags;
        if (item === 'oil' && !f.hatchOiled) {
          f.hatchOiled = true;
          say('Wren', 'A drop of oil, a wiggle, and — creak! The hatch swings open. A coiled mainspring lies inside!'); sfx('unlock');
          addItem('mainspring'); return true;
        }
        if (!f.hatchOiled) { say('Tick', 'Rusted shut. Oil, Wren. You are literally carrying oil.'); return true; }
        say('Wren', 'The hatch is open and empty. The mainspring is safe in my pocket.'); return true;
      } },
    { id: 'toolbox', x: 220, y: 480, r: 70, label: 'Toolbox',
      look: 'A red toolbox, neatly organised. Wren\'s master would be proud. Nothing missing, nothing extra.',
      use: function (item) { if (item) { say('Tick', 'Tools stay in the box. That is the rule.'); sfx('wrong'); } else { if (!state.flags.toolboxExamined) { state.flags.toolboxExamined = true; say('Wren', 'Every tool in its place. If only the clock were this tidy.'); } else say('Wren', 'Still tidy. Still a toolbox.'); } return true; } },
    { id: 'blueprint', x: 1010, y: 230, r: 70, label: 'Blueprint',
      look: 'The Great Clock\'s blueprint, pinned to the wall. Three parts circled in red: gear, mainspring, escapement wheel. So that\'s the shopping list.',
      use: function (item) { if (item) { say('Tick', 'You cannot oil a drawing, Wren.'); sfx('wrong'); } else { if (!state.flags.blueprintExamined) { state.flags.blueprintExamined = true; say('Wren', 'The blueprint confirms it: three missing pieces. Gear, mainspring, escapement wheel.'); } else say('Wren', 'Gear. Mainspring. Escapement wheel. Got it, blueprint. Got it.'); } return true; } },
    { id: 'gears', x: 1010, y: 520, r: 65, label: 'Jar of Gears',
      look: 'A jar of spare gears. All the wrong sizes, of course. The universe has a sense of humour.',
      use: function (item) { if (item) { say('Tick', 'Wrong gears, right jar. Leave them.'); sfx('wrong'); } else say('Wren', 'Spare gears, every size except the one I need. Typical.'); return true; } },
  ],
  balcony: [
    { id: 'telescope', x: 420, y: 330, r: 85, label: 'Telescope',
      look: 'A brass telescope pointed at the stars. Its lens is missing — the view is all blur.',
      use: function (item) {
        const f = state.flags;
        if (item === 'lens' && !f.codeKnown) {
          f.codeKnown = true; removeItem('lens');
          say('Wren', 'The lens clicks in! Through it, three stars burn bright: 3… 1… 4. A code! The chest\'s secret drawer wants 3-1-4!'); sfx('unlock');
          return true;
        }
        if (!f.lensTaken) { say('Tick', 'No lens, no stars. Something round and glassy is hiding in the plant pot. Trust me. I\'m a cat.'); return true; }
        if (!f.codeKnown) { say('Wren', 'The telescope needs its lens. I have it — let me fit it in.'); return true; }
        say('Wren', 'Through the lens, the stars still spell 3-1-4. The chest\'s combination. I won\'t forget it.'); return true;
      } },
    { id: 'plant', x: 880, y: 560, r: 65, label: 'Potted Plant',
      look: 'A stubborn little plant in a clay pot. Its soil has been disturbed recently. By paws, perhaps.',
      use: function (item) {
        if (!state.flags.lensTaken) {
          state.flags.lensTaken = true;
          say('Wren', 'Buried in the soil: a polished star lens! Tick, you clever cat — you knew all along.'); sfx('pickup');
          addItem('lens'); return true;
        }
        if (item) { say('Tick', 'The plant has given all it has to give.'); sfx('wrong'); }
        else say('Wren', 'Just a plant now. A plant with excellent taste in hiding places.'); return true;
      } },
    { id: 'tick', x: 1080, y: 420, r: 60, label: 'Tick the Cat',
      look: 'Tick, a ginger cat with a crooked tail, sits on the railing washing his face like the fate of the town\'s clocks is not his problem. (It is. He knows it. He does not care.)',
      use: function (item) {
        if (item) { say('Tick', 'Mrrp? For me? No — for the clock, Wren. The clock.'); sfx('wrong'); return true; }
        const lines = [
          'Mrrp. You\'re doing fine. Probably. Cats can\'t be sure. We\'re cats.',
          'The moon is full, the clock is broken, and you smell of oil. A perfect night, really.',
          'If the clock strikes twelve unrepaired, every clock in town stops. No pressure. Mrrp.',
        ];
        say('Tick', lines[state.clicks % lines.length]); sfx('tick'); return true;
      } },
    { id: 'lantern', x: 180, y: 420, r: 55, label: 'Lantern',
      look: 'A paper lantern, warm and swaying. Its light keeps the moths busy and the dark at bay.',
      use: function (item) { if (item) { say('Tick', 'The lantern is lit. It is fine. Leave it.'); sfx('wrong'); } else say('Wren', 'The lantern sways gently. Somewhere below, the town sleeps — trusting me to fix its clock.'); return true; } },
    { id: 'railing', x: 740, y: 500, r: 60, label: 'Balcony Railing',
      look: 'The railing overlooks the sleeping town. Every rooftop, every window — and every clock, all stopped, all waiting.',
      use: function (item) { if (item) { say('Tick', 'Don\'t drop it. The town below would not forgive you.'); sfx('wrong'); } else say('Wren', 'All those clocks, all stopped at 11:47. Midnight is coming. I have to hurry.'); return true; } },
  ],
};
const SCENE_NAMES = { attic: 'The Attic', workshop: 'The Workshop', balcony: 'The Balcony' };
const SCENE_EXITS = {
  attic: [
    { label: '◀ Workshop', x: 20, y: 300, w: 110, h: 44, to: 'workshop' },
    { label: 'Balcony ▶', x: 1150, y: 300, w: 110, h: 44, to: 'balcony' },
  ],
  workshop: [
    { label: 'Attic ▶', x: 1150, y: 300, w: 110, h: 44, to: 'attic' },
  ],
  balcony: [
    { label: '◀ Attic', x: 20, y: 300, w: 110, h: 44, to: 'attic' },
  ],
};
function checkWin() {
  if (partsPlaced() === 3 && !state.won) {
    state.won = true;
    state.winTime = Math.round((Date.now() - state.startAt) / 1000);
    sfx('chime');
    say('Wren', 'It\'s alive! Listen — the Great Clock is striking twelve!');
  }
}
function useHotspot(hs) {
  state.clicks++;
  const item = state.selected;
  if (item && hs.use) { hs.use(item); state.selected = null; }
  else if (hs.use) hs.use(null);
  else say('Wren', hs.look);
  if (!state.won) sfx('click');
}
function navTo(scene) {
  state.scene = scene; state.selected = null; state.clicks++;
  sfx('click');
  if (scene === 'workshop') say('Tick', 'The workshop. Smells of oil and sawdust. Something under the bench is squeaking.');
  if (scene === 'balcony') say('Tick', 'The balcony. Cold air, bright stars — and me, obviously. The best view in town.');
  if (scene === 'attic') say('Wren', 'Back in the attic. The Great Clock waits, patient as stone.');
}

/* ---------- painting helpers ---------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function grad(x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
}
function speckles(x, y, w, h, n, color, maxR) {
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const px = x + rng() * w, py = y + rng() * h, r = 0.5 + rng() * (maxR || 1.6);
    ctx.globalAlpha = 0.05 + rng() * 0.12;
    ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function vignette() {
  const g = ctx.createRadialGradient(640, 380, 300, 640, 400, 900);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(10,6,2,0.42)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}
function woodFloor(y0, y1, base, dark) {
  ctx.fillStyle = base; ctx.fillRect(0, y0, W, y1 - y0);
  for (let y = y0; y < y1; y += 46) {
    ctx.fillStyle = dark; ctx.fillRect(0, y, W, 2);
    ctx.fillStyle = 'rgba(255,220,160,0.05)';
    for (let i = 0; i < 14; i++) ctx.fillRect(rng() * W, y + 4 + rng() * 38, 60 + rng() * 160, 2);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(0, y0, W, 4);
}
function drawWren(x, y, s, facing) {
  // Wren: young apprentice, brown cap, teal apron over cream shirt, boots.
  ctx.save(); ctx.translate(x, y); ctx.scale(facing * s, s);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath(); ctx.ellipse(0, 96, 26, 7, 0, 0, 7); ctx.fill();
  // legs + boots
  ctx.fillStyle = '#4a3220';
  ctx.fillRect(-13, 62, 11, 32); ctx.fillRect(3, 62, 11, 32);
  ctx.fillStyle = '#2e1f14';
  ctx.fillRect(-16, 90, 15, 7); ctx.fillRect(2, 90, 15, 7);
  // apron body
  ctx.fillStyle = '#2e6f6a';
  rr(-20, 18, 40, 48, 8); ctx.fill();
  ctx.fillStyle = '#e8dcc0'; ctx.fillRect(-20, 18, 40, 12);
  // arms
  ctx.strokeStyle = '#e8dcc0'; ctx.lineWidth = 9; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-16, 26); ctx.lineTo(-30, 48); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(16, 26); ctx.lineTo(30, 44); ctx.stroke();
  // head + hair
  ctx.fillStyle = '#f2c89b';
  ctx.beginPath(); ctx.arc(0, 2, 17, 0, 7); ctx.fill();
  ctx.fillStyle = '#6b4423';
  ctx.beginPath(); ctx.arc(-2, -4, 17, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
  ctx.fillRect(-19, -6, 8, 14);
  // cap
  ctx.fillStyle = '#7a4a21';
  ctx.beginPath(); ctx.arc(0, -6, 17, Math.PI, 0); ctx.fill();
  ctx.fillRect(-18, -8, 36, 5);
  // eyes
  ctx.fillStyle = '#1d1410';
  ctx.beginPath(); ctx.arc(6, 1, 2.2, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(13, 1, 2.2, 0, 7); ctx.fill();
  ctx.restore();
}
function drawTick(x, y, s) {
  // Tick: ginger cat, sitting, tail curled, crooked tail tip.
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 34, 30, 6, 0, 0, 7); ctx.fill();
  // tail
  ctx.strokeStyle = '#d97b2f'; ctx.lineWidth = 9; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-22, 28); ctx.quadraticCurveTo(-52, 26, -46, -6); ctx.stroke();
  ctx.strokeStyle = '#b85f1d'; ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(-46, -6); ctx.quadraticCurveTo(-44, -16, -34, -14); ctx.stroke();
  // body
  ctx.fillStyle = '#e08a3c';
  ctx.beginPath(); ctx.ellipse(0, 8, 24, 28, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#f4c489';
  ctx.beginPath(); ctx.ellipse(2, 14, 13, 18, 0, 0, 7); ctx.fill();
  // stripes
  ctx.strokeStyle = '#b85f1d'; ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath(); ctx.moveTo(-14 + i * 4, -12 + i * 8); ctx.lineTo(14 - i * 4, -12 + i * 8); ctx.stroke();
  }
  // head
  ctx.fillStyle = '#e08a3c';
  ctx.beginPath(); ctx.arc(0, -26, 17, 0, 7); ctx.fill();
  // ears
  ctx.beginPath(); ctx.moveTo(-14, -36); ctx.lineTo(-10, -52); ctx.lineTo(-2, -38); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(14, -36); ctx.lineTo(10, -52); ctx.lineTo(2, -38); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f4c489';
  ctx.beginPath(); ctx.moveTo(-11, -38); ctx.lineTo(-9, -46); ctx.lineTo(-5, -38); ctx.closePath(); ctx.fill();
  // eyes (half-closed, smug)
  ctx.strokeStyle = '#1d1410'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-9, -28); ctx.quadraticCurveTo(-5, -25, -1, -28); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(3, -28); ctx.quadraticCurveTo(7, -25, 11, -28); ctx.stroke();
  // nose + whiskers
  ctx.fillStyle = '#c65a6e';
  ctx.beginPath(); ctx.moveTo(-3, -20); ctx.lineTo(3, -20); ctx.lineTo(0, -16); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-14, -20); ctx.lineTo(-30, -24); ctx.moveTo(-14, -17); ctx.lineTo(-30, -14); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(14, -20); ctx.lineTo(30, -24); ctx.moveTo(14, -17); ctx.lineTo(30, -14); ctx.stroke();
  ctx.restore();
}
function drawClock(x, y, r, repaired) {
  // The Great Clock: tall case, round face, frozen hands at 11:47 (or 12:00 when repaired).
  ctx.save(); ctx.translate(x, y);
  const g = ctx.createLinearGradient(-70, 0, 70, 0);
  g.addColorStop(0, '#5a3a1e'); g.addColorStop(0.5, '#8a5a2e'); g.addColorStop(1, '#4a2e16');
  ctx.fillStyle = g; rr(-62, -190, 124, 300, 10); ctx.fill();
  ctx.strokeStyle = '#2e1c0c'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#6b4423'; rr(-52, -178, 104, 60, 6); ctx.fill();
  // face
  ctx.fillStyle = '#f4e8c8';
  ctx.beginPath(); ctx.arc(0, -148, 0, 0, 0); ctx.fill();
  ctx.beginPath(); ctx.arc(0, -148, 46, 0, 7); ctx.fill();
  ctx.strokeStyle = '#8a6a2a'; ctx.lineWidth = 5; ctx.stroke();
  ctx.fillStyle = '#2e1c0c';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath(); ctx.arc(Math.sin(a) * 38, -148 - Math.cos(a) * 38, i % 3 === 0 ? 3.4 : 2, 0, 7); ctx.fill();
  }
  // hands: 11:47 frozen, or 12:00 when repaired
  const ha = repaired ? 0 : ((11 + 47 / 60) / 12) * Math.PI * 2;
  const ma = repaired ? 0 : (47 / 60) * Math.PI * 2;
  ctx.strokeStyle = '#2e1c0c'; ctx.lineCap = 'round';
  ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(0, -148); ctx.lineTo(Math.sin(ha) * 24, -148 - Math.cos(ha) * 24); ctx.stroke();
  ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(0, -148); ctx.lineTo(Math.sin(ma) * 34, -148 - Math.cos(ma) * 34); ctx.stroke();
  ctx.fillStyle = '#8a6a2a'; ctx.beginPath(); ctx.arc(0, -148, 4, 0, 7); ctx.fill();
  // glass door + pendulum / missing pieces
  ctx.fillStyle = 'rgba(180,220,255,0.14)'; rr(-46, -84, 92, 150, 6); ctx.fill();
  ctx.strokeStyle = '#8a6a2a'; ctx.lineWidth = 3; rr(-46, -84, 92, 150, 6); ctx.stroke();
  if (!repaired) {
    ctx.fillStyle = 'rgba(40,20,8,0.85)';
    ctx.beginPath(); ctx.arc(-20, -30, 13, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(20, -30, 13, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 10, 13, 0, 7); ctx.fill();
    ctx.fillStyle = '#c9a86a'; ctx.font = 'bold 11px Georgia'; ctx.textAlign = 'center';
    ctx.fillText('?', -20, -26); ctx.fillText('?', 20, -26); ctx.fillText('?', 0, 14);
  } else {
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, -78); ctx.lineTo(0, 40); ctx.stroke();
    ctx.fillStyle = '#d9b96a';
    ctx.beginPath(); ctx.arc(0, 44, 16, 0, 7); ctx.fill();
    ctx.strokeStyle = '#8a6a2a'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.fillStyle = '#3a2410'; rr(-70, 104, 140, 10, 4); ctx.fill();
  ctx.restore();
}

/* ---------- scenes ---------- */
function paintAttic(t) {
  ctx.fillStyle = grad(0, 0, 0, 560, [[0, '#3a2a1c'], [1, '#241a10']]);
  ctx.fillRect(0, 0, W, 560);
  // wall planks
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 2;
  for (let y = 40; y < 560; y += 62) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  speckles(0, 0, W, 560, 260, '#d9c9a0', 1.4);
  woodFloor(560, 660, '#4a3018', '#2e1c0c');
  // moonbeam from window
  ctx.fillStyle = 'rgba(190,215,255,0.10)';
  ctx.beginPath(); ctx.moveTo(960, 120); ctx.lineTo(1120, 120); ctx.lineTo(1240, 560); ctx.lineTo(900, 560); ctx.closePath(); ctx.fill();
  // window
  ctx.fillStyle = '#0e1a33'; rr(940, 110, 150, 180, 8); ctx.fill();
  ctx.fillStyle = '#1c2f55';
  for (let i = 0; i < 14; i++) { const sx = 950 + rng() * 130, sy = 120 + rng() * 160; ctx.fillStyle = 'rgba(255,255,255,' + (0.3 + rng() * 0.6) + ')'; ctx.fillRect(sx, sy, 2, 2); }
  ctx.fillStyle = '#e8ddc0';
  ctx.beginPath(); ctx.arc(1060, 165, 26, 0, 7); ctx.fill();
  ctx.strokeStyle = '#6b4423'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(1015, 110); ctx.lineTo(1015, 290); ctx.moveTo(940, 200); ctx.lineTo(1090, 200); ctx.stroke();
  rr(940, 110, 150, 180, 8); ctx.stroke();
  // portrait
  ctx.fillStyle = '#8a6a2a'; rr(280, 120, 100, 130, 6); ctx.fill();
  ctx.fillStyle = '#2c3a2c'; ctx.fillRect(290, 130, 80, 110);
  ctx.fillStyle = '#d9b96a'; ctx.beginPath(); ctx.arc(330, 168, 20, 0, 7); ctx.fill();
  ctx.fillStyle = '#e8dcc0'; ctx.beginPath(); ctx.arc(330, 172, 14, 0, 7); ctx.fill();
  ctx.fillStyle = '#4a3a5a'; ctx.fillRect(306, 196, 48, 40);
  // bookshelf
  ctx.fillStyle = '#5a3a1e'; rr(90, 210, 150, 240, 6); ctx.fill();
  ctx.strokeStyle = '#3a2410'; ctx.lineWidth = 3; rr(90, 210, 150, 240, 6); ctx.stroke();
  const cols = ['#7a3a2a', '#2a4a6a', '#4a6a2a', '#6a5a2a', '#5a2a4a', '#8a5a2a'];
  for (let s = 0; s < 3; s++) {
    for (let b = 0; b < 7; b++) {
      ctx.fillStyle = cols[(s * 7 + b) % cols.length];
      ctx.fillRect(100 + b * 19, 226 + s * 72, 14, 56);
    }
    ctx.fillStyle = '#3a2410'; ctx.fillRect(94, 288 + s * 72, 142, 5);
  }
  // rug
  ctx.fillStyle = '#7a2a2a'; rr(500, 590, 280, 60, 28); ctx.fill();
  ctx.strokeStyle = '#d9b96a'; ctx.lineWidth = 3; rr(512, 598, 256, 44, 22); ctx.stroke();
  ctx.fillStyle = '#d9b96a';
  ctx.beginPath(); ctx.arc(640, 620, 12, 0, 7); ctx.fill();
  ctx.fillStyle = '#7a2a2a'; ctx.beginPath(); ctx.arc(640, 620, 6, 0, 7); ctx.fill();
  // chest
  const open = state.flags.chestUnlocked;
  ctx.fillStyle = '#6b4423'; rr(930, 520, 160, 90, 10); ctx.fill();
  ctx.strokeStyle = '#3a2410'; ctx.lineWidth = 3; rr(930, 520, 160, 90, 10); ctx.stroke();
  ctx.fillStyle = '#8a6a2a'; ctx.fillRect(926, 556, 168, 8);
  ctx.fillStyle = open ? '#3a2410' : '#d9b96a';
  ctx.beginPath(); ctx.arc(1010, 560, 10, 0, 7); ctx.fill();
  if (open) {
    ctx.fillStyle = '#2e1c0c'; ctx.fillRect(950, 528, 120, 26);
    ctx.fillStyle = '#d9b96a'; ctx.font = 'bold 12px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(state.flags.gearTaken ? 'empty' : '✦ gear inside ✦', 1010, 546);
  }
  // clock + characters
  drawClock(640, 330, 90, state.won || partsPlaced() === 3);
  if (state.won) {
    ctx.fillStyle = 'rgba(255,230,150,' + (0.25 + 0.2 * Math.sin(t * 2)) + ')';
    ctx.beginPath(); ctx.arc(640, 182, 70, 0, 7); ctx.fill();
  }
  drawWren(430, 520, 1.0, 1);
  vignette();
}
function paintWorkshop(t) {
  ctx.fillStyle = grad(0, 0, 0, 560, [[0, '#2e2620'], [1, '#1c150f']]);
  ctx.fillRect(0, 0, W, 560);
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 2;
  for (let y = 40; y < 560; y += 62) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  speckles(0, 0, W, 560, 220, '#d9c9a0', 1.4);
  woodFloor(560, 660, '#41301c', '#241a0e');
  // warm lamp glow
  const lg = ctx.createRadialGradient(640, 120, 20, 640, 120, 420);
  lg.addColorStop(0, 'rgba(255,200,110,0.20)'); lg.addColorStop(1, 'rgba(255,200,110,0)');
  ctx.fillStyle = lg; ctx.fillRect(0, 0, W, 560);
  // blueprint
  ctx.fillStyle = '#e8e0c8'; rr(940, 150, 140, 160, 4); ctx.fill();
  ctx.strokeStyle = '#2a4a6a'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(1010, 230, 34, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(1010, 196); ctx.lineTo(1010, 264); ctx.moveTo(976, 230); ctx.lineTo(1044, 230); ctx.stroke();
  for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(955, 280 + i * 7); ctx.lineTo(1065, 280 + i * 7); ctx.stroke(); }
  ctx.fillStyle = '#7a2a2a'; ctx.beginPath(); ctx.arc(950, 160, 5, 0, 7); ctx.fill();
  // gear jar
  ctx.fillStyle = 'rgba(190,215,230,0.35)'; rr(950, 460, 120, 110, 12); ctx.fill();
  ctx.strokeStyle = '#8a9aa8'; ctx.lineWidth = 3; rr(950, 460, 120, 110, 12); ctx.stroke();
  ctx.fillStyle = '#c9a86a';
  for (let i = 0; i < 5; i++) {
    const gx = 970 + (i % 3) * 32, gy = 490 + Math.floor(i / 3) * 36;
    ctx.beginPath(); ctx.arc(gx, gy, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#6b5a2a'; ctx.beginPath(); ctx.arc(gx, gy, 4, 0, 7); ctx.fill();
    ctx.fillStyle = '#c9a86a';
  }
  // toolbox
  ctx.fillStyle = '#8a2a22'; rr(150, 440, 140, 80, 8); ctx.fill();
  ctx.strokeStyle = '#4a140e'; ctx.lineWidth = 3; rr(150, 440, 140, 80, 8); ctx.stroke();
  ctx.fillStyle = '#5a1a14'; rr(190, 420, 60, 24, 6); ctx.fill();
  ctx.fillStyle = '#d9b96a'; ctx.fillRect(210, 470, 20, 8);
  // workbench
  ctx.fillStyle = '#6b4a26'; rr(380, 380, 520, 40, 6); ctx.fill();
  ctx.fillStyle = '#4a3018'; ctx.fillRect(400, 420, 24, 140); ctx.fillRect(856, 420, 24, 140);
  // tools on bench
  ctx.strokeStyle = '#c9c9c9'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(430, 372); ctx.lineTo(500, 372); ctx.stroke();
  ctx.strokeStyle = '#8a5a2a'; ctx.beginPath(); ctx.moveTo(540, 366); ctx.lineTo(600, 380); ctx.stroke();
  ctx.fillStyle = '#7a3a2a'; ctx.beginPath(); ctx.arc(700, 368, 12, 0, 7); ctx.fill();
  // rusted hatch under bench
  const oiled = state.flags.hatchOiled;
  ctx.fillStyle = oiled ? '#2e1c0c' : '#5a4a3a';
  rr(600, 470, 90, 70, 6); ctx.fill();
  ctx.strokeStyle = oiled ? '#8a6a2a' : '#8a6a4a'; ctx.lineWidth = 3; rr(600, 470, 90, 70, 6); ctx.stroke();
  ctx.fillStyle = '#d9b96a'; ctx.font = 'bold 11px Georgia'; ctx.textAlign = 'center';
  ctx.fillText(oiled ? 'open' : 'rusted shut', 645, 508);
  // oil can resting on the bench
  ctx.fillStyle = '#b8bcc2'; rr(758, 348, 42, 28, 6); ctx.fill();
  ctx.fillStyle = '#8a939c';
  ctx.beginPath(); ctx.moveTo(800, 354); ctx.lineTo(818, 344); ctx.lineTo(818, 352); ctx.lineTo(800, 362); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8b64a'; ctx.beginPath(); ctx.arc(779, 362, 4, 0, 7); ctx.fill();
  drawWren(330, 470, 1.0, 1);
  vignette();
}
function paintBalcony(t) {
  const sky = grad(0, 0, 0, 560, [[0, '#0a1230'], [0.6, '#1c2f55'], [1, '#3a2a4a']]);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, 560);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = 'rgba(255,255,255,' + (0.25 + rng() * 0.65) + ')';
    ctx.fillRect(rng() * W, rng() * 420, 2, 2);
  }
  // big moon
  ctx.fillStyle = '#f4ead0'; ctx.beginPath(); ctx.arc(150, 120, 52, 0, 7); ctx.fill();
  ctx.fillStyle = '#e0d0a8';
  ctx.beginPath(); ctx.arc(132, 108, 10, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(168, 138, 7, 0, 7); ctx.fill();
  // star-code constellation (3-1-4 hint)
  ctx.strokeStyle = 'rgba(255,230,150,0.85)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(880, 90); ctx.lineTo(940, 130); ctx.lineTo(1000, 95); ctx.lineTo(1060, 140); ctx.stroke();
  ctx.fillStyle = '#ffe696';
  [[880, 90], [940, 130], [1000, 95], [1060, 140]].forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); });
  // distant town rooftops
  ctx.fillStyle = '#141a2e';
  for (let x = 0; x < W; x += 90) {
    const hgt = 60 + rng() * 70;
    ctx.beginPath(); ctx.moveTo(x, 560); ctx.lineTo(x, 560 - hgt); ctx.lineTo(x + 45, 560 - hgt - 34); ctx.lineTo(x + 90, 560 - hgt); ctx.lineTo(x + 90, 560); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,200,110,0.8)';
    for (let wxi = 0; wxi < 3; wxi++) ctx.fillRect(x + 14 + wxi * 24, 560 - hgt + 16, 8, 10);
    ctx.fillStyle = '#141a2e';
  }
  // balcony floor + railing
  ctx.fillStyle = '#3a2a1c'; ctx.fillRect(0, 540, W, 120);
  ctx.strokeStyle = '#241a10'; ctx.lineWidth = 2;
  for (let x = 0; x < W; x += 46) { ctx.beginPath(); ctx.moveTo(x, 540); ctx.lineTo(x, 660); ctx.stroke(); }
  ctx.fillStyle = '#2e2012'; ctx.fillRect(0, 470, W, 14);
  ctx.fillStyle = '#4a341c';
  for (let x = 20; x < W; x += 90) ctx.fillRect(x, 484, 10, 60);
  // telescope
  ctx.save(); ctx.translate(420, 330); ctx.rotate(-0.5);
  const tg = ctx.createLinearGradient(0, -18, 0, 18);
  tg.addColorStop(0, '#d9b96a'); tg.addColorStop(1, '#8a6a2a');
  ctx.fillStyle = tg; rr(-90, -16, 180, 32, 12); ctx.fill();
  ctx.fillStyle = '#5a4218'; rr(80, -22, 26, 44, 6); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#4a3018'; ctx.fillRect(412, 340, 16, 120);
  ctx.fillStyle = '#2e1c0c'; ctx.beginPath(); ctx.moveTo(380, 460); ctx.lineTo(460, 460); ctx.lineTo(440, 480); ctx.lineTo(400, 480); ctx.closePath(); ctx.fill();
  // plant pot
  ctx.fillStyle = '#a85a2a'; ctx.beginPath(); ctx.moveTo(840, 520); ctx.lineTo(920, 520); ctx.lineTo(908, 600); ctx.lineTo(852, 600); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#3a6a2a';
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i - 2.5) * 0.42;
    ctx.beginPath(); ctx.ellipse(880 + Math.cos(a) * 26, 520 + Math.sin(a) * 34, 10, 26, a, 0, 7); ctx.fill();
  }
  // lantern
  const sway = Math.sin(t * 0.8) * 4;
  ctx.strokeStyle = '#2e1c0c'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(180 + sway, 300); ctx.lineTo(180 + sway, 340); ctx.stroke();
  ctx.fillStyle = 'rgba(255,190,90,' + (0.85 + 0.1 * Math.sin(t * 2)) + ')';
  rr(156 + sway, 340, 48, 64, 20); ctx.fill();
  ctx.strokeStyle = '#8a5a1a'; ctx.lineWidth = 2; rr(156 + sway, 340, 48, 64, 20); ctx.stroke();
  ctx.fillStyle = 'rgba(255,200,110,0.16)';
  ctx.beginPath(); ctx.arc(180 + sway, 372, 70, 0, 7); ctx.fill();
  // Tick on the railing
  drawTick(1080, 430, 1.05);
  drawWren(560, 470, 1.0, 1);
  vignette();
}

/* ---------- HUD, hotspots, dialogue, inventory ---------- */
function drawHotspotMarkers(t) {
  const list = HOTSPOTS[state.scene];
  for (const hs of list) {
    const pulse = 0.55 + 0.35 * Math.sin(t * 2.4 + hs.x);
    const isHover = state.hover === hs;
    ctx.save();
    ctx.globalAlpha = isHover ? 1 : pulse;
    ctx.strokeStyle = isHover ? '#ffe696' : '#ffd76a';
    ctx.lineWidth = isHover ? 3.5 : 2.5;
    ctx.beginPath(); ctx.arc(hs.x, hs.y, hs.r * 0.32 + (isHover ? 6 : 0), 0, 7); ctx.stroke();
    ctx.fillStyle = isHover ? '#ffe696' : '#ffd76a';
    ctx.beginPath(); ctx.arc(hs.x, hs.y, 5, 0, 7); ctx.fill();
    ctx.restore();
    // label pill
    ctx.font = 'bold 13px Georgia';
    const tw = ctx.measureText(hs.label).width;
    const lx = hs.x - tw / 2 - 8, ly = hs.y + hs.r * 0.32 + 12;
    ctx.fillStyle = isHover ? 'rgba(20,14,6,0.92)' : 'rgba(20,14,6,0.72)';
    rr(lx, ly, tw + 16, 22, 9); ctx.fill();
    ctx.strokeStyle = isHover ? '#ffe696' : 'rgba(255,215,106,0.6)';
    ctx.lineWidth = 1; rr(lx, ly, tw + 16, 22, 9); ctx.stroke();
    ctx.fillStyle = '#ffe9b0'; ctx.textAlign = 'center';
    ctx.fillText(hs.label, hs.x, ly + 15);
  }
}
function drawExits() {
  for (const ex of SCENE_EXITS[state.scene]) {
    const hov = state.hoverBtn === ex;
    ctx.fillStyle = hov ? 'rgba(60,44,18,0.95)' : 'rgba(30,22,10,0.85)';
    rr(ex.x, ex.y, ex.w, ex.h, 10); ctx.fill();
    ctx.strokeStyle = hov ? '#ffe696' : '#c9a86a'; ctx.lineWidth = 2;
    rr(ex.x, ex.y, ex.w, ex.h, 10); ctx.stroke();
    ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 15px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(ex.label, ex.x + ex.w / 2, ex.y + 28);
  }
}
function drawHUD() {
  ctx.fillStyle = 'rgba(16,11,5,0.88)'; ctx.fillRect(0, 0, W, 46);
  ctx.fillStyle = '#c9a86a'; ctx.fillRect(0, 46, W, 2);
  ctx.fillStyle = '#f4e8c8'; ctx.font = 'bold 19px Georgia'; ctx.textAlign = 'left';
  ctx.fillText('⏱ The Clockwork Attic — ' + SCENE_NAMES[state.scene], 16, 30);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffe9b0'; ctx.font = '16px Georgia';
  ctx.fillText('Clock parts: ' + partsPlaced() + '/3    Clicks: ' + state.clicks, 1000, 30);
  // hint + mute buttons
  const hb = { x: 1030, y: 8, w: 96, h: 30, id: 'hint' };
  const mb = { x: 1136, y: 8, w: 110, h: 30, id: 'mute' };
  state._hintBtn = hb; state._muteBtn = mb;
  for (const b of [hb, mb]) {
    const hov = state.hoverBtn === b;
    ctx.fillStyle = hov ? '#6b5322' : '#3a2c14';
    rr(b.x, b.y, b.w, b.h, 8); ctx.fill();
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 1.5; rr(b.x, b.y, b.w, b.h, 8); ctx.stroke();
    ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 14px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(b.id === 'hint' ? '💡 Hint (' + state.hintsLeft + ')' : (muted ? '🔇 Muted' : '🔊 Sound'), b.x + b.w / 2, b.y + 20);
  }
  // objective line
  ctx.fillStyle = '#d8c9a3'; ctx.font = 'italic 14px Georgia'; ctx.textAlign = 'left';
  ctx.fillText('Objective: repair the Great Clock before midnight — find the gear, the mainspring and the escapement wheel.', 16, 68);
}
function drawDialogue() {
  const y = 660;
  ctx.fillStyle = 'rgba(14,10,5,0.92)'; rr(16, y, 1248, 66, 10); ctx.fill();
  ctx.strokeStyle = '#8a6a2a'; ctx.lineWidth = 2; rr(16, y, 1248, 66, 10); ctx.stroke();
  ctx.fillStyle = state.dlg.who === 'Tick' ? '#e08a3c' : '#7ec8c0';
  ctx.font = 'bold 16px Georgia'; ctx.textAlign = 'left';
  ctx.fillText(state.dlg.who + ':', 34, y + 26);
  ctx.fillStyle = '#f4ead0'; ctx.font = '16px Georgia';
  const words = state.dlg.text.split(' ');
  let line = '', ly = y + 26;
  const maxW = 1080;
  ctx.textAlign = 'left';
  let lx = 110;
  for (const w of words) {
    if (ctx.measureText(line + w).width > maxW - 110 && line) {
      ctx.fillText(line.trim(), 110, ly);
      line = ''; ly += 20;
    }
    line += w + ' ';
  }
  ctx.fillText(line.trim(), 110, ly);
  if (state.selected) {
    ctx.fillStyle = '#ffe696'; ctx.font = 'italic 13px Georgia'; ctx.textAlign = 'right';
    ctx.fillText('Using: ' + ITEMS[state.selected].name + ' — click a hotspot, or click the item again to put it away.', 1250, y + 58);
  }
}
function drawItemIcon(id, x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  if (id === 'key') {
    ctx.strokeStyle = '#d9b96a'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(-6, 0, 9, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(3, 0); ctx.lineTo(20, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(14, 8); ctx.moveTo(20, 0); ctx.lineTo(20, 8); ctx.stroke();
  } else if (id === 'oil') {
    ctx.fillStyle = '#c0c8d0'; rr(-14, -6, 26, 22, 5); ctx.fill();
    ctx.fillStyle = '#8a939c'; ctx.fillRect(-16, -12, 10, 8);
    ctx.beginPath(); ctx.moveTo(12, -6); ctx.lineTo(22, -14); ctx.lineTo(22, -8); ctx.lineTo(12, 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e8b64a'; ctx.beginPath(); ctx.arc(0, 6, 4, 0, 7); ctx.fill();
  } else if (id === 'gear') {
    ctx.fillStyle = '#d9b96a';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.save(); ctx.rotate(a); ctx.fillRect(-3, -20, 6, 8); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, 7); ctx.fill();
    ctx.fillStyle = '#6b5a2a'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7); ctx.fill();
  } else if (id === 'mainspring') {
    ctx.strokeStyle = '#c0c8d0'; ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 5; a += 0.15) {
      const r = 3 + a * 1.1;
      const px = Math.cos(a) * r, py = Math.sin(a) * r;
      if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  } else if (id === 'lens') {
    ctx.fillStyle = 'rgba(160,210,255,0.9)';
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, 7); ctx.fill();
    ctx.strokeStyle = '#d9b96a'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(-4, -4, 4, 0, 7); ctx.fill();
  } else if (id === 'escapement') {
    ctx.fillStyle = '#d9b96a';
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, 7); ctx.fill();
    ctx.fillStyle = '#6b5a2a';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * 14, Math.sin(a) * 14);
      ctx.lineTo(Math.cos(a + 0.3) * 20, Math.sin(a + 0.3) * 20);
      ctx.lineTo(Math.cos(a + 0.6) * 14, Math.sin(a + 0.6) * 14);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#d9b96a'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, 7); ctx.fill();
  }
  ctx.restore();
}
function drawInventory() {
  const y = 734;
  ctx.fillStyle = 'rgba(16,11,5,0.92)'; ctx.fillRect(0, y, W, 66);
  ctx.fillStyle = '#c9a86a'; ctx.fillRect(0, y, W, 2);
  ctx.fillStyle = '#d8c9a3'; ctx.font = 'bold 14px Georgia'; ctx.textAlign = 'left';
  ctx.fillText('Inventory', 18, y + 40);
  state._invSlots = [];
  state.inv.forEach((id, i) => {
    const x = 130 + i * 108, w = 100, h = 52;
    const sel = state.selected === id;
    ctx.fillStyle = sel ? '#6b5322' : 'rgba(60,44,18,0.85)';
    rr(x, y + 7, w, h, 8); ctx.fill();
    ctx.strokeStyle = sel ? '#ffe696' : '#8a6a2a'; ctx.lineWidth = sel ? 3 : 1.5;
    rr(x, y + 7, w, h, 8); ctx.stroke();
    drawItemIcon(id, x + 22, y + 33, 0.9);
    ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 11px Georgia'; ctx.textAlign = 'left';
    ctx.fillText(ITEMS[id].short, x + 42, y + 26);
    ctx.fillStyle = '#b8a888'; ctx.font = '10px Georgia';
    const sub = id === 'key' ? 'unlocks' : id === 'oil' ? 'oils rust' : id === 'gear' ? 'clock 1/3' : id === 'mainspring' ? 'clock 2/3' : id === 'lens' ? 'for scope' : 'clock 3/3';
    ctx.fillText(sub, x + 42, y + 42);
    state._invSlots.push({ id, x, y: y + 7, w, h });
  });
  ctx.fillStyle = '#b8a888'; ctx.font = '12px Georgia'; ctx.textAlign = 'right';
  ctx.fillText('Hints: ' + state.hintsLeft + ' left (H)  •  Esc closes dialogue  •  Click a hotspot to examine it', 1264, y + 40);
}

/* ---------- overlays: start + win ---------- */
function drawStart() {
  ctx.fillStyle = 'rgba(10,7,3,0.82)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe696'; ctx.font = 'bold 64px Georgia';
  ctx.fillText('The Clockwork Attic', 640, 210);
  ctx.fillStyle = '#d8c9a3'; ctx.font = 'italic 24px Georgia';
  ctx.fillText('A point-and-click adventure in three rooms, one cat, and twelve strokes of midnight.', 640, 258);
  ctx.fillStyle = '#f4ead0'; ctx.font = '18px Georgia';
  const lines = [
    'You are Wren, clockmaker\'s apprentice. The Great Clock stopped at 11:47 —',
    'and if it is not repaired before midnight, every clock in town will stop with it.',
    '',
    'Click hotspots to examine them. Click an inventory item, then a hotspot, to use it.',
    'Tick the cat gives hints — press H or the Hint button (3 hints). Esc closes a line.',
    'Find the three missing pieces: a brass gear, a mainspring, and an escapement wheel.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, 640, 330 + i * 30));
  const pulse = 0.7 + 0.3 * Math.sin(state.time * 3);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#2e6f6a'; rr(490, 560, 300, 64, 12); ctx.fill();
  ctx.strokeStyle = '#ffe696'; ctx.lineWidth = 2; rr(490, 560, 300, 64, 12); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 26px Georgia';
  ctx.fillText('▶  Click to begin', 640, 602);
  ctx.globalAlpha = 1;
  drawTick(640, 730, 1.2);
}
function drawWin() {
  ctx.fillStyle = 'rgba(10,7,3,0.78)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe696'; ctx.font = 'bold 58px Georgia';
  ctx.fillText('The Clock Strikes Twelve!', 640, 190);
  ctx.fillStyle = '#f4ead0'; ctx.font = 'italic 22px Georgia';
  ctx.fillText('DONG… DONG… DONG… The Great Clock sings again, and every clock in town wakes with it.', 640, 240);
  ctx.fillStyle = '#d8c9a3'; ctx.font = '20px Georgia';
  const mins = Math.floor(state.winTime / 60), secs = state.winTime % 60;
  const stats = [
    'Time taken: ' + mins + 'm ' + String(secs).padStart(2, '0') + 's',
    'Clicks: ' + state.clicks + '    •    Items found: ' + state.itemsFound + '    •    Hints used: ' + state.hintsUsed,
    'Clock parts placed: 3/3 — gear, mainspring, escapement wheel',
    '',
    '"Mrrp. Told you we\'d fix it. Cats are excellent supervisors." — Tick',
  ];
  stats.forEach((l, i) => ctx.fillText(l, 640, 320 + i * 34));
  ctx.fillStyle = '#2e6f6a'; rr(490, 540, 300, 64, 12); ctx.fill();
  ctx.strokeStyle = '#ffe696'; ctx.lineWidth = 2; rr(490, 540, 300, 64, 12); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 24px Georgia';
  ctx.fillText('↻  Play again', 640, 580);
  drawTick(230, 600, 1.3);
  drawWren(400, 555, 0.9, 1);
  drawWren(880, 555, 0.9, -1);
}
function render(t) {
  ctx.clearRect(0, 0, W, H);
  if (state.scene === 'attic') paintAttic(t);
  else if (state.scene === 'workshop') paintWorkshop(t);
  else paintBalcony(t);
  drawExits();
  drawHotspotMarkers(t);
  drawHUD();
  drawDialogue();
  drawInventory();
  if (!state.started) drawStart();
  else if (state.won) drawWin();
}
function loop(ts) {
  if (!state.shotMode) state.time = ts / 1000;
  render(state.time);
  if (!state.shotMode) requestAnimationFrame(loop);
}
function resetGame() {
  const keep = state.shotMode;
  Object.assign(state, {
    started: false, won: false, winTime: 0, scene: 'attic',
    clicks: 0, hintsLeft: 3, hintsUsed: 0, startAt: Date.now(), itemsFound: 0,
    inv: ['key', 'oil'], selected: null, hover: null, hoverBtn: null,
  });
  state.flags = {
    chestUnlocked: false, gearTaken: false, hatchOiled: false, mainspringTaken: false,
    lensTaken: false, codeKnown: false, comboSolved: false, escapementTaken: false,
    gearPlaced: false, mainspringPlaced: false, escapementPlaced: false,
    clockExamined: false, portraitExamined: false, rugExamined: false,
    blueprintExamined: false, toolboxExamined: false,
  };
  state.dlg = { who: 'Tick', text: "Mrrp. The Great Clock stopped at 11:47, and midnight is coming. Its heart is missing three pieces, you know." };
  state.shotMode = keep;
}
function toCanvas(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
function hitButton(p, b) { return b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; }
cv.addEventListener('mousemove', (e) => {
  const p = toCanvas(e);
  state.hover = null; state.hoverBtn = null;
  if (!state.started || state.won) { cv.style.cursor = 'pointer'; return; }
  for (const hs of HOTSPOTS[state.scene]) {
    if (Math.hypot(p.x - hs.x, p.y - hs.y) <= hs.r) { state.hover = hs; break; }
  }
  for (const ex of SCENE_EXITS[state.scene]) if (hitButton(p, ex)) state.hoverBtn = ex;
  if (state._hintBtn && hitButton(p, state._hintBtn)) state.hoverBtn = state._hintBtn;
  if (state._muteBtn && hitButton(p, state._muteBtn)) state.hoverBtn = state._muteBtn;
  if (state._invSlots) for (const s of state._invSlots) if (hitButton(p, s)) state.hoverBtn = s;
  cv.style.cursor = (state.hover || state.hoverBtn) ? 'pointer' : 'default';
});
cv.addEventListener('click', (e) => {
  const p = toCanvas(e);
  if (!state.started) { state.started = true; state.startAt = Date.now(); sfx('chime'); return; }
  if (state.won) {
    if (p.x >= 490 && p.x <= 790 && p.y >= 540 && p.y <= 604) { resetGame(); state.started = true; state.startAt = Date.now(); }
    return;
  }
  state.clicks++;
  if (state._hintBtn && hitButton(p, state._hintBtn)) { giveHint(); return; }
  if (state._muteBtn && hitButton(p, state._muteBtn)) { muted = !muted; if (!muted) sfx('click'); return; }
  if (state._invSlots) {
    for (const s of state._invSlots) {
      if (hitButton(p, s)) {
        state.selected = state.selected === s.id ? null : s.id;
        sfx('click');
        if (state.selected) say('Wren', ITEMS[s.id].desc + ' Where should I use it?');
        return;
      }
    }
  }
  for (const ex of SCENE_EXITS[state.scene]) if (hitButton(p, ex)) { navTo(ex.to); return; }
  for (const hs of HOTSPOTS[state.scene]) {
    if (Math.hypot(p.x - hs.x, p.y - hs.y) <= hs.r) { useHotspot(hs); return; }
  }
  state.selected = null;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'h' || e.key === 'H') { if (state.started && !state.won) giveHint(); }
  if (e.key === 'Escape') { state.selected = null; }
  if (e.key === 'm' || e.key === 'M') { muted = !muted; }
});
/* ---------- deterministic screenshot modes: ?shot=attic|workshop|balcony|win ---------- */
(function initShot() {
  const q = new URLSearchParams(location.search);
  const shot = q.get('shot');
  if (!shot) { requestAnimationFrame(loop); return; }
  state.shotMode = shot;
  state.time = 1.35; // frozen pulse phase so renders are identical every run
  state.started = true; state.startAt = Date.now() - 1000;
  if (shot === 'workshop') {
    state.scene = 'workshop';
    say('Tick', 'The workshop. Smells of oil and sawdust. Something under the bench is squeaking.');
  } else if (shot === 'balcony') {
    state.scene = 'balcony';
    say('Tick', 'The balcony. Cold air, bright stars — and me, obviously. The best view in town.');
  } else if (shot === 'win') {
    state.scene = 'attic';
    state.flags.gearPlaced = true; state.flags.mainspringPlaced = true; state.flags.escapementPlaced = true;
    state.flags.chestUnlocked = true; state.flags.hatchOiled = true; state.flags.codeKnown = true; state.flags.comboSolved = true;
    state.flags.gearTaken = true; state.flags.mainspringTaken = true; state.flags.escapementTaken = true; state.flags.lensTaken = true;
    state.inv = ['oil'];
    state.won = true; state.winTime = 327; state.clicks = 47; state.itemsFound = 4; state.hintsUsed = 1;
    say('Wren', "It's alive! Listen — the Great Clock is striking twelve!");
  } else {
    state.scene = 'attic';
    say('Tick', "Mrrp. The Great Clock stopped at 11:47, and midnight is coming. Its heart is missing three pieces, you know.");
  }
  render(state.time);
})();
