const path = require('path');
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 20;
const DICE_PER_PLAYER = 5;
const HISTORY_LIMIT = 20;
const DISCONNECT_GRACE_MS = 15000;

const rooms = new Map();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function shuffle(list) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function createDiceSet() {
  return Array.from({ length: DICE_PER_PLAYER }, () => randomInt(1, 6));
}

function normalizeNickname(value) {
  return String(value || '').trim().slice(0, 20);
}

function normalizeRoomId(value) {
  return String(value || '').trim().slice(0, 4);
}

function isValidMode(mode) {
  return mode === 'global' || mode === 'team';
}

function createRoomId() {
  let roomId = '';
  do {
    roomId = String(randomInt(0, 9999)).padStart(4, '0');
  } while (rooms.has(roomId));
  return roomId;
}

function getRoom(roomId) {
  return rooms.get(normalizeRoomId(roomId));
}

function getPlayerByNickname(room, nickname) {
  const normalized = normalizeNickname(nickname);
  return room.players.find((player) => player.nickname === normalized) || null;
}

function requireRoom(roomId) {
  const room = getRoom(roomId);
  if (!room) {
    const error = new Error('房间不存在');
    error.status = 404;
    throw error;
  }
  pruneDisconnectedPlayers(room);
  if (!rooms.has(room.id)) {
    const error = new Error('房间不存在');
    error.status = 404;
    throw error;
  }
  return room;
}

function requirePlayer(room, nickname) {
  const player = getPlayerByNickname(room, nickname);
  if (!player) {
    const error = new Error('玩家不在该房间中');
    error.status = 404;
    throw error;
  }
  player.disconnectedAt = null;
  return player;
}

function requireOwner(room, nickname) {
  const player = requirePlayer(room, nickname);
  if (!player.isOwner) {
    const error = new Error('只有房主可以执行该操作');
    error.status = 403;
    throw error;
  }
  return player;
}

function addHistory(room, text) {
  room.history.push({
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    text,
    createdAt: new Date().toISOString()
  });
  if (room.history.length > HISTORY_LIMIT) {
    room.history = room.history.slice(-HISTORY_LIMIT);
  }
}

function getActivePlayers(room) {
  return room.players.filter((player) => !player.eliminated);
}

function getActivePlayersByTeam(room, team) {
  return room.players.filter((player) => !player.eliminated && player.team === team);
}

function getPlayerIndex(room, playerId) {
  return room.players.findIndex((player) => player.id === playerId);
}

function getPlayerById(room, playerId) {
  return room.players.find((player) => player.id === playerId) || null;
}

function pruneDisconnectedPlayers(room) {
  const now = Date.now();
  const expiredPlayers = room.players.filter((player) => player.disconnectedAt && now - player.disconnectedAt >= DISCONNECT_GRACE_MS);

  expiredPlayers.forEach((player) => {
    addHistory(room, `${player.nickname} 断线超时，已离开房间`);
    removePlayerFromRoom(room, player);
  });
}

function getNextActivePlayerId(room, currentPlayerId) {
  const activePlayers = getActivePlayers(room);
  if (activePlayers.length <= 1) {
    return activePlayers[0] ? activePlayers[0].id : null;
  }
  const startIndex = getPlayerIndex(room, currentPlayerId);
  for (let offset = 1; offset <= room.players.length; offset += 1) {
    const candidate = room.players[(startIndex + offset) % room.players.length];
    if (candidate && !candidate.eliminated) {
      return candidate.id;
    }
  }
  return null;
}

function compareBid(nextBid, currentBid) {
  if (!currentBid) {
    return true;
  }
  if (nextBid.quantity > currentBid.quantity) {
    return true;
  }
  return nextBid.quantity === currentBid.quantity && nextBid.face > currentBid.face;
}

function countMatchingDice(dice, face) {
  return dice.filter((value) => value === 1 || value === face).length;
}

function summarizeRevealPlayers(room, playerIds) {
  return playerIds
    .map((playerId) => getPlayerById(room, playerId))
    .filter(Boolean)
    .map((player) => ({
      nickname: player.nickname,
      team: player.team,
      dice: [...player.dice]
    }));
}

function getMaxBidQuantity(room) {
  const eligiblePlayerCount = getEligiblePlayerIds(room).length;
  if (eligiblePlayerCount > 0) {
    return eligiblePlayerCount * DICE_PER_PLAYER;
  }
  return getActivePlayers(room).length * DICE_PER_PLAYER;
}

function resetPlayerForWaiting(player) {
  player.team = null;
  player.dice = [];
  player.eliminated = false;
}

function createGameState() {
  return {
    round: 0,
    turnPlayerId: null,
    currentBid: null,
    starterPlayerId: null,
    reveal: null,
    waitingAdvance: false,
    duel: null,
    winner: null,
    winningTeam: null
  };
}

function assignPlayersToTeams(room, players, resetEliminated = false) {
  const selectedIds = new Set(players.map((player) => player.id));
  const shuffled = shuffle(players);

  room.players.forEach((player) => {
    if (!selectedIds.has(player.id)) {
      player.team = null;
      player.dice = [];
      return;
    }

    if (resetEliminated) {
      player.eliminated = false;
    }
    player.dice = [];
  });

  shuffled.forEach((player, index) => {
    player.team = index % 2 === 0 ? 'A' : 'B';
  });
}

function prepareGlobalRound(room) {
  const survivors = getActivePlayers(room);
  room.game.round += 1;
  room.game.currentBid = null;
  room.game.reveal = null;
  room.game.waitingAdvance = false;
  room.game.duel = null;
  survivors.forEach((player) => {
    player.dice = createDiceSet();
  });
  const starter = survivors[Math.floor(Math.random() * survivors.length)];
  room.game.starterPlayerId = starter.id;
  room.game.turnPlayerId = starter.id;
  addHistory(room, `第 ${room.game.round} 轮开始，${starter.nickname} 先手`);
}

function assignTeams(room) {
  assignPlayersToTeams(room, room.players, true);
}

function finishTeamTournament(room) {
  const survivors = getActivePlayers(room);
  room.status = 'finished';
  room.game.waitingAdvance = false;
  room.game.currentBid = null;
  room.game.turnPlayerId = null;
  room.game.starterPlayerId = null;
  room.game.duel = null;
  room.game.winningTeam = null;
  room.game.winner = survivors.map((player) => player.nickname);

  if (survivors[0]) {
    addHistory(room, `比赛结束，${survivors[0].nickname} 获得最终胜利`);
  }
}

function prepareNextTeamRound(room) {
  const survivors = getActivePlayers(room);
  if (survivors.length <= 1) {
    finishTeamTournament(room);
    return;
  }

  assignPlayersToTeams(room, survivors);
  const teamA = getActivePlayersByTeam(room, 'A').map((player) => player.nickname);
  const teamB = getActivePlayersByTeam(room, 'B').map((player) => player.nickname);
  addHistory(room, `进入下一轮分组: A组 ${teamA.join('、')} | B组 ${teamB.join('、')}`);
  room.game.winningTeam = null;
  room.game.winner = null;
  startTeamDuel(room);
}

function startTeamDuel(room) {
  const teamA = getActivePlayersByTeam(room, 'A');
  const teamB = getActivePlayersByTeam(room, 'B');

  if (teamA.length === 0 || teamB.length === 0) {
    prepareNextTeamRound(room);
    return;
  }

  room.game.round += 1;
  room.game.currentBid = null;
  room.game.reveal = null;
  room.game.waitingAdvance = false;

  const duel = {
    teamAPlayerId: teamA[0].id,
    teamBPlayerId: teamB[0].id,
    duelNumber: room.game.round
  };

  teamA[0].dice = createDiceSet();
  teamB[0].dice = createDiceSet();
  room.players.forEach((player) => {
    if (player.id !== duel.teamAPlayerId && player.id !== duel.teamBPlayerId) {
      player.dice = [];
    }
  });

  const starters = [duel.teamAPlayerId, duel.teamBPlayerId];
  room.game.starterPlayerId = starters[Math.floor(Math.random() * starters.length)];
  room.game.turnPlayerId = room.game.starterPlayerId;
  room.game.duel = duel;

  const playerA = getPlayerById(room, duel.teamAPlayerId);
  const playerB = getPlayerById(room, duel.teamBPlayerId);
  addHistory(room, `第 ${duel.duelNumber} 场对战开始，${playerA.nickname}(A) vs ${playerB.nickname}(B)`);
}

function prepareNextPhase(room) {
  if (room.mode === 'global') {
    const survivors = getActivePlayers(room);
    if (survivors.length <= 1) {
      room.status = 'finished';
      room.game.waitingAdvance = false;
      room.game.turnPlayerId = null;
      room.game.currentBid = null;
      room.game.winner = survivors[0] ? [survivors[0].nickname] : [];
      if (survivors[0]) {
        addHistory(room, `比赛结束，${survivors[0].nickname} 获胜`);
      }
      return;
    }
    prepareGlobalRound(room);
    return;
  }

  const survivors = getActivePlayers(room);
  if (survivors.length <= 1) {
    finishTeamTournament(room);
    return;
  }

  const teamA = getActivePlayersByTeam(room, 'A');
  const teamB = getActivePlayersByTeam(room, 'B');
  if (teamA.length === 0 || teamB.length === 0) {
    prepareNextTeamRound(room);
    return;
  }

  room.game.winningTeam = null;
  room.game.winner = null;
  startTeamDuel(room);
}

function finalizeGlobalGameIfNeeded(room) {
  if (room.mode !== 'global') {
    return false;
  }

  const survivors = getActivePlayers(room);
  if (survivors.length > 1) {
    return false;
  }

  room.status = 'finished';
  room.game.waitingAdvance = false;
  room.game.turnPlayerId = null;
  room.game.currentBid = null;
  room.game.duel = null;
  room.game.winner = survivors[0] ? [survivors[0].nickname] : [];
  room.game.winningTeam = null;

  if (survivors[0]) {
    addHistory(room, `比赛结束，${survivors[0].nickname} 获胜`);
  }

  return true;
}

function clearWaitingState(room) {
  room.players.forEach((player) => {
    resetPlayerForWaiting(player);
  });
  room.status = 'waiting';
  room.mode = room.mode || 'global';
  room.game = createGameState();
}

function ensureNotPlaying(room) {
  if (room.status === 'playing') {
    const error = new Error('游戏进行中，暂不可执行该操作');
    error.status = 409;
    throw error;
  }
}

function ensureWaitingRoom(room) {
  if (room.status !== 'waiting') {
    const error = new Error('只有房间回到大厅状态后，其他玩家才能加入');
    error.status = 409;
    throw error;
  }
}

function validateBidBody(body, maxQuantity) {
  const quantity = Number.parseInt(body.quantity, 10);
  const face = Number.parseInt(body.face, 10);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantity) {
    const error = new Error(`数量必须是 1 到 ${maxQuantity} 的整数`);
    error.status = 400;
    throw error;
  }
  if (!Number.isInteger(face) || face < 1 || face > 6) {
    const error = new Error('点数必须是 1 到 6');
    error.status = 400;
    throw error;
  }
  return { quantity, face };
}

function getEligiblePlayerIds(room) {
  if (room.mode === 'global') {
    return getActivePlayers(room).map((player) => player.id);
  }
  if (!room.game.duel) {
    return [];
  }
  return [room.game.duel.teamAPlayerId, room.game.duel.teamBPlayerId];
}

function resolveCall(room, caller) {
  const bid = room.game.currentBid;
  const bidder = getPlayerById(room, bid.playerId);
  const relevantPlayerIds = getEligiblePlayerIds(room);
  const total = relevantPlayerIds.reduce((sum, playerId) => {
    const player = getPlayerById(room, playerId);
    if (!player) {
      return sum;
    }
    return sum + countMatchingDice(player.dice, bid.face);
  }, 0);
  const bidIsTrue = total >= bid.quantity;
  const loser = bidIsTrue ? caller : bidder;
  const revealPlayers = summarizeRevealPlayers(room, relevantPlayerIds);
  loser.eliminated = true;
  loser.dice = [];

  room.game.reveal = {
    bid: {
      quantity: bid.quantity,
      face: bid.face,
      bidder: bidder.nickname
    },
    caller: caller.nickname,
    result: bidIsTrue ? 'true' : 'false',
    total,
    loser: loser.nickname,
    players: revealPlayers
  };
  room.game.waitingAdvance = true;
  room.game.currentBid = null;
  room.game.turnPlayerId = null;

  addHistory(
    room,
    `${caller.nickname} 开叫，实际有 ${total} 个 ${bid.face}，出价${bidIsTrue ? '为真' : '为假'}，${loser.nickname} 出局`
  );

  if (room.mode === 'team') {
    const teamA = getActivePlayersByTeam(room, 'A');
    const teamB = getActivePlayersByTeam(room, 'B');
    if (teamA.length === 0 || teamB.length === 0) {
      const winningTeam = teamA.length > 0 ? 'A' : 'B';
      const winners = (teamA.length > 0 ? teamA : teamB).map((player) => player.nickname);
      room.game.winningTeam = winningTeam;
      room.game.winner = winners;

      if (getActivePlayers(room).length <= 1) {
        finishTeamTournament(room);
      } else {
        addHistory(room, `${winningTeam} 组本轮胜出，${winners.join('、')} 晋级，等待进入下一轮`);
      }
      return;
    }
  }

  finalizeGlobalGameIfNeeded(room);
}

function serializeRoom(room, viewerNickname) {
  const viewer = viewerNickname ? getPlayerByNickname(room, viewerNickname) : null;
  const duelIds = getEligiblePlayerIds(room);
  return {
    roomId: room.id,
    mode: room.mode,
    status: room.status,
    maxPlayers: MAX_PLAYERS,
    ownerNickname: room.players.find((player) => player.isOwner)?.nickname || null,
    playerCount: room.players.length,
    players: room.players.map((player) => {
      const revealedPlayer = room.game.reveal?.players.find((item) => item.nickname === player.nickname) || null;
      const canSeeDice = Boolean(
        viewer && (
          player.nickname === viewer.nickname ||
          (room.mode === 'team' && viewer.team && player.team === viewer.team) ||
          Boolean(revealedPlayer)
        )
      );

      return {
        nickname: player.nickname,
        isOwner: player.isOwner,
        eliminated: player.eliminated,
        team: player.team,
        diceCount: revealedPlayer ? revealedPlayer.dice.length : player.dice.length,
        dice: canSeeDice ? (revealedPlayer ? revealedPlayer.dice : player.dice) : []
      };
    }),
    game: {
      round: room.game.round,
      turnNickname: getPlayerById(room, room.game.turnPlayerId)?.nickname || null,
      starterNickname: getPlayerById(room, room.game.starterPlayerId)?.nickname || null,
      currentBid: room.game.currentBid
        ? {
            quantity: room.game.currentBid.quantity,
            face: room.game.currentBid.face,
            bidder: getPlayerById(room, room.game.currentBid.playerId)?.nickname || null
          }
        : null,
      duel: room.game.duel
        ? {
            duelNumber: room.game.duel.duelNumber,
            teamAPlayer: getPlayerById(room, room.game.duel.teamAPlayerId)?.nickname || null,
            teamBPlayer: getPlayerById(room, room.game.duel.teamBPlayerId)?.nickname || null,
            eligiblePlayers: duelIds
              .map((playerId) => getPlayerById(room, playerId))
              .filter(Boolean)
              .map((player) => player.nickname)
          }
        : null,
      reveal: room.game.reveal,
      waitingAdvance: room.game.waitingAdvance,
      winner: room.game.winner,
      winningTeam: room.game.winningTeam
    },
    history: room.history.slice(-5).reverse()
  };
}

function isPlayerInCurrentRound(room, player) {
  if (room.status !== 'playing') {
    return false;
  }

  if (room.mode === 'team') {
    if (!room.game.duel) {
      return false;
    }
    return room.game.duel.teamAPlayerId === player.id || room.game.duel.teamBPlayerId === player.id;
  }

  return !player.eliminated;
}

function resetRoomAfterParticipantLeave(room, player) {
  addHistory(room, `${player.nickname} 在进行中的对局中离开，当前对局已结束，房间回到大厅状态`);
  clearWaitingState(room);
}

function removePlayerFromRoom(room, player) {
  const wasParticipantInCurrentRound = isPlayerInCurrentRound(room, player);
  room.players = room.players.filter((item) => item.id !== player.id);

  if (room.players.length === 0) {
    rooms.delete(room.id);
    return;
  }

  if (!room.players.some((item) => item.isOwner)) {
    room.players[0].isOwner = true;
    addHistory(room, `${room.players[0].nickname} 成为新房主`);
  }

  if (room.status !== 'playing') {
    return;
  }

  if (wasParticipantInCurrentRound) {
    resetRoomAfterParticipantLeave(room, player);
    return;
  }

  if (room.mode === 'global') {
    return;
  }
}

function createPlayer(nickname) {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    nickname,
    isOwner: false,
    team: null,
    dice: [],
    eliminated: false,
    disconnectedAt: null
  };
}

app.get('/health', (req, res) => {
  res.json({ ok: true, rooms: rooms.size, uptime: process.uptime() });
});

app.get('/api/state', (req, res, next) => {
  try {
    const room = requireRoom(req.query.roomId);
    const nickname = normalizeNickname(req.query.nickname);
    const player = nickname ? getPlayerByNickname(room, nickname) : null;
    if (nickname && !player) {
      const error = new Error('玩家不在该房间中');
      error.status = 404;
      throw error;
    }
    if (player) {
      player.disconnectedAt = null;
    }
    res.json({ ok: true, room: serializeRoom(room, nickname) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/rooms', (req, res, next) => {
  try {
    const nickname = normalizeNickname(req.body.nickname);
    if (!nickname) {
      const error = new Error('昵称不能为空');
      error.status = 400;
      throw error;
    }

    const roomId = createRoomId();
    const room = {
      id: roomId,
      mode: 'global',
      status: 'waiting',
      players: [],
      history: [],
      game: createGameState()
    };

    const owner = createPlayer(nickname);
    owner.isOwner = true;
    room.players.push(owner);
    addHistory(room, `${nickname} 创建了房间`);
    rooms.set(roomId, room);

    res.status(201).json({ ok: true, room: serializeRoom(room, nickname) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/join', (req, res, next) => {
  try {
    const nickname = normalizeNickname(req.body.nickname);
    const roomId = normalizeRoomId(req.body.roomId);
    if (!nickname) {
      const error = new Error('昵称不能为空');
      error.status = 400;
      throw error;
    }
    if (!/^\d{4}$/.test(roomId)) {
      const error = new Error('房号必须是 4 位数字');
      error.status = 400;
      throw error;
    }

    const room = requireRoom(roomId);
    ensureWaitingRoom(room);

    if (room.players.length >= MAX_PLAYERS) {
      const error = new Error('房间已满');
      error.status = 409;
      throw error;
    }
    if (getPlayerByNickname(room, nickname)) {
      const error = new Error('同一房间内昵称不能重复');
      error.status = 409;
      throw error;
    }

    const player = createPlayer(nickname);
    room.players.push(player);
    addHistory(room, `${nickname} 加入了房间`);

    res.status(201).json({ ok: true, room: serializeRoom(room, nickname) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/start', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    requireOwner(room, req.body.nickname);
    const mode = String(req.body.mode || room.mode || '').trim();

    if (room.players.length < 2) {
      const error = new Error('至少需要 2 名玩家才能开始');
      error.status = 400;
      throw error;
    }
    if (room.status === 'playing') {
      const error = new Error('游戏已经开始');
      error.status = 409;
      throw error;
    }
    if (!isValidMode(mode)) {
      const error = new Error('模式必须是 global 或 team');
      error.status = 400;
      throw error;
    }

    room.mode = mode;
    room.players.forEach((player) => {
      player.eliminated = false;
      player.dice = [];
    });
    room.status = 'playing';
    room.game = createGameState();
    addHistory(room, `房主开始了 ${room.mode} 模式游戏`);

    if (room.mode === 'team') {
      assignTeams(room);
      addHistory(room, `已完成随机分队: A组 ${getActivePlayersByTeam(room, 'A').map((player) => player.nickname).join('、')} | B组 ${getActivePlayersByTeam(room, 'B').map((player) => player.nickname).join('、')}`);
      startTeamDuel(room);
    } else {
      room.players.forEach((player) => {
        player.team = null;
      });
      prepareGlobalRound(room);
    }

    res.json({ ok: true, room: serializeRoom(room, normalizeNickname(req.body.nickname)) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/mode', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    requireOwner(room, req.body.nickname);
    ensureNotPlaying(room);

    const mode = String(req.body.mode || '').trim();
    if (!isValidMode(mode)) {
      const error = new Error('模式必须是 global 或 team');
      error.status = 400;
      throw error;
    }

    room.mode = mode;
    addHistory(room, `房主切换到 ${mode} 模式`);
    res.json({ ok: true, room: serializeRoom(room, normalizeNickname(req.body.nickname)) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/action/bid', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    const player = requirePlayer(room, req.body.nickname);

    if (room.status !== 'playing') {
      const error = new Error('当前没有进行中的游戏');
      error.status = 409;
      throw error;
    }
    if (room.game.waitingAdvance) {
      const error = new Error('当前处于揭示阶段，请先进入下一轮');
      error.status = 409;
      throw error;
    }
    const bid = validateBidBody(req.body, getMaxBidQuantity(room));
    if (player.eliminated) {
      const error = new Error('你已出局，不能操作');
      error.status = 403;
      throw error;
    }
    if (room.game.turnPlayerId !== player.id) {
      const error = new Error('还没轮到你操作');
      error.status = 403;
      throw error;
    }

    const eligibleIds = getEligiblePlayerIds(room);
    if (!eligibleIds.includes(player.id)) {
      const error = new Error('当前不是你的对战回合');
      error.status = 403;
      throw error;
    }
    if (!compareBid(bid, room.game.currentBid)) {
      const error = new Error('新出价必须严格高于当前出价');
      error.status = 400;
      throw error;
    }

    room.game.currentBid = {
      quantity: bid.quantity,
      face: bid.face,
      playerId: player.id
    };

    addHistory(room, `${player.nickname} 出价 ${bid.quantity} 个 ${bid.face}`);

    if (room.mode === 'global') {
      room.game.turnPlayerId = getNextActivePlayerId(room, player.id);
    } else {
      room.game.turnPlayerId = eligibleIds.find((playerId) => playerId !== player.id) || null;
    }

    res.json({ ok: true, room: serializeRoom(room, normalizeNickname(req.body.nickname)) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/action/call', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    const player = requirePlayer(room, req.body.nickname);

    if (room.status !== 'playing') {
      const error = new Error('当前没有进行中的游戏');
      error.status = 409;
      throw error;
    }
    if (!room.game.currentBid) {
      const error = new Error('当前没有可开叫的出价');
      error.status = 409;
      throw error;
    }
    if (room.game.waitingAdvance) {
      const error = new Error('当前处于揭示阶段，请先进入下一轮');
      error.status = 409;
      throw error;
    }
    if (room.game.turnPlayerId !== player.id) {
      const error = new Error('还没轮到你操作');
      error.status = 403;
      throw error;
    }

    resolveCall(room, player);
    res.json({ ok: true, room: serializeRoom(room, normalizeNickname(req.body.nickname)) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/next-duel', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    requireOwner(room, req.body.nickname);

    if (!room.game.waitingAdvance) {
      const error = new Error('当前无需进入下一轮');
      error.status = 409;
      throw error;
    }

    prepareNextPhase(room);
    res.json({ ok: true, room: serializeRoom(room, normalizeNickname(req.body.nickname)) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/reset', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    requireOwner(room, req.body.nickname);
    clearWaitingState(room);
    addHistory(room, '房主重置了房间');
    res.json({ ok: true, room: serializeRoom(room, normalizeNickname(req.body.nickname)) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/leave', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    const player = requirePlayer(room, req.body.nickname);
    const wasOwner = player.isOwner;
    addHistory(room, `${player.nickname} 离开了房间`);
    removePlayerFromRoom(room, player);

    res.json({ ok: true, deleted: !rooms.has(room.id), transferredOwner: wasOwner && rooms.has(room.id) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/disconnect', (req, res, next) => {
  try {
    const room = requireRoom(req.body.roomId);
    const player = requirePlayer(room, req.body.nickname);
    player.disconnectedAt = Date.now();
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((error, req, res, next) => {
  const status = error.status || 500;
  res.status(status).json({
    ok: false,
    error: error.message || '服务器内部错误'
  });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});