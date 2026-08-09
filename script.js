// Config & Constants
const GRID_ROWS = 10;
const GRID_COLS = 4;
const prefix = 'rjpqtool-wow-'; // Ensure unique namespace

const ROOMS = {
    orange: '101',
    blue: '102',
    pink: '103',
    green: '104'
};
const COLORS = Object.keys(ROOMS);

// State
let isHost = false;
let syncInterval = null;
let myCode = null;
let myPassword = null;
let myColor = null;
let myId = Math.random().toString(36).substr(2, 9);
const SYNC_URL = '/api/sync';

let intentionallyLeft = false; // Flag to prevent auto-reconnect when explicitly leaving

let sharedState = {
    players: {},
    colors: { orange: null, blue: null, pink: null, green: null },
    grid: Array(GRID_ROWS).fill(null).map(() => Array(GRID_COLS).fill(null))
};

// DOM Elements
const els = {
    homeScreen: document.getElementById('home-screen'),
    roomScreen: document.getElementById('room-screen'),
    tabs: document.querySelectorAll('.tab-btn'),
    forms: document.querySelectorAll('.form-group'),
    createForm: document.getElementById('create-form'),
    joinForm: document.getElementById('join-form'),
    joinCode: document.getElementById('join-code'),
    joinPassword: document.getElementById('join-password'),
    createPassword: document.getElementById('create-password'),
    loading: document.getElementById('loading'),
    displayCode: document.getElementById('display-room-code'),
    myAvatarDisplay: document.getElementById('my-avatar'),
    myNameDisplay: document.getElementById('my-name'),
    myRoleDisplay: document.getElementById('my-role'),
    copyBtn: document.getElementById('copy-btn'),
    homeBtn: document.getElementById('home-btn'),
    gridContainer: document.getElementById('grid-container'),
    colorPicker: document.getElementById('color-picker'),
    clearAllBtn: document.getElementById('clear-all-btn'),
    toggleOrderBtn: document.getElementById('toggle-order-btn'),
    toggleOrderLabel: document.getElementById('toggle-order-label'),
    myPathInput: document.getElementById('my-path-input'),
    copyPathBtn: document.getElementById('copy-path-btn'),
    footerText: document.getElementById('footer-copy-text'),
    toastContainer: document.getElementById('toast-container'),
    playerCount: document.getElementById('player-count'),
    helpBtn: document.getElementById('help-btn'),
    helpModal: document.getElementById('help-modal'),
    closeHelpBtn: document.getElementById('close-help-btn'),
    catModal: document.getElementById('cat-modal'),
    closeCatBtn: document.getElementById('close-cat-btn'),
    catTriggers: document.querySelectorAll('.cat-trigger')
};

// UI Interactions
function saveSession() {
    if (myCode) {
        sessionStorage.setItem('rjpq_session', JSON.stringify({
            role: isHost ? 'host' : 'guest',
            code: myCode,
            password: myPassword,
            color: myColor,
            state: isHost ? sharedState : null,
            myId: myId
        }));
    }
}

function clearSession() {
    sessionStorage.removeItem('rjpq_session');
}

els.tabs.forEach(btn => {
    btn.addEventListener('click', (e) => {
        els.tabs.forEach(t => t.classList.remove('active'));
        els.forms.forEach(f => f.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.target).classList.add('active');
    });
});

els.createForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const pwd = els.createPassword.value.trim();
    if (!/^\d{2,4}$/.test(pwd)) {
        showToast('密碼必須是 2-4 位數字！', 'error');
        return;
    }
    startHost(pwd);
});

els.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = els.joinCode.value.trim();
    const pwd = els.joinPassword.value.trim();
    if (!/^\d{6}$/.test(code)) {
        showToast('房號必須是 6 位數字！', 'error');
        return;
    }
    if (!/^\d{2,4}$/.test(pwd)) {
        showToast('密碼必須是 2-4 位數字！', 'error');
        return;
    }
    startGuest(code, pwd);
});

els.homeBtn.addEventListener('click', leaveRoom);
els.copyBtn.addEventListener('click', copyRoomInfo);

els.colorPicker.addEventListener('click', (e) => {
    const opt = e.target.closest('.color-option');
    if (!opt) return;
    const color = opt.dataset.color;

    // Check if unavailable
    if (sharedState.colors[color] && sharedState.colors[color] !== myId) {
        showToast('這個顏色已經被其他人選走了，請選擇其他顏色！', 'error');
        return;
    }

    // Select or unselect
    const newState = sharedState.colors[color] === myId ? null : myId;
    updateColor(color, newState);
});

els.clearAllBtn.addEventListener('click', () => {
    clearAllGrid();
});

// 門號顯示順序偏好（純本地，不同步）：預設 1→4，可切換 4→1。
// 只改「顯示的數字」，格子物理位置與同步資料（data-c）都不變。
let doorReversed = localStorage.getItem('rjpq_reversed') === '1';
function displayNum(c) {
    return doorReversed ? (GRID_COLS - c) : (c + 1);
}
function updateOrderLabel() {
    if (els.toggleOrderLabel) els.toggleOrderLabel.textContent = doorReversed ? '順序 4→1' : '順序 1→4';
}
if (els.toggleOrderBtn) els.toggleOrderBtn.addEventListener('click', () => {
    doorReversed = !doorReversed;
    localStorage.setItem('rjpq_reversed', doorReversed ? '1' : '0');
    updateOrderLabel();
    renderState();
});

if (els.helpBtn) els.helpBtn.addEventListener('click', () => els.helpModal.classList.remove('hidden'));
if (els.closeHelpBtn) els.closeHelpBtn.addEventListener('click', () => els.helpModal.classList.add('hidden'));

// Cat Modal Interactions
els.catTriggers.forEach(btn => {
    btn.addEventListener('click', () => els.catModal.classList.remove('hidden'));
});
if (els.closeCatBtn) els.closeCatBtn.addEventListener('click', () => els.catModal.classList.add('hidden'));

function setConnectionStatus(status) {
    const dot = document.querySelector('.pulse-dot');
    if (!dot) return;

    if (status === 'connecting') {
        dot.style.background = 'var(--color-orange)';
        els.myNameDisplay.textContent = "連線中 Connecting...";
    } else if (status === 'connected') {
        dot.style.background = 'var(--success)';
        els.myNameDisplay.textContent = isHost ? "房主 Room Host" : "成員 Member";
    } else if (status === 'disconnected') {
        dot.style.background = 'var(--danger)';
        els.myNameDisplay.textContent = "嘗試重新連線 Reconnecting...";
    }
}

els.copyPathBtn.addEventListener('click', () => {
    if (!els.myPathInput.value) {
        showToast('尚無路線可複製！', 'error');
        return;
    }
    navigator.clipboard.writeText(els.myPathInput.value).then(() => {
        showToast('路線已複製到剪貼簿！', 'success');
    }).catch(err => {
        showToast('複製失敗！請手動複製', 'error');
    });
});


// Grid Generation
function initGrid() {
    els.gridContainer.innerHTML = '';
    for (let r = 0; r < GRID_ROWS; r++) {
        const row = document.createElement('div');
        row.className = 'grid-row';

        const label = document.createElement('div');
        label.className = 'row-label';
        label.textContent = (GRID_ROWS - r).toString(); // Bottom-up or top-down? Original usually 1-10 top down

        const doorsContainer = document.createElement('div');
        doorsContainer.className = 'grid-doors';

        for (let c = 0; c < GRID_COLS; c++) {
            const door = document.createElement('div');
            door.className = 'door-btn';
            door.dataset.r = r;
            door.dataset.c = c;

            door.innerHTML = `<span class="door-number">${displayNum(c)}</span>`;

            // Left click (Mark correct)
            door.addEventListener('click', () => handleDoorClick(r, c));

            doorsContainer.appendChild(door);
        }

        row.appendChild(label);
        row.appendChild(doorsContainer);
        els.gridContainer.appendChild(row);
    }
    updateOrderLabel();
}

function handleDoorClick(r, c) {
    if (!myColor) {
        showToast('請先選擇代表顏色/房號！ (Select a color first)', 'error');
        return;
    }

    let currentColor = sharedState.grid[r][c];
    if (currentColor !== null && currentColor !== myColor) {
        return; // Belong to someone else, do nothing
    }

    let isTogglingOff = (currentColor === myColor);
    let newColor = isTogglingOff ? null : myColor;
    updateDoor(r, c, newColor);
}

function getGridCell(r, c) {
    return els.gridContainer.querySelector(`.door-btn[data-r="${r}"][data-c="${c}"]`);
}

// Rendering
function renderState() {
    // Render Colors
    myColor = null;
    COLORS.forEach(c => {
        const el = els.colorPicker.querySelector(`[data-color="${c}"]`);
        el.className = 'color-option';
        const owner = sharedState.colors[c];
        if (owner === myId) {
            el.classList.add('selected-me');
            myColor = c;
        } else if (owner) {
            el.classList.add('selected-other');
        }
    });

    // Render Players
    if (els.playerCount) {
        els.playerCount.textContent = Object.keys(sharedState.players).length;
    }

    // Render Grid
    renderGrid();
    updatePathDisplay();
    saveSession();
}

function updatePathDisplay() {
    if (!els.myPathInput) return;
    if (!myColor) {
        els.myPathInput.value = '';
        return;
    }
    let maxFloorR = -1;
    for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
            if (sharedState.grid[r][c] === myColor) {
                maxFloorR = r;
                break;
            }
        }
        if (maxFloorR !== -1) break;
    }

    if (maxFloorR === -1) {
        els.myPathInput.value = '';
        return;
    }

    let path = '';
    // Row 9 is bottom (Floor 1), maxFloorR is the top-most filled floor
    for (let r = GRID_ROWS - 1; r >= maxFloorR; r--) {
        let found = false;
        for (let c = 0; c < GRID_COLS; c++) {
            if (sharedState.grid[r][c] === myColor) {
                path += displayNum(c).toString();
                found = true;
                break;
            }
        }
        if (!found) path += '-'; // 遺漏的樓層用 '-' 表示
    }

    // Format into chunks of 4 characters (e.g., 2233 2341 12)
    let formattedPath = '';
    for (let i = 0; i < path.length; i++) {
        if (i > 0 && i % 4 === 0) formattedPath += ' ';
        formattedPath += path[i];
    }
    els.myPathInput.value = formattedPath;
}

function renderGrid() {
    for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
            const cell = getGridCell(r, c);
            if (!cell) continue;

            const markColor = sharedState.grid[r][c];
            let targetClass = 'door-btn';
            let targetHtml = `<span class="door-number">${displayNum(c)}</span>`;

            if (markColor) {
                targetClass += ` marked color-${markColor}`;
                if (markColor !== myColor) {
                    targetClass += ' other-player-cell';
                }
                targetHtml = `<span class="grid-mark-text">${displayNum(c)}</span>`;
            }

            if (cell.className !== targetClass) {
                cell.className = targetClass;
            }
            if (cell.innerHTML !== targetHtml) {
                cell.innerHTML = targetHtml;
            }
        }
    }
}

let isPushing = false;
let lastPushFinished = 0;

function pushMutationToServer(mutation, payload = {}) {
    if (!myCode || !myPassword) return;
    isPushing = true;
    const body = new URLSearchParams();
    body.append('code', myCode);
    body.append('password', myPassword);
    body.append('mutation', mutation);
    for (let key in payload) {
        body.append(key, payload[key]);
    }

    fetch(SYNC_URL + '?action=mutate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
    }).catch(err => console.error('Sync error:', err)).finally(() => {
        isPushing = false;
        lastPushFinished = Date.now();
    });
}

// Logic implementations
function updateColor(color, newState) {
    if (newState) {
        COLORS.forEach(c => { if(sharedState.colors[c] === newState) sharedState.colors[c] = null; });
    }
    sharedState.colors[color] = newState;
    pushMutationToServer('update_color', { color, newState: newState === null ? 'null' : newState });
    renderState();
}

function updateDoor(r, c, color) {
    if (color !== null) {
        for (let i = 0; i < GRID_COLS; i++) {
            if (sharedState.grid[r][i] === color) {
                sharedState.grid[r][i] = null;
            }
        }
    }
    sharedState.grid[r][c] = color;
    pushMutationToServer('update_door', { r, c, color: color === null ? 'null' : color });
    renderState();
}

function clearAllGrid() {
    for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
            sharedState.grid[r][c] = null;
        }
    }
    COLORS.forEach(c => { sharedState.colors[c] = null; });
    pushMutationToServer('clear_all_grid');
    renderState();
    showToast('已重新開始', 'success');
}

// Networking
function showLoading(msg) {
    els.loading.querySelector('p').textContent = msg;
    els.loading.classList.remove('hidden');
}
function hideLoading() {
    els.loading.classList.add('hidden');
}
function showToast(msg, type = 'success') {
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = Object.assign(document.createElement('i'), { className: type === 'success' ? 'ph-bold ph-check' : 'ph-bold ph-warning-circle' }).outerHTML + msg;
    els.toastContainer.appendChild(t);
    setTimeout(() => {
        t.style.opacity = '0';
        setTimeout(() => t.remove(), 300);
    }, 3000);
}

function updateRoomUI() {
    els.homeScreen.classList.remove('active');
    els.homeScreen.classList.add('hidden');
    els.roomScreen.classList.remove('hidden');
    els.roomScreen.classList.add('active');

    if (!(myId in sharedState.players)) {
        sharedState.players[myId] = true;
        pushMutationToServer('add_player', { playerId: myId });
    }

    els.displayCode.textContent = myCode;
    els.myAvatarDisplay.textContent = '👤';
    els.myRoleDisplay.textContent = "";

    setConnectionStatus('connected');

    els.footerText.innerHTML = `Code: <b>${myCode}</b> | Password: <b>${myPassword}</b> | Share exactly how it feels.`;

    saveSession();
    initGrid();
    renderState();

    window.location.hash = `/${myCode}/${myPassword}`;
}

function connectSync() {
    if (syncInterval) clearInterval(syncInterval);

    const fetchState = () => {
        if (!myCode) return;
        const fetchStartTime = Date.now();
        fetch(`${SYNC_URL}?action=get_state&code=${myCode}&t=${fetchStartTime}`)
            .then(r => r.json())
            .then(data => {
                if (data.error) {
                    showToast(data.error, 'error');
                    leaveRoom();
                    return;
                }
                if (data.state) {
                    if (isPushing || fetchStartTime < lastPushFinished) return; // 避免舊的輪詢資料覆蓋剛上傳的新狀態

                    // PHP 可能會把空的關聯陣列轉成一般陣列 []，這會導致 JS 賦值字串鍵值後無法被 JSON.stringify 轉換。所以強制把它轉回物件 {}。
                    if (Array.isArray(data.state.players)) data.state.players = {};

                    const newStateStr = JSON.stringify(data.state);
                    const oldStateStr = JSON.stringify(sharedState);
                    if (newStateStr !== oldStateStr) {
                        sharedState = data.state;
                        // 如果自己選的顏色被別人搶了
                        if (myColor && sharedState.colors[myColor] !== myId) {
                            myColor = null;
                            showToast('你的顏色被其他人清除或取代了', 'error');
                        }
                        renderState();
                    }
                    setConnectionStatus('connected');
                }
            })
            .catch(err => {
                setConnectionStatus('disconnected');
            });
    };

    fetchState();
    syncInterval = setInterval(fetchState, 1500); // 1.5 秒更新一次狀態
}

function leaveRoom() {
    if (myCode && myPassword && myId && !intentionallyLeft) {
        const body = new URLSearchParams();
        body.append('code', myCode);
        body.append('password', myPassword);
        body.append('myId', myId);
        navigator.sendBeacon(SYNC_URL + '?action=leave', body);
    }
    intentionallyLeft = true;
    clearSession();
    if (syncInterval) {
        clearInterval(syncInterval);
        syncInterval = null;
    }
    window.location.hash = '';
    window.location.reload();
}

function copyRoomInfo() {
    const link = window.location.href;
    const info = `Code: ${myCode} | Password: ${myPassword} | Link: ${link}`;
    navigator.clipboard.writeText(info).then(() => {
        showToast('已複製房間資訊 (Copied)', 'success');
    });
}

function startHost(pwd, isRestoring = false) {
    if (isRestoring) {
        startGuest(myCode, pwd, true);
        return;
    }

    showLoading('建立房間中...');
    myPassword = pwd;
    myCode = Math.floor(100000 + Math.random() * 900000).toString();
    sharedState = {
        players: {},
        colors: { orange: null, blue: null, pink: null, green: null },
        grid: Array(GRID_ROWS).fill(null).map(() => Array(GRID_COLS).fill(null))
    };

    const body = new URLSearchParams();
    body.append('code', myCode);
    body.append('password', myPassword);
    body.append('state', JSON.stringify(sharedState));

    fetch(SYNC_URL + '?action=create', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    })
    .then(r => r.json())
    .then(data => {
        hideLoading();
        if (data.error) {
            showToast(data.error, 'error');
        } else {
            isHost = true;
            intentionallyLeft = false;
            updateRoomUI();
            connectSync();
            showToast('房間建立成功！', 'success');
        }
    })
    .catch(err => {
        hideLoading();
        showToast('網路錯誤，建立失敗', 'error');
    });
}

function startGuest(code, pwd, isRestoring = false, isBackground = false) {
    if (!isBackground) showLoading(isRestoring ? '重新連線中...' : '連接房間中...');
    else setConnectionStatus('connecting');

    const body = new URLSearchParams();
    body.append('code', code);
    body.append('password', pwd);

    fetch(SYNC_URL + '?action=join', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    })
    .then(r => r.json())
    .then(data => {
        if (!isBackground) hideLoading();
        if (data.error) {
            showToast(data.error, 'error');
            if (isRestoring && !isBackground) leaveRoom();
            if (isBackground) setConnectionStatus('disconnected');
        } else {
            isHost = false;
            intentionallyLeft = false;
            myCode = code;
            myPassword = pwd;
            sharedState = data.state;
            if (Array.isArray(sharedState.players)) sharedState.players = {};

            if (isRestoring && myColor) {
                if (sharedState.colors[myColor] === null || sharedState.colors[myColor] === myId) {
                    updateColor(myColor, myId);
                } else {
                    myColor = null;
                    showToast('您的顏色已被其他人選走', 'error');
                }
            }

            updateRoomUI();
            connectSync();
            showToast(isRestoring ? '重連成功！' : '成功加入房間！', 'success');
        }
    })
    .catch(err => {
        if (!isBackground) hideLoading();
        showToast('無法連接到伺服器', 'error');
        if (isBackground) setConnectionStatus('disconnected');
    });
}

// Storage Recovery & Sub-url Routing
window.addEventListener('load', () => {
    const saved = sessionStorage.getItem('rjpq_session');
    if (saved) {
        try {
            const session = JSON.parse(saved);
            myColor = session.color;
            if (session.myId) myId = session.myId;
            if (session.role === 'host') {
                myCode = session.code; // Enforce exact ID override
                sharedState = session.state;
                startHost(session.password, true);
            } else {
                startGuest(session.code, session.password, true);
            }
            return; // skip hash routing
        } catch (e) {
            clearSession();
        }
    }

    if (window.location.hash.startsWith('#/')) {
        const parts = decodeURIComponent(window.location.hash).replace('#/', '').split('/');
        const code = parts[0];
        const pwd = parts[1] || '';

        if (code && code.length === 6) {
            els.joinCode.value = code;
        }
        if (pwd) {
            els.joinPassword.value = pwd;
            startGuest(code, pwd);
        }
    }
});

// Server-based architecture does not require the host to keep the tab open!
// Room state persists on the server until timeout.

// Request Screen Wake Lock to prevent mobile devices from sleeping
let wakeLock = null;
const requestWakeLock = async () => {
    if ('wakeLock' in navigator) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
        } catch (err) {
            // Wake lock request failed or unsupported
        }
    }
};

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        requestWakeLock();
        if (myCode && myPassword && !intentionallyLeft) {
            connectSync(); // 重新開始同步 (若原本中斷則會重啟)
        }
    } else {
        // 在背景時暫停 polling，節省資源並避免不穩定的網路喚醒
        if (syncInterval) {
            clearInterval(syncInterval);
            syncInterval = null;
        }
    }
});

// 當使用者真正「關閉分頁/視窗」或重新整理時，才釋放他們的顏色
window.addEventListener('unload', () => {
    if (myCode && myPassword && myId && !intentionallyLeft) {
        const body = new URLSearchParams();
        body.append('code', myCode);
        body.append('password', myPassword);
        body.append('myId', myId);
        navigator.sendBeacon(SYNC_URL + '?action=leave', body);
    }
});

requestWakeLock(); // Initial request
