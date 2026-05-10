const state = {
  nickname: '',
  roomId: '',
  room: null,
  pollTimer: null,
  pendingMode: null,
  unloadLeaveSent: false
};

const DICE_PER_PLAYER = 5;
const STORAGE_KEY = 'liars-dice-session';

const els = {
  entryView: document.getElementById('entryView'),
  roomView: document.getElementById('roomView'),
  nicknameInput: document.getElementById('nicknameInput'),
  roomIdInput: document.getElementById('roomIdInput'),
  createRoomBtn: document.getElementById('createRoomBtn'),
  joinRoomBtn: document.getElementById('joinRoomBtn'),
  message: document.getElementById('message'),
  roomCode: document.getElementById('roomCode'),
  sessionTitle: document.getElementById('sessionTitle'),
  sessionSubtitle: document.getElementById('sessionSubtitle'),
  modeText: document.getElementById('modeText'),
  statusText: document.getElementById('statusText'),
  statusBadge: document.getElementById('statusBadge'),
  turnText: document.getElementById('turnText'),
  bidText: document.getElementById('bidText'),
  winnerText: document.getElementById('winnerText'),
  playerCountText: document.getElementById('playerCountText'),
  playerList: document.getElementById('playerList'),
  historyList: document.getElementById('historyList'),
  myDice: document.getElementById('myDice'),
  diceStateBadge: document.getElementById('diceStateBadge'),
  ownerBadge: document.getElementById('ownerBadge'),
  modeSelect: document.getElementById('modeSelect'),
  modeDescription: document.getElementById('modeDescription'),
  roundSummary: document.getElementById('roundSummary'),
  startBtn: document.getElementById('startBtn'),
  resetBtn: document.getElementById('resetBtn'),
  nextDuelBtn: document.getElementById('nextDuelBtn'),
  bidQuantity: document.getElementById('bidQuantity'),
  bidFace: document.getElementById('bidFace'),
  bidBtn: document.getElementById('bidBtn'),
  callBtn: document.getElementById('callBtn'),
  leaveBtn: document.getElementById('leaveBtn')
};

function setMessage(text, type = '') {
  els.message.textContent = text || '';
  els.message.className = `message ${type}`.trim();
}

function normalizeNickname() {
  return els.nicknameInput.value.trim().slice(0, 20);
}

function normalizeRoomId() {
  return els.roomIdInput.value.trim().slice(0, 4);
}

function persistIdentity() {
  if (!state.nickname) {
    return;
  }

  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
    nickname: state.nickname,
    roomId: state.roomId || ''
  }));
}

function clearIdentity() {
  sessionStorage.removeItem(STORAGE_KEY);
}

function restoreIdentity() {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return;
  }

  try {
    const saved = JSON.parse(raw);
    state.nickname = String(saved.nickname || '').trim().slice(0, 20);
    state.roomId = String(saved.roomId || '').trim().slice(0, 4);
  } catch {
    clearIdentity();
  }
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json'
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json().catch(() => ({ ok: false, error: '响应解析失败' }));
  if (!response.ok || !data.ok) {
    const error = new Error(data.error || '请求失败');
    error.status = response.status;
    throw error;
  }
  return data;
}

function clearRoomIdentity() {
  state.roomId = '';
  els.roomIdInput.value = '';
  persistIdentity();
}

function sendDisconnectBeacon() {
  if (state.unloadLeaveSent || !state.nickname || !state.roomId) {
    return;
  }

  state.unloadLeaveSent = true;
  const payload = JSON.stringify({
    roomId: state.roomId,
    nickname: state.nickname
  });

  if (navigator.sendBeacon) {
    const body = new Blob([payload], { type: 'application/json' });
    navigator.sendBeacon('/api/disconnect', body);
    return;
  }

  fetch('/api/disconnect', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: payload,
    keepalive: true
  }).catch(() => {});
}

function getMe() {
  if (!state.room) {
    return null;
  }
  return state.room.players.find((player) => player.nickname === state.nickname) || null;
}

function getDisplayMode(room, isOwner = false) {
  if (room.status === 'waiting' && isOwner && isValidModeSelection(state.pendingMode)) {
    return state.pendingMode;
  }
  return room.mode;
}

function isValidModeSelection(mode) {
  return mode === 'global' || mode === 'team';
}

function formatModeLabel(mode) {
  return mode === 'team' ? '分组对战' : '全局对战';
}

function formatStatusLabel(status) {
  if (status === 'playing') {
    return '进行中';
  }
  if (status === 'finished') {
    return '已结束';
  }
  return '大厅';
}

function getModeDescription(mode) {
  if (mode === 'team') {
    return '分组对战进行中时，胜利组可以继续进入下一轮擂台赛；未上场玩家只显示剩余骰子数量。';
  }
  return '全局对战使用当前的全员吹牛骰规则，所有存活玩家都会参与同一轮计数。';
}

function getDicePanelState(room) {
  if (room.status === 'finished') {
    return '本轮结束';
  }
  if (room.game.waitingAdvance) {
    return '等待推进';
  }
  if (room.status !== 'playing') {
    return '等待中';
  }
  if (room.game.turnNickname === state.nickname) {
    return '轮到你';
  }
  return '等待中';
}

function getSessionTitle(room) {
  if (room.status === 'finished') {
    return '本局已结束';
  }
  if (room.status === 'playing') {
    return '房间进行中';
  }
  return '房间等待中';
}

function getSessionSubtitle(room) {
  if (room.status === 'finished') {
    if (room.game.winner?.length) {
      return `${room.game.winner.join('、')} 赢下了本局。`;
    }
    return '本局已经结束，可以重置房间开始下一局。';
  }

  if (room.status === 'playing') {
    if (room.game.waitingAdvance && room.game.reveal) {
      if (room.game.winningTeam && room.game.winner?.length) {
        return `${room.game.winningTeam} 组本轮胜出，${room.game.winner.join('、')} 晋级，等待房主进入下一轮。`;
      }
      return '本轮已揭示，等待房主进入下一轮。';
    }
    if (room.game.currentBid) {
      return `${room.game.currentBid.bidder} 当前出价 ${room.game.currentBid.quantity} 个 ${room.game.currentBid.face}。`;
    }
    if (room.game.turnNickname) {
      return `当前轮到 ${room.game.turnNickname} 操作。`;
    }
  }

  return room.playerCount > 1
    ? `${room.playerCount} 名玩家已在房间中，等待房主开始。`
    : '房间已创建，等待更多玩家加入。';
}

function getRoundSummary(room) {
  const modeLabel = formatModeLabel(room.mode);
  const statusLabel = formatStatusLabel(room.status);

  if (room.status === 'waiting') {
    return `${modeLabel}，当前处于${statusLabel}阶段。房主可以切换模式、等待玩家加入，然后开始本轮。`;
  }

  if (room.game.waitingAdvance && room.game.reveal) {
    if (room.game.winningTeam && room.game.winner?.length) {
      return `${room.game.winningTeam} 组本轮获胜，${room.game.winner.join('、')} 将进入下一轮重分组。`;
    }
    return '本轮已结算，等待房主推进到下一轮。';
  }

  if (room.status === 'finished') {
    return room.game.winner?.length
      ? `${room.game.winner.join('、')} 获得最终胜利，本局已结束。`
      : '本局已结束。';
  }

  if (room.mode === 'team' && room.game.duel) {
    return `第 ${room.game.duel.duelNumber} 场对战正在进行：${room.game.duel.teamAPlayer} 对阵 ${room.game.duel.teamBPlayer}。`;
  }

  return room.game.turnNickname
    ? `${room.game.turnNickname} 正在行动，当前模式为 ${modeLabel}。`
    : `${modeLabel} 进行中。`;
}

function getPlayerSecondaryLine(player, room) {
  if (player.eliminated) {
    return '已出局';
  }
  if (room.status === 'waiting') {
    return player.isOwner ? '等待房主开始' : '等待开局';
  }
  if (room.status === 'finished') {
    if (room.game.winner?.includes(player.nickname)) {
      return '最终胜者';
    }
    return '本轮结束';
  }
  if (room.game.turnNickname === player.nickname) {
    return '等待出价...';
  }
  if (room.game.waitingAdvance) {
    if (room.game.winner?.includes(player.nickname)) {
      return '本轮晋级';
    }
    return '本轮结束';
  }
  if (room.mode === 'team' && room.game.duel) {
    const isDuelPlayer = [room.game.duel.teamAPlayer, room.game.duel.teamBPlayer].includes(player.nickname);
    return isDuelPlayer ? '正在对战' : '等待上场';
  }
  return '等待轮到他';
}

function getPlayerDiceText(player) {
  if (player.dice?.length) {
    return `骰子：${player.dice.join('')}`;
  }
  return `骰子数量：${player.diceCount}`;
}

function getCallResultTag(player, room) {
  const reveal = room.game.reveal;
  if (!reveal || player.nickname !== reveal.caller) {
    return '';
  }
  return reveal.result === 'false' ? '开叫成功' : '开叫失败';
}

function getPlayerBidLine(player, room) {
  const bid = room.game.currentBid || room.game.reveal?.bid;
  if (!bid || bid.bidder !== player.nickname) {
    return '';
  }
  return `本轮出价：${bid.quantity} 个 ${bid.face}`;
}

function renderPlayerCard(player, room) {
  const tags = [];
  if (player.team) {
    tags.push(`${player.team}组`);
  }
  if (player.isOwner) {
    tags.push('房主');
  }
  if (room.game.turnNickname === player.nickname && room.status === 'playing' && !room.game.waitingAdvance) {
    tags.push('当前操作');
  }
  const callResultTag = getCallResultTag(player, room);
  if (callResultTag) {
    tags.push(callResultTag);
  }
  const bidLine = getPlayerBidLine(player, room);

  return `
    <article class="player-card${player.eliminated ? ' is-eliminated' : ''}${room.game.turnNickname === player.nickname ? ' is-active' : ''}">
      <strong>${player.nickname}</strong>
      <div class="player-meta">${tags.map((tag) => `<span>${tag}</span>`).join('')}</div>
      <div class="player-note">${getPlayerSecondaryLine(player, room)}</div>
      ${bidLine ? `<div class="player-bid-line">${bidLine}</div>` : ''}
      <div class="player-dice-line">${getPlayerDiceText(player)}</div>
    </article>
  `;
}

function renderBidControls(room) {
  const quantityValue = els.bidQuantity.value;
  const participantCount = room.mode === 'team'
    ? Math.max(0, room.game.duel?.eligiblePlayers?.length || 0)
    : room.players.filter((player) => !player.eliminated).length;
  const maxQuantity = Math.max(1, participantCount * DICE_PER_PLAYER);
  els.bidQuantity.innerHTML = Array.from({ length: maxQuantity }, (_, index) => {
    const value = String(index + 1);
    return `<option value="${value}">${value}</option>`;
  }).join('');
  els.bidQuantity.value = Number(quantityValue) >= 1 && Number(quantityValue) <= maxQuantity ? quantityValue : '1';

  const faceValue = els.bidFace.value;
  els.bidFace.innerHTML = Array.from({ length: 6 }, (_, index) => {
    const value = String(index + 1);
    return `<option value="${value}">${value}</option>`;
  }).join('');
  els.bidFace.value = Number(faceValue) >= 1 && Number(faceValue) <= 6 ? faceValue : '1';
}

function renderPlayers(room) {
  els.playerCountText.textContent = room.playerCount;

  if (room.mode === 'team') {
    const teamA = room.players.filter((player) => player.team === 'A');
    const teamB = room.players.filter((player) => player.team === 'B');
    els.playerList.innerHTML = `
      <div class="team-board">
        <div class="team-column">
          <div class="team-title">A组</div>
          <div class="team-stack">${teamA.map((player) => renderPlayerCard(player, room)).join('')}</div>
        </div>
        <div class="versus-mark">VS</div>
        <div class="team-column">
          <div class="team-title">B组</div>
          <div class="team-stack">${teamB.map((player) => renderPlayerCard(player, room)).join('')}</div>
        </div>
      </div>
    `;
    return;
  }

  els.playerList.innerHTML = `<div class="player-grid">${room.players.map((player) => renderPlayerCard(player, room)).join('')}</div>`;
}

function renderHistory(room) {
  els.historyList.innerHTML = '';
  if (!room.history.length) {
    els.historyList.innerHTML = '<div class="history-item">暂无动态</div>';
    return;
  }
  room.history.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'history-item';
    if (entry === room.history[0]) {
      item.classList.add('history-item-latest');
    }
    item.innerHTML = `<div>${entry.text}</div><div class="hint">${new Date(entry.createdAt).toLocaleTimeString()}</div>`;
    els.historyList.appendChild(item);
  });
}

function renderDice(room) {
  const me = getMe();
  els.myDice.innerHTML = '';
  const dice = me?.dice || [];
  if (!dice.length) {
    els.myDice.innerHTML = '<div class="dice-empty">房主开始后，你的骰子会显示在这里。</div>';
    return;
  }
  dice.forEach((value) => {
    const die = document.createElement('div');
    die.className = 'die';
    die.textContent = value;
    els.myDice.appendChild(die);
  });
}

function renderReveal(room) {
  if (!els.revealPanel) {
    return;
  }
}

function renderRoom(room) {
  state.room = room;
  const me = getMe();
  const isOwner = Boolean(me && me.isOwner);
  if (!isValidModeSelection(state.pendingMode) || room.status !== 'waiting' || !isOwner) {
    state.pendingMode = room.mode;
  }
  const displayMode = getDisplayMode(room, isOwner);

  els.entryView.classList.add('hidden');
  els.roomView.classList.remove('hidden');
  els.roomCode.textContent = room.roomId;
  els.sessionTitle.textContent = getSessionTitle(room);
  els.sessionSubtitle.textContent = getSessionSubtitle(room);
  els.modeText.textContent = formatModeLabel(displayMode);
  els.statusText.textContent = formatStatusLabel(room.status);
  els.statusBadge.textContent = formatStatusLabel(room.status);
  els.turnText.textContent = room.game.turnNickname || '-';
  els.playerCountText.textContent = room.playerCount;
  els.diceStateBadge.textContent = getDicePanelState(room);
  els.modeDescription.textContent = getModeDescription(displayMode);
  els.roundSummary.textContent = getRoundSummary({ ...room, mode: displayMode });
  els.bidText.textContent = room.game.currentBid
    ? `${room.game.currentBid.quantity} 个 ${room.game.currentBid.face} (${room.game.currentBid.bidder})`
    : '-';
  if (room.game.winningTeam) {
    els.winnerText.textContent = `${room.game.winningTeam} 组`;
  } else if (room.game.winner?.length) {
    els.winnerText.textContent = room.game.winner.join('、');
  } else {
    els.winnerText.textContent = '-';
  }
  els.modeSelect.value = displayMode;

  renderPlayers(room);
  renderHistory(room);
  renderDice(room);
  renderBidControls(room);
  renderReveal(room);

  els.ownerBadge.classList.toggle('hidden', !isOwner);
  els.startBtn.disabled = !isOwner || room.status === 'playing';
  els.modeSelect.disabled = !isOwner || room.status === 'playing';
  els.resetBtn.disabled = !isOwner;
  els.nextDuelBtn.disabled = !isOwner || !room.game.waitingAdvance;

  const canAct = room.status === 'playing' && room.game.turnNickname === state.nickname && !room.game.waitingAdvance;
  els.bidBtn.disabled = !canAct;
  els.callBtn.disabled = !canAct || !room.game.currentBid;
}

async function refreshState(silent = false) {
  if (!state.nickname || !state.roomId) {
    return;
  }
  try {
    const data = await request(`/api/state?roomId=${encodeURIComponent(state.roomId)}&nickname=${encodeURIComponent(state.nickname)}`);
    renderRoom(data.room);
    if (!silent) {
      setMessage('房间状态已同步', 'success');
    }
  } catch (error) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
    state.room = null;
    if (error.status === 404) {
      clearRoomIdentity();
      clearIdentity();
    }
    els.roomView.classList.add('hidden');
    els.entryView.classList.remove('hidden');
    setMessage(error.message, 'error');
  }
}

function startPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    refreshState(true);
  }, 2000);
}

async function enterRoom(room) {
  state.room = room;
  state.roomId = room.roomId;
  state.unloadLeaveSent = false;
  persistIdentity();
  renderRoom(room);
  startPolling();
  await refreshState(true);
}

async function restoreRoomSession() {
  restoreIdentity();
  els.nicknameInput.value = state.nickname;
  els.roomIdInput.value = state.roomId;

  if (!state.nickname || !state.roomId) {
    return;
  }

  await refreshState(true);
  if (state.room) {
    startPolling();
    setMessage('已恢复到刷新前的房间', 'success');
  }
}

async function createRoom() {
  const nickname = normalizeNickname();
  if (!nickname) {
    setMessage('请先输入昵称', 'error');
    return;
  }
  try {
    const data = await request('/api/rooms', {
      method: 'POST',
      body: { nickname }
    });
    state.nickname = nickname;
    persistIdentity();
    setMessage('房间创建成功', 'success');
    await enterRoom(data.room);
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function joinRoom() {
  const nickname = normalizeNickname();
  const roomId = normalizeRoomId();
  if (!nickname || !roomId) {
    setMessage('请输入昵称和 4 位房号', 'error');
    return;
  }
  try {
    const data = await request('/api/join', {
      method: 'POST',
      body: { nickname, roomId }
    });
    state.nickname = nickname;
    state.roomId = roomId;
    persistIdentity();
    setMessage('已加入房间', 'success');
    await enterRoom(data.room);
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

async function postWithIdentity(path, extraBody = {}) {
  if (!state.nickname || !state.roomId) {
    setMessage('当前未加入房间', 'error');
    return;
  }
  try {
    const data = await request(path, {
      method: 'POST',
      body: {
        roomId: state.roomId,
        nickname: state.nickname,
        ...extraBody
      }
    });
    if (data.room) {
      renderRoom(data.room);
    }
    if (path === '/api/leave') {
      state.unloadLeaveSent = true;
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      state.room = null;
      clearRoomIdentity();
      clearIdentity();
      els.roomView.classList.add('hidden');
      els.entryView.classList.remove('hidden');
    }
    setMessage('操作成功', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
}

restoreIdentity();
els.nicknameInput.value = state.nickname;
els.roomIdInput.value = state.roomId;

els.createRoomBtn.addEventListener('click', createRoom);
els.joinRoomBtn.addEventListener('click', joinRoom);
els.modeSelect.addEventListener('change', () => {
  if (!state.room) {
    return;
  }
  const me = getMe();
  if (!me?.isOwner || state.room.status !== 'waiting') {
    return;
  }
  state.pendingMode = els.modeSelect.value;
  renderRoom(state.room);
});
els.startBtn.addEventListener('click', () => postWithIdentity('/api/start', { mode: els.modeSelect.value }));
els.resetBtn.addEventListener('click', () => postWithIdentity('/api/reset'));
els.nextDuelBtn.addEventListener('click', () => postWithIdentity('/api/next-duel'));
els.bidBtn.addEventListener('click', () =>
  postWithIdentity('/api/action/bid', {
    quantity: els.bidQuantity.value,
    face: els.bidFace.value
  })
);
els.callBtn.addEventListener('click', () => postWithIdentity('/api/action/call'));
els.leaveBtn.addEventListener('click', () => postWithIdentity('/api/leave'));
window.addEventListener('pagehide', sendDisconnectBeacon);

restoreRoomSession();