import test from 'node:test';
import assert from 'node:assert/strict';
import { create, seat, play, winningLines } from './game.mjs';

const setup = { hostToken: 'a'.repeat(64), inviteToken: 'b'.repeat(64), hostMark: 'X', startingPlayer: 'X', level: 2 };
const invite = { action: 'join', inviteToken: setup.inviteToken, guestToken: 'c'.repeat(64) };
function action(room, role, name, extra = {}) {
  play(room, role, { action: name, version: room.game.version, ...extra });
}
function joined(level) {
  const room = create({ ...setup, level });
  assert.equal(seat(room, invite), 'guest');
  return room;
}

test('a single guest can claim the invitation and reconnect', () => {
  const room = create(setup);
  assert.throws(() => action(room, 'host', 'move', { cell: 0 }));
  assert.throws(() => seat(room, { ...invite, inviteToken: setup.hostToken }));
  assert.equal(seat(room, invite), 'guest');
  assert.equal(seat(room, { ...invite, guestToken: 'd'.repeat(64) }), 'spectator');
  assert.equal(seat(room, { action: 'state', token: invite.guestToken }), 'guest');
  assert.equal(seat(room, { action: 'state', token: setup.hostToken }), 'host');
  assert.equal(seat(room, { action: 'state', token: '' }), 'spectator');
  assert.throws(() => action(room, 'spectator', 'move', { cell: 1 }));
  assert.throws(() => action(room, 'guest', 'clearscore'));
  assert.equal(/token/i.test(JSON.stringify(room.game)), false);
});

test('all 169 lines win once, while partial lines do not', () => {
  for (const level of [1, 2, 3, 4]) {
    const lines = winningLines(level);
    assert.equal(new Set(lines.map(String)).size, [0,8,49,36,76][level]);
    for (const line of lines) {
      const room = joined(level);
      const filler = Array.from(room.game.board, (_, index) => index)
        .filter(i => !line.includes(i) && i !== 13);
      for (const [i, cell] of line.entries()) {
        if (i) action(room, 'guest', 'move', { cell: filler[i-1] });
        assert.equal(room.game.winner, '');
        action(room, 'host', 'move', { cell });
      }
      assert.equal(room.game.winner, 'X');
      assert.equal(room.game.scores.X, 1);
      assert.throws(() => action(room, 'guest', 'move', { cell: filler[4] }));
      action(room, 'guest', 'newround');
      assert.equal(room.game.currentPlayer, 'X');
    }
  }
});

test('invalid cells, stale commands and unilateral changes are rejected', () => {
  const r = joined(3);
  for (const cell of [13, -1, '1', 27, 1.2]) assert.throws(() => action(r,'host','move',{ cell }));
  assert.throws(() => action(r,'guest','move',{cell: 1}));
  assert.throws(() => action(r,'host','move',{cell: 1, version: 0}));
  action(r,'host','move',{cell: 1});
  assert.throws(() => action(r,'guest','move',{cell: 1}));
  action(r,'host','newround');
  assert.equal(r.game.board[1],'X');
  action(r,'guest','newround');
  assert.equal(r.game.board[1],'.');
  action(r,'guest','level',{decision:'request',level:4});
  assert.throws(() => action(r,'guest','level',{decision:'accept'}));
  action(r,'host','level',{decision:'accept'});
  assert.equal(r.game.board.length,64);
  action(r,'guest','starter',{starter:'O'});
  assert.equal(r.game.currentPlayer,'O');
});

test('a draw preserves the starter and the host controls scores', () => {
  const r = joined(1);
  [0,1,2,4,3,5,7,6,8].forEach((cell,i) => action(r, i%2 ? 'guest' : 'host','move',{cell}));
  assert.equal(r.game.winner,'tie');
  action(r,'guest','newround');
  assert.equal(r.game.scores.ties,1);
  assert.equal(r.game.startingPlayer,'X');
  action(r,'host','clearscore');
  assert.equal(r.game.scores.ties,0);
});
