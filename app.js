(() => {
  'use strict';

  const canvas = document.querySelector('#gameCanvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  const turnDot = document.querySelector('#turnDot');
  const turnLabel = document.querySelector('#turnLabel');
  const xScoreEl = document.querySelector('#xScore');
  const oScoreEl = document.querySelector('#oScore');
  const tieScoreEl = document.querySelector('#tieScore');
  const undoButton = document.querySelector('#undoButton');
  const newRoundButton = document.querySelector('#newRoundButton');
  const clearScoreButton = document.querySelector('#clearScoreButton');
  const clearDialogText = document.querySelector('#clearDialogText');
  const clearDialog = document.querySelector('#clearDialog');
  const modeButtons = [...document.querySelectorAll('[data-mode]')];
  const starterButtons = [...document.querySelectorAll('[data-starter]')];
  const starterHelp = document.querySelector('#starterHelp');
  const levelButtons = [...document.querySelectorAll('[data-level]')];
  const levelHelp = document.querySelector('#levelHelp');
  const gameStage = document.querySelector('#gameStage');
  const boardShapeLabel = document.querySelector('#boardShapeLabel');
  const winLengthLabel = document.querySelector('#winLengthLabel');
  const guideTitle = document.querySelector('#guideTitle');
  const guideText = document.querySelector('#guideText');

  const STORAGE_KEY = 'prism-xo-state-v1';
  const LEVELS = {
    1: { level: 1, size: 3, depth: 1, winLength: 3, spacing: 1.12, name: 'Flat 3 × 3 board', ways: 8 },
    2: { level: 2, size: 3, depth: 3, winLength: 3, spacing: 1.12, name: 'Standard 3 × 3 × 3 cube', ways: 49 },
    3: { level: 3, size: 3, depth: 3, winLength: 3, spacing: 1.12, name: '3 × 3 × 3 cube · center blocked', ways: 36, blockedCenter: true },
    4: { level: 4, size: 4, depth: 4, winLength: 4, spacing: .88, name: '4 × 4 × 4 cube', ways: 76 }
  };
  const COLORS = {
    X: [54, 222, 250],
    O: [255, 174, 75]
  };

  let selectedLevel = 2;
  let config = LEVELS[2];
  let board = [];
  let cellCoords = [];
  let winningLines = [];
  let blockedCells = new Set();
  let moves = [];
  let currentPlayer = 'X';
  let startingPlayer = 'X';
  let winner = null;
  let winningLine = [];
  let mode = 'local';
  let scores = { X: 0, O: 0, ties: 0 };
  let soundEnabled = true;
  let audioContext = null;
  let aiTimer = 0;
  let hoveredCell = -1;
  let selectedCell = 0;
  let animationFrame = 0;
  let lastFrame = performance.now();
  let particles = [];
  let remoteController = null;
  let localMatch = null;

  function switchMode(next) {
    if (next === 'remote' && mode !== 'remote') localMatch = { scores, startingPlayer };
    if (next !== 'remote' && localMatch) {
      ({ scores, startingPlayer } = localMatch);
      localMatch = null;
    }
    mode = next;
  }

  const camera = { yaw: -0.61, pitch: 0.43, zoom: 1, targetYaw: -0.61, targetPitch: 0.43, targetZoom: 1 };
  const activePointers = new Map();
  const gesture = { dragging: false, moved: 0, startX: 0, startY: 0, lastX: 0, lastY: 0, startTime: 0, pinchDistance: 0, pinchAngle: 0 };

  const indexOf = (x, y, z) => x + y * config.size + z * config.size * config.size;
  const inside = (value, limit) => value >= 0 && value < limit;
  const worldOf = ({ x, y, z }) => [
    (x - (config.size - 1) / 2) * config.spacing,
    ((config.size - 1) / 2 - y) * config.spacing,
    (z - (config.depth - 1) / 2) * config.spacing
  ];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale = (a, amount) => [a[0] * amount, a[1] * amount, a[2] * amount];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normalize = (a) => { const length = Math.hypot(...a) || 1; return scale(a, 1 / length); };

  function buildWinningLines() {
    const lines = [];
    const seen = new Set();
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const firstNonZero = [dx, dy, dz].find(v => v !== 0);
          if (firstNonZero < 0) continue;
          for (let z = 0; z < config.depth; z += 1) {
            for (let y = 0; y < config.size; y += 1) {
              for (let x = 0; x < config.size; x += 1) {
                if (inside(x - dx, config.size) && inside(y - dy, config.size) && inside(z - dz, config.depth)) continue;
                const lastStep = config.winLength - 1;
                if (!inside(x + dx * lastStep, config.size) || !inside(y + dy * lastStep, config.size) || !inside(z + dz * lastStep, config.depth)) continue;
                const line = Array.from({ length: config.winLength }, (_, step) => indexOf(x + dx * step, y + dy * step, z + dz * step));
                const key = [...line].sort((a, b) => a - b).join(',');
                if (!line.some(index => blockedCells.has(index)) && !seen.has(key)) { seen.add(key); lines.push(line); }
              }
            }
          }
        }
      }
    }
    return lines;
  }

  function preferredCell() {
    const playable = cellCoords.map((_, index) => index).filter(index => !blockedCells.has(index));
    return playable.sort((a, b) => {
      const lines = index => winningLines.filter(line => line.includes(index)).length;
      return lines(b) - lines(a);
    })[0] ?? 0;
  }

  function configureBoard(level) {
    config = LEVELS[level] || LEVELS[2];
    cellCoords = [];
    for (let z = 0; z < config.depth; z += 1) {
      for (let y = 0; y < config.size; y += 1) {
        for (let x = 0; x < config.size; x += 1) cellCoords.push({ x, y, z });
      }
    }
    blockedCells = new Set(config.blockedCenter ? [indexOf(1, 1, 1)] : []);
    winningLines = buildWinningLines();
    board = Array(cellCoords.length).fill(null);
    selectedCell = preferredCell();
    resetView();
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved?.scores) scores = { X: Number(saved.scores.X) || 0, O: Number(saved.scores.O) || 0, ties: Number(saved.scores.ties) || 0 };
      if (saved?.mode === 'computer' || saved?.mode === 'local') mode = saved.mode;
      if (saved?.startingPlayer === 'X' || saved?.startingPlayer === 'O') startingPlayer = saved.startingPlayer;
      if (LEVELS[saved?.selectedLevel]) selectedLevel = Number(saved.selectedLevel);
      if (typeof saved?.soundEnabled === 'boolean') soundEnabled = saved.soundEnabled;
    } catch { /* Device storage is optional. */ }
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ scores, mode, startingPlayer, ...localMatch, selectedLevel, soundEnabled })); } catch { /* Device storage is optional. */ }
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function cameraBasis() {
    const distance = 7.6 / camera.zoom;
    const cosPitch = Math.cos(camera.pitch);
    const position = [Math.sin(camera.yaw) * cosPitch * distance, Math.sin(camera.pitch) * distance, Math.cos(camera.yaw) * cosPitch * distance];
    const forward = normalize(scale(position, -1));
    const right = normalize(cross(forward, [0, 1, 0]));
    const up = normalize(cross(right, forward));
    return { position, forward, right, up };
  }

  function projector() {
    const rect = canvas.getBoundingClientRect();
    const basis = cameraBasis();
    const focal = Math.min(rect.width, rect.height) * 1.15;
    return {
      basis,
      point(world) {
        const relative = sub(world, basis.position);
        const depth = dot(relative, basis.forward);
        const perspective = focal / Math.max(depth, .1);
        return { x: rect.width / 2 + dot(relative, basis.right) * perspective, y: rect.height / 2 - dot(relative, basis.up) * perspective, depth, perspective };
      }
    };
  }

  function rgba(rgb, alpha = 1) { return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`; }
  function shade(rgb, intensity) { return rgb.map(value => Math.round(clamp(value * intensity, 0, 255))); }

  function faceElement(points, rgb, alpha = 1, glow = 0) {
    const normal = normalize(cross(sub(points[1], points[0]), sub(points[2], points[0])));
    const light = normalize([-.5, .85, .7]);
    const brightness = .43 + Math.max(0, dot(normal, light)) * .72;
    return { type: 'face', points, fill: rgba(shade(rgb, brightness), alpha), stroke: rgba(shade(rgb, brightness + .3), alpha * .48), glow, rgb };
  }

  function cuboid(center, length, width, depth, angle, rgb, sizeFactor) {
    const l = length * sizeFactor / 2;
    const w = width * sizeFactor / 2;
    const d = depth * sizeFactor / 2;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const local = [[-l,-w,-d],[l,-w,-d],[l,w,-d],[-l,w,-d],[-l,-w,d],[l,-w,d],[l,w,d],[-l,w,d]];
    const points = local.map(([x,y,z]) => add(center, [x*cos-y*sin, x*sin+y*cos, z]));
    return [[0,1,2,3],[4,7,6,5],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0]].map(face => faceElement(face.map(i => points[i]), rgb, .94, 8));
  }

  function xMesh(center, sizeFactor) {
    const rgb = COLORS.X;
    return [...cuboid(center, .86, .155, .19, Math.PI / 4, rgb, sizeFactor), ...cuboid(center, .86, .155, .19, -Math.PI / 4, rgb, sizeFactor)];
  }

  function torusMesh(center, sizeFactor) {
    const faces = [];
    const major = .305 * sizeFactor;
    const minor = .09 * sizeFactor;
    const ringSegments = 18;
    const tubeSegments = 6;
    const point = (ring, tube) => {
      const a = ring / ringSegments * Math.PI * 2;
      const b = tube / tubeSegments * Math.PI * 2;
      return add(center, [(major + minor * Math.cos(b)) * Math.cos(a), (major + minor * Math.cos(b)) * Math.sin(a), minor * Math.sin(b)]);
    };
    for (let ring = 0; ring < ringSegments; ring += 1) {
      for (let tube = 0; tube < tubeSegments; tube += 1) {
        faces.push(faceElement([point(ring, tube), point(ring + 1, tube), point(ring + 1, tube + 1), point(ring, tube + 1)], COLORS.O, .96, 7));
      }
    }
    return faces;
  }

  function drawPolygon(projected, fill, stroke, lineWidth = 1, glow = 0, glowColor = stroke) {
    if (projected.some(point => point.depth <= .1)) return;
    ctx.beginPath();
    projected.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.closePath();
    if (glow) { ctx.shadowBlur = glow; ctx.shadowColor = glowColor; }
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = lineWidth; ctx.strokeStyle = stroke; ctx.stroke(); }
    ctx.shadowBlur = 0;
  }

  function boardElements() {
    const elements = [];
    const edge = config.spacing * config.size * .493;
    const boundaries = Array.from({ length: config.size + 1 }, (_, index) => (index - config.size / 2) * config.spacing);
    for (let layer = 0; layer < config.depth; layer += 1) {
      const z = (layer - (config.depth - 1) / 2) * config.spacing;
      elements.push({ type: 'plane', points: [[-edge,-edge,z],[edge,-edge,z],[edge,edge,z],[-edge,edge,z]], layer });
      boundaries.forEach(value => {
        elements.push({ type: 'grid', points: [[value,-edge,z],[value,edge,z]], layer });
        elements.push({ type: 'grid', points: [[-edge,value,z],[edge,value,z]], layer });
      });
    }
    if (config.depth > 1) {
      const corners = [[-edge,-edge],[-edge,edge],[edge,-edge],[edge,edge]];
      const rear = -(config.depth - 1) / 2 * config.spacing;
      const front = (config.depth - 1) / 2 * config.spacing;
      corners.forEach(([x,y]) => elements.push({ type: 'rail', points: [[x,y,rear],[x,y,front]] }));
    }
    return elements;
  }

  function spawnCelebration(player) {
    const rgb = COLORS[player];
    const rect = canvas.getBoundingClientRect();
    particles = Array.from({ length: 54 }, () => ({
      x: rect.width / 2 + (Math.random() - .5) * 120,
      y: rect.height / 2 + (Math.random() - .5) * 60,
      vx: (Math.random() - .5) * 5.5,
      vy: -2 - Math.random() * 4,
      gravity: .09 + Math.random() * .05,
      life: 1,
      size: 2 + Math.random() * 4,
      rgb
    }));
  }

  function drawParticles() {
    particles = particles.filter(p => p.life > .02);
    particles.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.vy += p.gravity; p.life *= .978;
      ctx.fillStyle = rgba(p.rgb, p.life);
      ctx.fillRect(p.x, p.y, p.size, p.size * .55);
    });
  }

  function render(now) {
    resizeCanvas();
    const dt = Math.min(40, now - lastFrame);
    lastFrame = now;
    const smoothing = 1 - Math.pow(.001, dt / 1000);
    camera.yaw = mix(camera.yaw, camera.targetYaw, smoothing);
    camera.pitch = mix(camera.pitch, camera.targetPitch, smoothing);
    camera.zoom = mix(camera.zoom, camera.targetZoom, smoothing);

    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    const projection = projector();
    const elements = [];

    boardElements().forEach(element => {
      const projected = element.points.map(projection.point);
      elements.push({ ...element, projected, depth: projected.reduce((sum, p) => sum + p.depth, 0) / projected.length });
    });

    board.forEach((piece, index) => {
      if (!piece) return;
      const age = now - (moves.find(move => move.index === index)?.time || 0);
      const sizeFactor = clamp(age / 260, 0, 1);
      const eased = 1 - Math.pow(1 - sizeFactor, 3);
      const mesh = piece === 'X' ? xMesh(worldOf(cellCoords[index]), eased) : torusMesh(worldOf(cellCoords[index]), eased);
      mesh.forEach(face => {
        const projected = face.points.map(projection.point);
        elements.push({ ...face, projected, depth: projected.reduce((sum, p) => sum + p.depth, 0) / projected.length });
      });
    });

    elements.sort((a, b) => b.depth - a.depth);
    elements.forEach(element => {
      if (element.type === 'plane') {
        drawPolygon(element.projected, `rgba(23, 94, 124, ${.035 + element.layer * .008})`, 'rgba(102, 210, 235, .19)', 1);
      } else if (element.type === 'grid') {
        const [a,b] = element.projected;
        ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);
        ctx.strokeStyle = `rgba(91, 192, 218, ${.13 + element.layer * .025})`; ctx.lineWidth = 1; ctx.stroke();
      } else if (element.type === 'rail') {
        const [a,b] = element.projected;
        ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.strokeStyle = 'rgba(120, 221, 241, .18)'; ctx.lineWidth = 1.2; ctx.stroke();
      } else {
        drawPolygon(element.projected, element.fill, element.stroke, .65, element.glow, rgba(element.rgb, .55));
      }
    });

    const projectedCells = cellCoords.map((coord, index) => ({ index, ...projection.point(worldOf(coord)) }));
    projectedCells.sort((a, b) => b.depth - a.depth).forEach(cell => {
      if (board[cell.index]) return;
      const selected = cell.index === hoveredCell || cell.index === selectedCell;
      const radius = clamp(cell.perspective * .055, 4, 9) * (selected ? 1.35 : 1);
      if (blockedCells.has(cell.index)) {
        const side = radius * 2.2;
        ctx.fillStyle = 'rgba(255, 68, 91, .3)'; ctx.strokeStyle = 'rgba(255, 98, 118, .95)'; ctx.lineWidth = 2;
        ctx.fillRect(cell.x - side / 2, cell.y - side / 2, side, side); ctx.strokeRect(cell.x - side / 2, cell.y - side / 2, side, side);
        ctx.beginPath(); ctx.moveTo(cell.x - side * .32, cell.y - side * .32); ctx.lineTo(cell.x + side * .32, cell.y + side * .32);
        ctx.moveTo(cell.x + side * .32, cell.y - side * .32); ctx.lineTo(cell.x - side * .32, cell.y + side * .32); ctx.stroke();
        return;
      }
      ctx.beginPath(); ctx.arc(cell.x, cell.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = selected ? 'rgba(122, 233, 251, .18)' : 'rgba(112, 195, 218, .08)'; ctx.fill();
      ctx.strokeStyle = selected ? 'rgba(139, 239, 255, .67)' : 'rgba(110, 197, 220, .23)'; ctx.lineWidth = selected ? 1.5 : .8; ctx.stroke();
    });

    if (winningLine.length) {
      const points = winningLine.map(index => projection.point(worldOf(cellCoords[index])));
      const rgb = COLORS[winner];
      ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); ctx.lineTo(points.at(-1).x, points.at(-1).y);
      ctx.strokeStyle = rgba(rgb, .8); ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.shadowBlur = 18; ctx.shadowColor = rgba(rgb, .9); ctx.stroke(); ctx.shadowBlur = 0;
    }

    drawParticles();
    animationFrame = requestAnimationFrame(render);
  }

  function pickCell(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const projection = projector();
    const candidates = cellCoords.map((coord, index) => ({ index, ...projection.point(worldOf(coord)) }))
      .filter(cell => !board[cell.index] && !blockedCells.has(cell.index))
      .map(cell => ({ ...cell, distance: Math.hypot(cell.x - x, cell.y - y) }))
      .filter(cell => cell.distance < clamp(cell.perspective * .2, 22, 42))
      .sort((a, b) => a.distance - b.distance || a.depth - b.depth);
    return candidates[0]?.index ?? -1;
  }

  function evaluateBoard(candidate = board) {
    for (const line of winningLines) {
      const first = candidate[line[0]];
      if (first && line.every(index => candidate[index] === first)) return { winner: first, line };
    }
    if (candidate.every((value, index) => Boolean(value) || blockedCells.has(index))) return { winner: 'tie', line: [] };
    return null;
  }

  function getAudioContext() {
    if (audioContext) return audioContext;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    audioContext = new AudioContext();
    return audioContext;
  }

  function unlockAudio() {
    if (!soundEnabled) return;
    try {
      const audio = getAudioContext();
      if (audio && audio.state !== 'running' && audio.state !== 'closed') Promise.resolve(audio.resume()).catch(() => {});
    } catch { /* Sound is an enhancement. */ }
  }

  function playSound(type) {
    if (!soundEnabled) return;
    try {
      const audio = getAudioContext();
      if (!audio) return;
      const playTones = () => {
        if (audio.state !== 'running') return;
        const frequencies = type === 'win' ? [392, 523, 659] : type === 'O' ? [330, 247] : [440, 554];
        frequencies.forEach((frequency, index) => {
          const oscillator = audio.createOscillator();
          const gain = audio.createGain();
          oscillator.type = type === 'win' ? 'sine' : 'triangle';
          oscillator.frequency.value = frequency;
          gain.gain.setValueAtTime(.0001, audio.currentTime + index * .055);
          gain.gain.exponentialRampToValueAtTime(.075, audio.currentTime + index * .055 + .012);
          gain.gain.exponentialRampToValueAtTime(.0001, audio.currentTime + index * .055 + .16);
          oscillator.connect(gain).connect(audio.destination);
          oscillator.start(audio.currentTime + index * .055); oscillator.stop(audio.currentTime + index * .055 + .18);
        });
      };
      if (audio.state !== 'running' && audio.state !== 'closed') Promise.resolve(audio.resume()).then(playTones).catch(() => {});
      else playTones();
    } catch { /* Sound is an enhancement. */ }
  }

  function updateUI() {
    const remote = mode === 'remote' ? remoteController?.snapshot() : null;
    xScoreEl.textContent = scores.X;
    oScoreEl.textContent = scores.O;
    tieScoreEl.textContent = scores.ties;
    modeButtons.forEach(button => {
      const active = button.dataset.mode === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    levelButtons.forEach(button => {
      const active = Number(button.dataset.level) === config.level;
      const requested = Number(button.dataset.level) === Number(remote?.state?.requestedLevel);
      button.classList.toggle('active', active);
      button.classList.toggle('requested', requested);
      button.setAttribute('aria-pressed', String(active));
      button.disabled = mode === 'remote' && Boolean(remote?.session) && (remote.session.role === 'spectator' || remote.pending || Boolean(remote.state?.requestedLevel));
    });
    gameStage.classList.toggle('flat-board', config.depth === 1);
    const shape = config.depth === 1 ? `${config.size} × ${config.size} FLAT BOARD` : `${config.size} × ${config.size} × ${config.depth} CUBE`;
    boardShapeLabel.textContent = shape;
    winLengthLabel.textContent = `${config.winLength} IN A ROW WINS`;
    canvas.setAttribute('aria-label', `Interactive ${config.name.toLowerCase()} tic-tac-toe board`);
    gameStage.setAttribute('aria-label', config.depth === 1 ? 'Flat game board' : '3D game board');
    guideTitle.textContent = `Connect any ${config.winLength}`;
    guideText.textContent = config.depth === 1
      ? 'Build a line across a row, column, or diagonal. There are 8 ways to win.'
      : `Build a line across a row, column, layer, or diagonal through the cube. There are ${config.ways} playable ways to win${config.blockedCenter ? ' with the red center unavailable' : ''}.`;
    levelHelp.textContent = mode === 'remote' && remote?.state?.requestedLevel
      ? `Level ${remote.state.requestedLevel} requested · Respond in Remote Player`
      : mode === 'remote' && remote?.session
      ? `Level ${config.level} · Choose another level to request a change`
      : mode === 'remote'
        ? `Level ${config.level} · Choose before creating the remote room`
        : `Level ${config.level} · ${config.name}`;
    starterButtons.forEach(button => {
      const active = button.dataset.starter === startingPlayer;
      button.classList.toggle('starting', active);
      button.setAttribute('aria-pressed', String(active));
      button.disabled = mode === 'remote' && (!remote?.session || remote.session.role === 'spectator' || remote.pending);
    });
    starterHelp.textContent = mode === 'remote' && remote?.session?.role === 'spectator'
      ? `${startingPlayer} starts the ${moves.length || winner ? 'next' : 'current'} round.`
      : winner
        ? `${startingPlayer} starts the next round. Tap X or O to change it.`
        : moves.length
          ? 'The winner starts the next round. Tap X or O after the round to override.'
        : `${startingPlayer} starts this round. Tap X or O to choose.`;
    undoButton.disabled = mode === 'remote' || moves.length === 0 || Boolean(winner) || (mode === 'computer' && (currentPlayer === 'O' || moves.length < 2));
    newRoundButton.textContent = mode === 'remote' ? (remoteController?.actionLabel() || 'New round') : 'New round';
    newRoundButton.disabled = mode === 'remote' && (!remote?.session || remote.session.role === 'spectator' || remote.pending);
    clearScoreButton.disabled = mode === 'remote' && remote?.session?.role !== 'host';
    if (mode === 'remote') {
      if (!remote?.session) {
        turnDot.textContent = 'R'; turnDot.className = 'turn-dot'; turnLabel.textContent = 'Create a remote room';
      } else if (!remote.state) {
        turnDot.textContent = 'R'; turnDot.className = 'turn-dot'; turnLabel.textContent = 'Connecting to room';
      } else if (remote.session.role === 'host' && !remote.state.guestJoined) {
        turnDot.textContent = remote.session.mark; turnDot.className = `turn-dot ${remote.session.mark.toLowerCase()}-turn`; turnLabel.textContent = 'Waiting for opponent';
      } else if (remote.session.role === 'spectator') {
        turnDot.textContent = currentPlayer; turnDot.className = `turn-dot ${currentPlayer.toLowerCase()}-turn`; turnLabel.textContent = `${currentPlayer} to move — watching`;
      } else if (winner === 'tie') {
        turnDot.textContent = '—'; turnDot.className = 'turn-dot'; turnLabel.textContent = 'Round drawn';
      } else if (winner) {
        turnDot.textContent = winner; turnDot.className = `turn-dot ${winner.toLowerCase()}-turn`; turnLabel.textContent = winner === remote.session.mark ? 'You won the round' : 'Opponent won the round';
      } else {
        turnDot.textContent = currentPlayer; turnDot.className = `turn-dot ${currentPlayer.toLowerCase()}-turn`;
        turnLabel.textContent = currentPlayer === remote.session.mark ? `Your turn (${currentPlayer})` : `Opponent's turn (${currentPlayer})`;
      }
      return;
    }
    if (winner === 'tie') {
      turnDot.textContent = '—'; turnDot.className = 'turn-dot'; turnLabel.textContent = 'Round drawn';
    } else if (winner) {
      turnDot.textContent = winner; turnDot.className = `turn-dot ${winner.toLowerCase()}-turn`; turnLabel.textContent = `${winner} wins the round`;
    } else {
      turnDot.textContent = currentPlayer; turnDot.className = `turn-dot ${currentPlayer.toLowerCase()}-turn`;
      turnLabel.textContent = mode === 'computer' && currentPlayer === 'O' ? 'Computer is thinking' : `${currentPlayer} to move`;
    }
  }

  function placePiece(index, byComputer = false) {
    if (mode === 'remote') {
      if (index >= 0 && !board[index] && !winner) remoteController?.move(index);
      return;
    }
    if (index < 0 || board[index] || blockedCells.has(index) || winner || (mode === 'computer' && currentPlayer === 'O' && !byComputer)) return;
    board[index] = currentPlayer;
    moves.push({ index, player: currentPlayer, time: performance.now() });
    playSound(currentPlayer);
    const result = evaluateBoard();
    if (result) {
      winner = result.winner;
      winningLine = result.line;
      if (winner === 'tie') scores.ties += 1;
      else {
        scores[winner] += 1;
        startingPlayer = winner;
        spawnCelebration(winner);
        playSound('win');
      }
      saveState();
    } else {
      currentPlayer = currentPlayer === 'X' ? 'O' : 'X';
      if (mode === 'computer' && currentPlayer === 'O') aiTimer = window.setTimeout(computerMove, 470);
    }
    selectedCell = nextEmpty(index);
    updateUI();
  }

  function immediateMove(player) {
    for (const line of winningLines) {
      const values = line.map(index => board[index]);
      if (values.filter(value => value === player).length === config.winLength - 1 && values.filter(Boolean).length === config.winLength - 1) return line[values.indexOf(null)];
    }
    return -1;
  }

  function computerMove() {
    if (winner || currentPlayer !== 'O' || mode !== 'computer') return;
    let choice = immediateMove('O');
    if (choice < 0) choice = immediateMove('X');
    const preferred = preferredCell();
    if (choice < 0 && !board[preferred] && !blockedCells.has(preferred)) choice = preferred;
    if (choice < 0) {
      const empty = board.map((value, index) => value || blockedCells.has(index) ? -1 : index).filter(index => index >= 0);
      const ranked = empty.map(index => {
        let score = 0;
        winningLines.filter(line => line.includes(index)).forEach(line => {
          const values = line.map(i => board[i]);
          if (!values.includes('X')) score += 2 + values.filter(v => v === 'O').length * 4;
          if (!values.includes('O')) score += 1 + values.filter(v => v === 'X').length * 2;
        });
        const coord = cellCoords[index];
        const middle = (config.size - 1) / 2;
        score += 2 / (1 + Math.abs(coord.x - middle) + Math.abs(coord.y - middle) + Math.abs(coord.z - (config.depth - 1) / 2));
        return { index, score: score + Math.random() * 1.5 };
      }).sort((a,b) => b.score - a.score);
      choice = ranked[0].index;
    }
    placePiece(choice, true);
  }

  function nextEmpty(from) {
    for (let offset = 1; offset <= board.length; offset += 1) {
      const index = (from + offset) % board.length;
      if (!board[index] && !blockedCells.has(index)) return index;
    }
    return from;
  }

  function playerForTurn(moveCount) {
    return moveCount % 2 === 0 ? startingPlayer : (startingPlayer === 'X' ? 'O' : 'X');
  }

  function chooseStarter(player) {
    if (player !== 'X' && player !== 'O') return;
    if (mode === 'remote') {
      remoteController?.chooseStarter(player);
      return;
    }
    startingPlayer = player;
    saveState();
    if (!moves.length && !winner) {
      clearTimeout(aiTimer);
      currentPlayer = startingPlayer;
      if (mode === 'computer' && currentPlayer === 'O') aiTimer = window.setTimeout(computerMove, 470);
    }
    updateUI();
  }

  function resetBoardState() {
    clearTimeout(aiTimer);
    board = Array(cellCoords.length).fill(null); moves = []; currentPlayer = startingPlayer; winner = null; winningLine = []; particles = []; hoveredCell = -1; selectedCell = preferredCell();
  }

  function newRound() {
    if (mode === 'remote') {
      remoteController?.newRound();
      return;
    }
    resetBoardState();
    updateUI();
    if (mode === 'computer' && currentPlayer === 'O') aiTimer = window.setTimeout(computerMove, 470);
  }

  function applyRemoteState(payload, previous) {
    const remoteLevel = LEVELS[payload.level] ? Number(payload.level) : 2;
    if (config.level !== remoteLevel) configureBoard(remoteLevel);
    const oldBoard = board;
    const oldWinner = winner;
    const nextBoard = payload.board.split('').map(value => value === '.' ? null : value);
    const now = performance.now();
    moves = nextBoard.flatMap((player, index) => {
      if (!player) return [];
      const existing = moves.find(move => move.index === index);
      return [{ index, player, time: existing?.time ?? (oldBoard[index] ? 0 : now) }];
    });
    board = nextBoard;
    currentPlayer = payload.currentPlayer;
    startingPlayer = payload.startingPlayer;
    winner = payload.winner || null;
    winningLine = payload.winningLine || [];
    scores = { X: Number(payload.scores.X) || 0, O: Number(payload.scores.O) || 0, ties: Number(payload.scores.ties) || 0 };
    if (board[selectedCell] || blockedCells.has(selectedCell)) selectedCell = nextEmpty(selectedCell);
    if (previous) {
      const newIndex = nextBoard.findIndex((value, index) => value && !oldBoard[index]);
      if (newIndex >= 0) playSound(nextBoard[newIndex]);
      if (!oldWinner && winner && winner !== 'tie') { spawnCelebration(winner); playSound('win'); }
    }
    updateUI();
  }

  function undo() {
    if (!moves.length || winner) return;
    clearTimeout(aiTimer);
    const count = mode === 'computer' && moves.length >= 2 && currentPlayer === 'X' ? 2 : 1;
    for (let i = 0; i < count; i += 1) {
      const move = moves.pop();
      if (move) board[move.index] = null;
    }
    currentPlayer = playerForTurn(moves.length);
    selectedCell = moves.at(-1)?.index ?? preferredCell();
    updateUI();
  }

  function resetView() {
    camera.targetYaw = config.depth === 1 ? 0 : -0.61;
    camera.targetPitch = config.depth === 1 ? 0 : 0.43;
    camera.targetZoom = config.size === 4 ? .92 : 1;
  }

  function updatePointerHover(event) {
    if (!gesture.dragging) hoveredCell = pickCell(event.clientX, event.clientY);
  }

  canvas.addEventListener('pointerdown', event => {
    unlockAudio();
    canvas.setPointerCapture(event.pointerId);
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.dragging = true; gesture.moved = 0; gesture.startX = event.clientX; gesture.startY = event.clientY; gesture.lastX = event.clientX; gesture.lastY = event.clientY; gesture.startTime = performance.now();
    canvas.classList.add('dragging');
    if (activePointers.size === 2) {
      const [a,b] = [...activePointers.values()];
      gesture.pinchDistance = Math.hypot(a.x-b.x, a.y-b.y);
      gesture.pinchAngle = Math.atan2(b.y-a.y, b.x-a.x);
    }
  });

  canvas.addEventListener('pointermove', event => {
    if (!activePointers.has(event.pointerId)) { updatePointerHover(event); return; }
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (activePointers.size === 1) {
      const dx = event.clientX - gesture.lastX, dy = event.clientY - gesture.lastY;
      gesture.moved += Math.hypot(dx, dy);
      if (gesture.moved > 3) {
        camera.targetYaw -= dx * .008;
        camera.targetPitch = clamp(camera.targetPitch + dy * .007, -.95, .95);
      }
    } else if (activePointers.size >= 2) {
      const [a,b] = [...activePointers.values()];
      const distance = Math.hypot(a.x-b.x, a.y-b.y);
      const angle = Math.atan2(b.y-a.y, b.x-a.x);
      if (gesture.pinchDistance) camera.targetZoom = clamp(camera.targetZoom * distance / gesture.pinchDistance, .66, 1.75);
      let angleDelta = angle - gesture.pinchAngle;
      if (angleDelta > Math.PI) angleDelta -= Math.PI * 2;
      if (angleDelta < -Math.PI) angleDelta += Math.PI * 2;
      camera.targetYaw -= angleDelta * .7;
      gesture.pinchDistance = distance; gesture.pinchAngle = angle; gesture.moved += Math.abs(distance - gesture.pinchDistance) + 4;
    }
    gesture.lastX = event.clientX; gesture.lastY = event.clientY;
  });

  function endPointer(event) {
    const wasMultiTouch = activePointers.size > 1;
    activePointers.delete(event.pointerId);
    if (!activePointers.size) {
      // Fingers naturally drift farther than a mouse during a deliberate tap.
      // Keep that small motion from being mistaken for board rotation on phones.
      const tapTravel = event.pointerType === 'touch' ? 18 : 8;
      const tapDuration = event.pointerType === 'touch' ? 650 : 420;
      const isTap = !wasMultiTouch && gesture.moved < tapTravel && performance.now() - gesture.startTime < tapDuration;
      gesture.dragging = false; canvas.classList.remove('dragging');
      if (isTap) placePiece(pickCell(event.clientX, event.clientY));
      updatePointerHover(event);
    } else {
      const remaining = [...activePointers.values()][0];
      gesture.lastX = remaining.x; gesture.lastY = remaining.y;
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { if (!gesture.dragging) hoveredCell = -1; });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    camera.targetZoom = clamp(camera.targetZoom * Math.exp(-event.deltaY * .0012), .66, 1.75);
  }, { passive: false });

  canvas.addEventListener('keydown', event => {
    const coord = { ...cellCoords[selectedCell] };
    let handled = true;
    if (event.key === 'ArrowLeft') coord.x = (coord.x + config.size - 1) % config.size;
    else if (event.key === 'ArrowRight') coord.x = (coord.x + 1) % config.size;
    else if (event.key === 'ArrowUp') coord.y = (coord.y + config.size - 1) % config.size;
    else if (event.key === 'ArrowDown') coord.y = (coord.y + 1) % config.size;
    else if (event.key === 'PageUp') coord.z = (coord.z + 1) % config.depth;
    else if (event.key === 'PageDown') coord.z = (coord.z + config.depth - 1) % config.depth;
    else if (event.key === 'Enter' || event.key === ' ') placePiece(selectedCell);
    else if (event.key === '+' || event.key === '=') camera.targetZoom = clamp(camera.targetZoom * 1.1, .66, 1.75);
    else if (event.key === '-' || event.key === '_') camera.targetZoom = clamp(camera.targetZoom / 1.1, .66, 1.75);
    else if (event.key.toLowerCase() === 'r') resetView();
    else handled = false;
    if (handled) {
      event.preventDefault();
      const candidate = indexOf(coord.x, coord.y, coord.z);
      selectedCell = blockedCells.has(candidate) ? nextEmpty(candidate) : candidate;
    }
  });

  newRoundButton.addEventListener('click', newRound);
  document.querySelector('#undoButton').addEventListener('click', undo);
  document.querySelector('#resetViewButton').addEventListener('click', resetView);
  clearScoreButton.addEventListener('click', () => {
    clearDialogText.textContent = mode === 'remote' ? 'This resets the shared X wins, O wins, and draws for this room.' : 'This resets X wins, O wins, and draws on this device.';
    clearDialog.hidden = false; document.querySelector('#cancelClearButton').focus();
  });
  document.querySelector('#cancelClearButton').addEventListener('click', () => { clearDialog.hidden = true; document.querySelector('#clearScoreButton').focus(); });
  document.querySelector('#confirmClearButton').addEventListener('click', () => {
    if (mode === 'remote') remoteController?.clearScore();
    else { scores = { X: 0, O: 0, ties: 0 }; saveState(); updateUI(); }
    clearDialog.hidden = true;
  });
  clearDialog.addEventListener('click', event => { if (event.target === clearDialog) clearDialog.hidden = true; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !clearDialog.hidden) clearDialog.hidden = true; });
  modeButtons.forEach(button => button.addEventListener('click', () => {
    const requestedMode = button.dataset.mode;
    if (requestedMode === mode) return;
    if (requestedMode === 'remote') {
      switchMode('remote'); configureBoard(selectedLevel); saveState(); resetBoardState(); remoteController?.activate(); updateUI();
    } else {
      remoteController?.deactivate(); switchMode(requestedMode); configureBoard(selectedLevel); saveState(); newRound();
    }
  }));
  levelButtons.forEach(button => button.addEventListener('click', () => {
    const requestedLevel = Number(button.dataset.level);
    const remote = mode === 'remote' ? remoteController?.snapshot() : null;
    if (remote?.session) {
      if (remote.session.role === 'spectator' || remote.pending || remote.state?.requestedLevel || requestedLevel === config.level) return;
      remoteController?.requestLevel(requestedLevel);
      return;
    }
    if (!LEVELS[requestedLevel] || requestedLevel === selectedLevel) return;
    selectedLevel = requestedLevel;
    configureBoard(selectedLevel);
    saveState();
    if (mode === 'remote') { resetBoardState(); updateUI(); }
    else newRound();
  }));
  starterButtons.forEach(button => button.addEventListener('click', () => chooseStarter(button.dataset.starter)));
  document.querySelector('#soundButton').addEventListener('click', event => {
    soundEnabled = !soundEnabled; saveState();
    event.currentTarget.classList.toggle('muted', !soundEnabled);
    event.currentTarget.setAttribute('aria-pressed', String(soundEnabled));
    event.currentTarget.setAttribute('aria-label', soundEnabled ? 'Turn sound off' : 'Turn sound on');
    remoteController?.setVoiceOutputEnabled(soundEnabled);
    if (soundEnabled) { unlockAudio(); playSound('X'); }
  });

  loadState();
  configureBoard(selectedLevel);
  remoteController = window.createPrismRemote?.({
    getStartingPlayer: () => startingPlayer,
    getSelectedLevel: () => selectedLevel,
    onEnterRemote: () => {
      if (mode !== 'remote') { switchMode('remote'); configureBoard(selectedLevel); saveState(); resetBoardState(); }
      updateUI();
    },
    onLeaveRemote: () => { switchMode('local'); configureBoard(selectedLevel); saveState(); newRound(); },
    onState: applyRemoteState,
    onStatusChange: () => updateUI(),
    isSoundEnabled: () => soundEnabled
  });
  document.querySelector('#soundButton').classList.toggle('muted', !soundEnabled);
  document.querySelector('#soundButton').setAttribute('aria-pressed', String(soundEnabled));
  updateUI();
  remoteController?.start();
  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 150));
  window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js').catch(() => {});
  animationFrame = requestAnimationFrame(render);
  window.addEventListener('pagehide', () => cancelAnimationFrame(animationFrame));

  window.PrismXO = {
    get winningLines() { return winningLines.map(line => [...line]); },
    evaluateBoard,
    newRound,
    selectLevel(level) {
      if (mode === 'remote' || !LEVELS[level]) return false;
      selectedLevel = Number(level); configureBoard(selectedLevel); newRound(); updateUI(); return true;
    },
    getState: () => ({ board: [...board], currentPlayer, startingPlayer, winner, mode, level: config.level, blockedCells: [...blockedCells], scores: { ...scores }, remote: remoteController?.snapshot() })
  };
})();
