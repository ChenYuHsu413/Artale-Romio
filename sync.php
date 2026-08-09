<?php
/**
 * sync.php — 羅朱小工具 房間即時同步後端
 *
 * 以檔案為儲存的簡易多人同步 API，前端每 1.5 秒輪詢一次。
 * 動作 (action)：
 *   create     建立房間        POST: code, password, state
 *   join       加入房間        POST: code, password        -> { state }
 *   get_state  取得目前狀態    GET:  code                  -> { state }
 *   mutate     套用單一變更    POST: code, password, mutation, ...payload
 *   leave      離開房間        POST: code, password, myId
 *
 * 房間若超過 20 分鐘沒有任何資料更新，即視為閒置並自動刪除。
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

const GRID_ROWS   = 10;
const GRID_COLS   = 4;
const IDLE_TIMEOUT = 1200;            // 20 分鐘（秒）
const ROOM_DIR    = __DIR__ . '/rooms';
const COLORS      = ['orange', 'blue', 'pink', 'green'];

// ---------- 工具函式 ----------

function respond($data) {
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function fail($msg) {
    respond(['error' => $msg]);
}

function ensure_dir() {
    if (!is_dir(ROOM_DIR)) {
        @mkdir(ROOM_DIR, 0775, true);
    }
}

function room_path($code) {
    return ROOM_DIR . '/room_' . $code . '.json';
}

/** 過濾房號：僅允許 6 位數字 */
function clean_code($code) {
    return preg_match('/^\d{6}$/', (string)$code) ? (string)$code : null;
}

/** 建立一份空白狀態 */
function blank_state() {
    $grid = [];
    for ($r = 0; $r < GRID_ROWS; $r++) {
        $grid[$r] = array_fill(0, GRID_COLS, null);
    }
    return [
        'players' => new stdClass(),
        'colors'  => ['orange' => null, 'blue' => null, 'pink' => null, 'green' => null],
        'grid'    => $grid,
    ];
}

/** 讀取房間（含密碼與最後更新時間），找不到回傳 null */
function load_room($code) {
    $path = room_path($code);
    if (!is_file($path)) return null;
    $raw = file_get_contents($path);
    $room = json_decode($raw, true);
    return is_array($room) ? $room : null;
}

/** 原子寫入房間檔 */
function save_room($code, $room) {
    $path = room_path($code);
    $tmp  = $path . '.tmp';
    file_put_contents($tmp, json_encode($room, JSON_UNESCAPED_UNICODE), LOCK_EX);
    @rename($tmp, $path);
}

/** 刪除所有閒置逾時的房間 */
function cleanup_idle_rooms() {
    $now = time();
    foreach (glob(ROOM_DIR . '/room_*.json') as $file) {
        $room = json_decode(@file_get_contents($file), true);
        if (!is_array($room) || !isset($room['updated'])) {
            @unlink($file);
            continue;
        }
        if ($now - (int)$room['updated'] > IDLE_TIMEOUT) {
            @unlink($file);
        }
    }
}

/**
 * 在鎖定下對房間套用一個回呼，並寫回。
 * $cb($room) 應回傳修改後的 $room，或字串代表錯誤訊息。
 */
function with_room_lock($code, $cb) {
    $path = room_path($code);
    if (!is_file($path)) fail('房間不存在或已關閉');

    $fp = fopen($path, 'c+');
    if (!$fp) fail('伺服器忙碌中，請稍後再試');
    flock($fp, LOCK_EX);

    $raw  = stream_get_contents($fp);
    $room = json_decode($raw, true);
    if (!is_array($room)) {
        flock($fp, LOCK_UN);
        fclose($fp);
        fail('房間資料損毀');
    }

    $result = $cb($room);
    if (is_string($result)) {           // 回呼回傳字串 = 錯誤
        flock($fp, LOCK_UN);
        fclose($fp);
        fail($result);
    }

    $result['updated'] = time();
    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, json_encode($result, JSON_UNESCAPED_UNICODE));
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);

    return $result;
}

/** PHP 會把空關聯陣列存成 []，取出時轉回物件以維持 JSON 形狀 */
function normalize_state($state) {
    if (isset($state['players']) && is_array($state['players']) && count($state['players']) === 0) {
        $state['players'] = new stdClass();
    }
    return $state;
}

// ---------- 進入點 ----------

ensure_dir();
cleanup_idle_rooms();

$action = $_GET['action'] ?? '';

switch ($action) {

    case 'create': {
        $code = clean_code($_POST['code'] ?? '');
        $pwd  = trim($_POST['password'] ?? '');
        if (!$code)                          fail('房號格式錯誤');
        if (!preg_match('/^\d{2,4}$/', $pwd)) fail('密碼必須是 2-4 位數字');
        if (is_file(room_path($code)))       fail('房號已存在，請重試');

        $stateIn = json_decode($_POST['state'] ?? '', true);
        $state   = is_array($stateIn) ? normalize_state($stateIn) : blank_state();

        save_room($code, [
            'password' => $pwd,
            'state'    => $state,
            'updated'  => time(),
        ]);
        respond(['success' => true, 'code' => $code]);
    }

    case 'join': {
        $code = clean_code($_POST['code'] ?? '');
        $pwd  = trim($_POST['password'] ?? '');
        if (!$code) fail('房號格式錯誤');

        $room = load_room($code);
        if (!$room)                       fail('房間不存在或已關閉');
        if (($room['password'] ?? '') !== $pwd) fail('密碼錯誤');

        respond(['state' => normalize_state($room['state'])]);
    }

    case 'get_state': {
        $code = clean_code($_GET['code'] ?? '');
        if (!$code) fail('房號格式錯誤');

        $room = load_room($code);
        if (!$room) fail('房間不存在或已關閉');

        respond(['state' => normalize_state($room['state'])]);
    }

    case 'mutate': {
        $code     = clean_code($_POST['code'] ?? '');
        $pwd      = trim($_POST['password'] ?? '');
        $mutation = $_POST['mutation'] ?? '';
        if (!$code) fail('房號格式錯誤');

        $updated = with_room_lock($code, function ($room) use ($pwd, $mutation) {
            if (($room['password'] ?? '') !== $pwd) return '密碼錯誤';

            $state = normalize_state($room['state']);
            // 轉成陣列方便修改（players 之後再轉回物件）
            $players = (array) $state['players'];
            $colors  = $state['colors'];
            $grid    = $state['grid'];

            switch ($mutation) {

                case 'add_player': {
                    $pid = $_POST['playerId'] ?? '';
                    if ($pid !== '') $players[$pid] = true;
                    break;
                }

                case 'update_color': {
                    $color    = $_POST['color'] ?? '';
                    $newState = $_POST['newState'] ?? 'null';
                    if (!in_array($color, COLORS, true)) break;
                    if ($newState === 'null') {
                        $colors[$color] = null;
                    } else {
                        // 一名玩家只能擁有一個顏色
                        foreach (COLORS as $c) {
                            if ($colors[$c] === $newState) $colors[$c] = null;
                        }
                        $colors[$color] = $newState;
                    }
                    break;
                }

                case 'update_door': {
                    $r     = (int)($_POST['r'] ?? -1);
                    $c     = (int)($_POST['c'] ?? -1);
                    $color = $_POST['color'] ?? 'null';
                    if ($r < 0 || $r >= GRID_ROWS || $c < 0 || $c >= GRID_COLS) break;
                    if ($color === 'null') {
                        $grid[$r][$c] = null;
                    } elseif (in_array($color, COLORS, true)) {
                        // 每層每個顏色只保留一格
                        for ($i = 0; $i < GRID_COLS; $i++) {
                            if ($grid[$r][$i] === $color) $grid[$r][$i] = null;
                        }
                        $grid[$r][$c] = $color;
                    }
                    break;
                }

                case 'clear_all_grid': {
                    for ($r = 0; $r < GRID_ROWS; $r++) {
                        for ($c = 0; $c < GRID_COLS; $c++) $grid[$r][$c] = null;
                    }
                    foreach (COLORS as $c) $colors[$c] = null;
                    break;
                }

                default:
                    return '未知的操作';
            }

            $state['players'] = empty($players) ? new stdClass() : $players;
            $state['colors']  = $colors;
            $state['grid']    = $grid;
            $room['state']    = $state;
            return $room;
        });

        respond(['success' => true]);
    }

    case 'leave': {
        $code = clean_code($_POST['code'] ?? '');
        $pwd  = trim($_POST['password'] ?? '');
        $myId = $_POST['myId'] ?? '';
        if (!$code || !is_file(room_path($code))) respond(['success' => true]);

        with_room_lock($code, function ($room) use ($pwd, $myId) {
            if (($room['password'] ?? '') !== $pwd) return $room; // 靜默略過

            $state   = normalize_state($room['state']);
            $players = (array) $state['players'];
            $colors  = $state['colors'];

            unset($players[$myId]);
            foreach (COLORS as $c) {
                if ($colors[$c] === $myId) $colors[$c] = null;
            }

            $state['players'] = empty($players) ? new stdClass() : $players;
            $state['colors']  = $colors;
            $room['state']    = $state;
            return $room;
        });

        respond(['success' => true]);
    }

    default:
        fail('未知的動作');
}
