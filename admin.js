const serversPanel = document.querySelector('#servers');
const connection = document.querySelector('#connection');
const selection = document.querySelector('#selection');
const commandForm = document.querySelector('#command-form');
const commandInput = document.querySelector('#command');
const send = document.querySelector('#send');
const scriptForm = document.querySelector('#script-form');
const scriptSource = document.querySelector('#script-source');
const runScript = document.querySelector('#run-script');
const history = document.querySelector('#history');
const roster = document.querySelector('#players');
const rosterStatus = document.querySelector('#players-status');
const output = document.querySelector('#output');
const outputStatus = document.querySelector('#output-status');
const feedback = document.querySelector('#feedback');
const refreshButton = document.querySelector('#refresh');
const logoutButton = document.querySelector('#logout');
const playerCommands = new Map([
  ['kick', 'kickPlayer'],
  ['respawn', 'respawnPlayer'],
  ['heal', 'healPlayer'],
  ['freeze', 'freezePlayer'],
  ['thaw', 'thawPlayer'],
  ['unfreeze', 'thawPlayer']
]);
const actionLabels = {
  serverStatus: 'status', kickPlayer: '-kick', respawnPlayer: '-respawn',
  healPlayer: '-heal', freezePlayer: '-freeze', thawPlayer: '-thaw',
  adonisCommand: 'Adonis', runScript: '서버 스크립트'
};
const statusLabels = { QUEUED: '대기 중', STARTED: '실행 중', COMPLETED: '완료', DISPATCHED: '전송됨', REJECTED: '거부됨', ERROR: '오류', EXPIRED: '만료됨', UNKNOWN: '상태 확인 불가' };
const outputLabels = { Output: '출력', Info: '정보', Warning: '경고', Error: '오류' };
const requestErrors = {
  INVALID_REQUEST_ID: '명령어 요청 정보가 올바르지 않습니다. 콘솔을 새로고침한 뒤 다시 시도해 주세요.',
  INVALID_SERVER: '서버 정보가 올바르지 않습니다. 접속 중인 서버를 다시 선택해 주세요.',
  INVALID_ADMIN_MAPPING: '설정된 관리자 Roblox 사용자 ID가 올바르지 않습니다.',
  UNEXPECTED_TARGET: 'Adonis 명령어에 대상을 직접 입력해 주세요. 콘솔을 새로고침한 뒤 다시 시도해 주세요.',
  MISSING_COMMAND_TEXT: '명령어 내용이 전달되지 않았습니다. 콘솔을 새로고침해 주세요.',
  COMMAND_TOO_LARGE: '명령어의 길이 제한을 초과했습니다.',
  INVALID_COMMAND_CHARACTERS: '명령어에 사용할 수 없는 제어 문자가 있습니다. Adonis 명령어는 한 줄로 입력해 주세요.',
  INVALID_SHORTCUT: '단축 명령어의 대상은 숫자 사용자 ID로 입력해 주세요. 전체 Adonis 명령어를 사용하려면 콘솔을 새로고침해 주세요.'
};
const errorMessages = {
  'Invalid server.': '올바르지 않은 서버입니다.',
  'The selected server is offline.': '선택한 서버의 연결이 끊겼습니다.',
  'This request ID is already in use.': '이미 사용 중인 요청입니다. 콘솔을 새로고침해 주세요.',
  'Too many commands. Try again in a minute.': '명령어 요청이 너무 많습니다. 1분 후 다시 시도해 주세요.',
  'An approved administrator account is required.': '승인된 관리자 계정으로 로그인해 주세요.',
  'Failed to fetch': '서버에 연결할 수 없습니다. 연결 상태를 확인해 주세요.',
  'The operation was aborted due to timeout': '응답 시간이 초과되었습니다. 다시 시도해 주세요.'
};
let selectedServer = '';
let online = [];
let refreshing = false;
let submitting = false;
let pending;

async function api(route, data) {
  const response = await fetch(`/api/admin/${route}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  });
  const result = await response.json();
  if (response.status === 401) {
    notify('로그인 세션이 만료되었습니다. 로그아웃한 뒤 다시 로그인해 주세요.', true);
    throw new Error('로그인 세션이 만료되었습니다. 로그아웃한 뒤 다시 로그인해 주세요.');
  }
  if (response.status === 400 && result.error === 'Invalid command or player User ID.') {
    throw new Error('서버가 이전 버전의 명령어 검증 오류를 반환했습니다. roblox-admin.js execution-4.1을 배포하고 웹사이트를 다시 시작해 주세요.');
  }
  if (!response.ok) throw new Error(requestErrors[result.code] || errorMessages[result.error] || result.error || '요청을 처리하지 못했습니다.');
  return result;
}

function notify(message, error = false) {
  feedback.textContent = errorMessages[message] || message;
  feedback.dataset.error = String(error);
}

function updateSelection() {
  for (const button of serversPanel.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.serverId === selectedServer));
  }
  const server = online.find(({ serverId }) => serverId === selectedServer);
  selection.textContent = server ? `서버 ${server.serverId}`
    : selectedServer ? `서버 ${selectedServer}의 연결이 끊겼습니다.` : '접속 중인 서버를 선택해 주세요.';
  send.disabled = !server || submitting;
  runScript.disabled = !server || submitting;
}

async function updateHistory(serverId) {
  if (!serverId) {
    history.replaceChildren();
    return;
  }
  const { commands } = await api(`history?serverId=${encodeURIComponent(serverId)}`);
  if (serverId !== selectedServer) return;
  history.replaceChildren(...commands.map((command) => {
    const item = document.createElement('li');
    const time = new Date(Number(command.createdAt) * 1000).toLocaleTimeString('ko-KR');
    const player = command.targetUserId ? ` · 플레이어 ${command.targetUserId}` : '';
    item.textContent = `${time} · ${statusLabels[command.status] || command.status} · ${actionLabels[command.action]}${player} · ${command.issuedBy}`
      + (command.commandText ? `\n${command.commandText}` : '')
      + (command.message ? `\n${command.message}` : '');
    return item;
  }));
}

async function updateRoster(serverId) {
  const { players } = await api(`players?serverId=${encodeURIComponent(serverId)}`);
  if (serverId !== selectedServer) return;
  rosterStatus.textContent = !players ? '이 서버의 플레이어 목록을 불러올 수 없습니다.'
    : players.length ? `플레이어 ${players.length}명 접속 중` : '접속 중인 플레이어가 없습니다.';
  const focusedPlayer = document.activeElement?.dataset.userId;
  const rows = (players || []).map((player) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.userId = player.userId;
    button.textContent = `${player.username} · ${player.userId}`;
    button.title = '이 플레이어를 명령어 대상으로 지정';
    row.append(button);
    return row;
  });
  roster.replaceChildren(...rows);
  if (focusedPlayer) rows.map((row) => row.firstElementChild)
    .find((button) => button.dataset.userId === focusedPlayer)?.focus();
}

async function updateOutput(serverId) {
  const { entries } = await api(`output?serverId=${encodeURIComponent(serverId)}`);
  if (serverId !== selectedServer) return;
  outputStatus.textContent = entries.length ? '' : '아직 수신된 서버 출력이 없습니다.';
  const follow = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
  const rows = entries.map((entry) => {
    const line = document.createElement('li');
    line.dataset.level = entry.level;
    const time = new Date(Number(entry.receivedAt) * 1000).toLocaleTimeString('ko-KR');
    line.textContent = `${time} [${outputLabels[entry.level] || entry.level}] ${entry.message}`;
    return line;
  });
  output.replaceChildren(...rows);
  if (follow) output.scrollTop = output.scrollHeight;
}

async function updateServerDetails(serverId) {
  if (serverId) await Promise.all([updateHistory(serverId), updateRoster(serverId), updateOutput(serverId)]);
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const { servers } = await api('servers');
    online = servers;
    connection.textContent = `접속 중인 서버 ${servers.length}개`;
    const buttons = servers.map((server) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'server';
      button.dataset.serverId = server.serverId;
      const age = Math.max(0, Math.floor(Date.now() / 1000) - Number(server.lastSeen));
      button.textContent = `장소 ${server.placeId} · 플레이어 ${server.playerCount}/${server.maxPlayers}명 · ${age}초 전 응답\n${server.serverId}`;
      return button;
    });
    const focusedServer = document.activeElement?.dataset.serverId;
    serversPanel.replaceChildren(...buttons);
    if (focusedServer) buttons.find((button) => button.dataset.serverId === focusedServer)?.focus();
    if (buttons.length === 0) serversPanel.textContent = '게시된 Roblox 서버의 연결을 기다리는 중입니다.';
    updateSelection();
    await updateServerDetails(selectedServer);
  } catch (error) {
    connection.textContent = '서버 목록을 새로고침하지 못했습니다.';
    notify(error.message, true);
  } finally {
    refreshing = false;
  }
}

serversPanel.addEventListener('click', (event) => {
  const serverId = event.target.closest('button')?.dataset.serverId;
  if (!serverId) return;
  selectedServer = serverId;
  updateSelection();
  history.replaceChildren();
  roster.replaceChildren();
  output.replaceChildren();
  rosterStatus.textContent = '플레이어를 불러오는 중입니다…';
  outputStatus.textContent = '서버 출력을 불러오는 중입니다…';
  updateServerDetails(serverId).catch((error) => notify(error.message, true));
});

roster.addEventListener('click', (event) => {
  const userId = event.target.closest('button')?.dataset.userId;
  if (!userId) return;
  commandInput.setRangeText(`id-${userId}`, commandInput.selectionStart, commandInput.selectionEnd, 'end');
  commandInput.focus();
});

async function submitJob(action, targetUserId = null, commandText = null) {
  if (!selectedServer || submitting) return;
  const retry = pending?.serverId === selectedServer && pending.action === action
    && pending.targetUserId === targetUserId && pending.commandText === commandText;
  if (!retry) {
    if (action === 'kickPlayer' && !window.confirm(`선택한 서버에서 플레이어 ${targetUserId}님을 추방할까요?`)) return;
    pending = { id: crypto.randomUUID(), serverId: selectedServer, action, targetUserId, commandText };
  }
  submitting = true;
  updateSelection();
  try {
    const result = await api('command', pending);
    pending = null;
    notify(`명령어가 등록되었습니다. 상태: ${statusLabels[result.status] || result.status}`);
    await updateHistory(selectedServer);
  } catch (error) {
    notify(error.message, true);
  } finally {
    submitting = false;
    updateSelection();
  }
}

commandForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = commandInput.value.trim();
  if (!text) return;
  const match = /^-([a-z]+)\s+(?:id-)?([1-9]\d{0,15})$/i.exec(text);
  if (text.toLowerCase() === 'status') return submitJob('serverStatus');
  if (match && playerCommands.has(match[1].toLowerCase())) {
    return submitJob(playerCommands.get(match[1].toLowerCase()), match[2]);
  }
  return submitJob('adonisCommand', null, text);
});

scriptForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (scriptSource.value.trim()) submitJob('runScript', null, scriptSource.value);
});

refreshButton.addEventListener('click', refresh);
logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch('/api/logout', { method: 'POST' });
    if (!response.ok && response.status !== 401) throw new Error('로그아웃하지 못했습니다.');
    window.location.replace('/admin/login');
  } catch (error) {
    notify(error.message, true);
    logoutButton.disabled = false;
  }
});
refresh();
window.setInterval(refresh, 5000);
