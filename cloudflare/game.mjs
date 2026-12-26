const sizes = [0, 9, 27, 27, 64];
const other = mark => mark === 'X' ? 'O' : 'X';
const validLevel = n => Number.isInteger(n) && n >= 1 && n <= 4;
const secret = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function check(condition, message = 'That action is unavailable.') {
  if (!condition) throw new Error(message);
}

export function winningLines(level) {
  const n = level === 4 ? 4 : 3;
  const depth = level === 1 ? 1 : n;
  const lines = [];
  for (let start = 0; start < sizes[level]; start++) {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const step = dx + n * dy + n * n * dz;
      if (step <= 0) continue;
      const x = start % n + dx * (n - 1);
      const y = Math.floor(start / n) % n + dy * (n - 1);
      const z = Math.floor(start / (n*n)) + dz * (n - 1);
      if (x < 0 || x >= n || y < 0 || y >= n || z < 0 || z >= depth) continue;
      const line = Array.from({ length: n }, (_, i) => start + step * i);
      if (level !== 3 || !line.includes(13)) lines.push(line);
    }
  }
  return lines;
}

const lines = [1, 2, 3, 4].map(winningLines);
const zero = () => ({ X: 0, O: 0, ties: 0 });

function reset(game) {
  Object.assign(game, {
    board: '.'.repeat(sizes[game.level]), currentPlayer: game.startingPlayer,
    winner: '', winningLine: [], restartRequestedBy: '', requestedLevel: 0,
    levelRequestedBy: '', round: game.round + 1
  });
}

export function create({ hostToken, inviteToken, hostMark, startingPlayer, level }) {
  check(secret(hostToken) && secret(inviteToken) && hostToken !== inviteToken);
  check(validLevel(level) && [hostMark, startingPlayer].every(m => m === 'X' || m === 'O'));
  const game = { startingPlayer, level, round: 0, version: 1, scores: zero(), guestJoined: false };
  reset(game);
  return { hostToken, inviteToken, hostMark, guestToken: null, game };
}

export function seat(room, msg) {
  if (msg.action === 'join') {
    check(secret(msg.inviteToken) && msg.inviteToken === room.inviteToken, 'Invalid invitation.');
    check(secret(msg.guestToken) && msg.guestToken !== room.hostToken && msg.guestToken !== room.inviteToken);
    if (!room.guestToken) {
      room.guestToken = msg.guestToken;
      room.game.guestJoined = true;
      room.game.version++;
    }
    return msg.guestToken === room.guestToken ? 'guest' : 'spectator';
  }
  check(msg.action === 'state');
  if (secret(msg.token) && msg.token === room.hostToken) return 'host';
  if (secret(msg.token) && msg.token === room.guestToken) return 'guest';
  check(msg.token === '', 'Invalid seat.');
  return 'spectator';
}

export function markFor(room, role) {
  return role === 'host' ? room.hostMark : role === 'guest' ? other(room.hostMark) : '';
}

export function play(room, role, msg) {
  const g = room.game, mark = markFor(room, role);
  check(mark, 'Watch-only room.');
  check(msg.version === g.version, 'The board changed. Try again.');
  switch (msg.action) {
    case 'move': {
      const cell = msg.cell;
      check(g.guestJoined, 'Wait for the other player to join.');
      check(!g.winner && mark === g.currentPlayer && Number.isInteger(cell) && g.board[cell] === '.');
      check(g.level !== 3 || cell !== 13);
      g.board = g.board.slice(0, cell) + mark + g.board.slice(cell + 1);
      g.winningLine = lines[g.level - 1].find(line => line.every(i => g.board[i] === mark)) || [];
      if (g.winningLine.length) {
        g.winner = g.startingPlayer = mark;
        g.scores[mark]++;
      } else if (![...g.board].some((v, i) => v === '.' && !(g.level === 3 && i === 13))) {
        g.winner = 'tie';
        g.scores.ties++;
      } else g.currentPlayer = other(mark);
      g.restartRequestedBy = '';
      break;
    }
    case 'starter':
      check(msg.starter === 'X' || msg.starter === 'O');
      g.startingPlayer = msg.starter;
      if (!/[XO]/.test(g.board)) g.currentPlayer = msg.starter;
      break;
    case 'clearscore':
      check(role === 'host', 'Only the room creator can clear scores.');
      g.scores = zero();
      break;
    case 'newround':
      if (g.winner || !/[XO]/.test(g.board) || g.restartRequestedBy === other(mark)) reset(g);
      else g.restartRequestedBy = g.restartRequestedBy ? '' : mark;
      break;
    case 'level':
      if (msg.decision === 'request') {
        check(validLevel(msg.level) && msg.level !== g.level && !g.requestedLevel);
        g.requestedLevel = msg.level;
        g.levelRequestedBy = mark;
      } else {
        check(['accept', 'decline', 'cancel'].includes(msg.decision) && g.requestedLevel);
        check((msg.decision === 'cancel') === (g.levelRequestedBy === mark));
        if (msg.decision === 'accept') {
          g.level = g.requestedLevel;
          reset(g);
        }
        g.requestedLevel = 0;
        g.levelRequestedBy = '';
      }
      break;
    default: throw new Error('Unknown action.');
  }
  g.version++;
}
