// api/sync.js — Vercel Serverless Function
// 與原 sync.php 相同的房間同步 API，改用 Upstash Redis (Vercel KV) 儲存狀態。
// 房間 key 設 20 分鐘 TTL，每次更新自動續期 → 閒置逾時自動關閉。
//
// 需要的環境變數（在 Vercel 連結 KV/Upstash 後會自動注入其一）：
//   KV_REST_API_URL / KV_REST_API_TOKEN            (Vercel KV)
//   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN (Upstash)

const { Redis } = require('@upstash/redis');

const GRID_ROWS = 10;
const GRID_COLS = 4;
const IDLE_TTL = 1200; // 秒（20 分鐘）
const COLORS = ['orange', 'blue', 'pink', 'green'];

const redis = new Redis({
    url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

const key = (code) => `rjpq:room:${code}`;
const cleanCode = (c) => (/^\d{6}$/.test(String(c || '')) ? String(c) : null);

function blankState() {
    return {
        players: {},
        colors: { orange: null, blue: null, pink: null, green: null },
        grid: Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null)),
    };
}

async function loadRoom(code) {
    const raw = await redis.get(key(code));
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw; // Upstash 可能已自動反序列化
}

async function saveRoom(code, room) {
    await redis.set(key(code), JSON.stringify(room), { ex: IDLE_TTL });
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    const action = req.query.action || '';
    // Vercel 會自動解析 application/x-www-form-urlencoded 與 JSON 到 req.body
    const body = (req.method === 'POST' && req.body) ? req.body : {};
    const p = (k) => (body[k] !== undefined ? body[k] : req.query[k]);

    const json = (obj) => res.status(200).json(obj);
    const fail = (msg) => res.status(200).json({ error: msg });

    try {
        switch (action) {
            case 'create': {
                const code = cleanCode(p('code'));
                const pwd = String(p('password') || '').trim();
                if (!code) return fail('房號格式錯誤');
                if (!/^\d{2,4}$/.test(pwd)) return fail('密碼必須是 2-4 位數字');
                if (await redis.exists(key(code))) return fail('房號已存在，請重試');
                let state;
                try { state = JSON.parse(p('state')); } catch (e) { state = blankState(); }
                if (!state || typeof state !== 'object') state = blankState();
                await saveRoom(code, { password: pwd, state });
                return json({ success: true, code });
            }

            case 'join': {
                const code = cleanCode(p('code'));
                const pwd = String(p('password') || '').trim();
                if (!code) return fail('房號格式錯誤');
                const room = await loadRoom(code);
                if (!room) return fail('房間不存在或已關閉');
                if (room.password !== pwd) return fail('密碼錯誤');
                return json({ state: room.state });
            }

            case 'get_state': {
                const code = cleanCode(p('code'));
                if (!code) return fail('房號格式錯誤');
                const room = await loadRoom(code);
                if (!room) return fail('房間不存在或已關閉');
                return json({ state: room.state });
            }

            case 'mutate': {
                const code = cleanCode(p('code'));
                const pwd = String(p('password') || '').trim();
                if (!code) return fail('房號格式錯誤');
                const room = await loadRoom(code);
                if (!room) return fail('房間不存在或已關閉');
                if (room.password !== pwd) return fail('密碼錯誤');

                const s = room.state;
                const mutation = p('mutation') || '';

                if (mutation === 'add_player') {
                    const pid = p('playerId');
                    if (pid) s.players[pid] = true;
                } else if (mutation === 'update_color') {
                    const color = p('color');
                    const newState = p('newState');
                    if (COLORS.includes(color)) {
                        if (newState === 'null') {
                            s.colors[color] = null;
                        } else {
                            COLORS.forEach((c) => { if (s.colors[c] === newState) s.colors[c] = null; });
                            s.colors[color] = newState;
                        }
                    }
                } else if (mutation === 'update_door') {
                    const r = parseInt(p('r'), 10);
                    const c = parseInt(p('c'), 10);
                    const color = p('color');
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
                    return fail('未知的操作');
                }

                await saveRoom(code, room);
                return json({ success: true });
            }

            case 'leave': {
                const code = cleanCode(p('code'));
                const pwd = String(p('password') || '').trim();
                const myId = p('myId') || '';
                const room = code ? await loadRoom(code) : null;
                if (room && room.password === pwd) {
                    delete room.state.players[myId];
                    COLORS.forEach((c) => { if (room.state.colors[c] === myId) room.state.colors[c] = null; });
                    await saveRoom(code, room);
                }
                return json({ success: true });
            }

            default:
                return fail('未知的動作');
        }
    } catch (err) {
        return res.status(200).json({ error: '伺服器錯誤' });
    }
}
