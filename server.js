// server.js — 本機開發用伺服器（無外部套件）
// 提供靜態檔案，並實作與 sync.php 相同的房間同步 API。
// 執行： node server.js   然後開啟 http://localhost:8000
//
// 房間狀態存於記憶體，超過 20 分鐘無更新即自動刪除，行為與 PHP 後端一致。

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8000;
const GRID_ROWS = 10;
const GRID_COLS = 4;
const IDLE_TIMEOUT = 1200 * 1000; // 20 分鐘（毫秒）
const COLORS = ['orange', 'blue', 'pink', 'green'];

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
};

// rooms: code -> { password, state, updated }
const rooms = new Map();

function blankState() {
    return {
        players: {},
        colors: { orange: null, blue: null, pink: null, green: null },
        grid: Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null)),
    };
}

function cleanupIdle() {
    const now = Date.now();
    for (const [code, room] of rooms) {
        if (now - room.updated > IDLE_TIMEOUT) rooms.delete(code);
    }
}

function sendJson(res, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
    });
    res.end(body);
}

function parseBody(req) {
    return new Promise((resolve) => {
        let data = '';
        req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
        req.on('end', () => {
            const params = {};
            new URLSearchParams(data).forEach((v, k) => { params[k] = v; });
            resolve(params);
        });
    });
}

function cleanCode(code) {
    return /^\d{6}$/.test(String(code || '')) ? String(code) : null;
}

async function handleSync(req, res, query) {
    cleanupIdle();
    const action = query.get('action') || '';
    const isPost = req.method === 'POST';
    const body = isPost ? await parseBody(req) : {};

    if (action === 'create') {
        const code = cleanCode(body.code);
        const pwd = (body.password || '').trim();
        if (!code) return sendJson(res, { error: '房號格式錯誤' });
        if (!/^\d{2,4}$/.test(pwd)) return sendJson(res, { error: '密碼必須是 2-4 位數字' });
        if (rooms.has(code)) return sendJson(res, { error: '房號已存在，請重試' });
        let state;
        try { state = JSON.parse(body.state); } catch (e) { state = blankState(); }
        if (!state || typeof state !== 'object') state = blankState();
        rooms.set(code, { password: pwd, state, updated: Date.now() });
        return sendJson(res, { success: true, code });
    }

    if (action === 'join') {
        const code = cleanCode(body.code);
        const pwd = (body.password || '').trim();
        if (!code) return sendJson(res, { error: '房號格式錯誤' });
        const room = rooms.get(code);
        if (!room) return sendJson(res, { error: '房間不存在或已關閉' });
        if (room.password !== pwd) return sendJson(res, { error: '密碼錯誤' });
        return sendJson(res, { state: room.state });
    }

    if (action === 'get_state') {
        const code = cleanCode(query.get('code'));
        if (!code) return sendJson(res, { error: '房號格式錯誤' });
        const room = rooms.get(code);
        if (!room) return sendJson(res, { error: '房間不存在或已關閉' });
        return sendJson(res, { state: room.state });
    }

    if (action === 'mutate') {
        const code = cleanCode(body.code);
        const pwd = (body.password || '').trim();
        if (!code) return sendJson(res, { error: '房號格式錯誤' });
        const room = rooms.get(code);
        if (!room) return sendJson(res, { error: '房間不存在或已關閉' });
        if (room.password !== pwd) return sendJson(res, { error: '密碼錯誤' });

        const s = room.state;
        const mutation = body.mutation || '';

        if (mutation === 'add_player') {
            if (body.playerId) s.players[body.playerId] = true;
        } else if (mutation === 'update_color') {
            const color = body.color;
            const newState = body.newState;
            if (COLORS.includes(color)) {
                if (newState === 'null') {
                    s.colors[color] = null;
                } else {
                    COLORS.forEach((c) => { if (s.colors[c] === newState) s.colors[c] = null; });
                    s.colors[color] = newState;
                }
            }
        } else if (mutation === 'update_door') {
            const r = parseInt(body.r, 10);
            const c = parseInt(body.c, 10);
            const color = body.color;
            if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
                if (color === 'null') {
                    s.grid[r][c] = null;
                } else if (COLORS.includes(color)) {
                    for (let i = 0; i < GRID_COLS; i++) if (s.grid[r][i] === color) s.grid[r][i] = null;
                    s.grid[r][c] = color;
                }
            }
        } else if (mutation === 'clear_all_grid') {
            for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < GRID_COLS; c++) s.grid[r][c] = null;
            COLORS.forEach((c) => { s.colors[c] = null; });
        } else {
            return sendJson(res, { error: '未知的操作' });
        }

        room.updated = Date.now();
        return sendJson(res, { success: true });
    }

    if (action === 'leave') {
        const code = cleanCode(body.code);
        const pwd = (body.password || '').trim();
        const myId = body.myId || '';
        const room = code && rooms.get(code);
        if (room && room.password === pwd) {
            delete room.state.players[myId];
            COLORS.forEach((c) => { if (room.state.colors[c] === myId) room.state.colors[c] = null; });
            room.updated = Date.now();
        }
        return sendJson(res, { success: true });
    }

    return sendJson(res, { error: '未知的動作' });
}

function serveStatic(req, res, pathname) {
    let filePath = pathname === '/' ? '/index.html' : pathname;
    filePath = path.join(__dirname, path.normalize(filePath).replace(/^(\.\.[\/\\])+/, ''));
    fs.readFile(filePath, (err, data) => {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('404 Not Found');
            return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
    });
}

const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/api/sync' || url.pathname === '/sync.php') {
        handleSync(req, res, url.searchParams).catch(() => sendJson(res, { error: '伺服器錯誤' }));
        return;
    }
    serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
    console.log(`羅朱小工具 running at http://localhost:${PORT}`);
});
