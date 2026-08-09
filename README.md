# 羅朱小工具（Artale 羅密歐與茱麗葉 組隊任務小工具）

參考 https://iloveartale.com 重製的多人即時同步樓層標記工具。
建立/加入房間後，每位隊友選一個顏色（101–104），點擊格子標記正確平台，
路線會每 1.5 秒輪詢同步給全隊。房間 20 分鐘無更新自動關閉。

## 檔案

| 檔案 | 說明 |
|------|------|
| `index.html` / `style.css` / `script.js` | 前端（與原站一致） |
| `server.js` | 本機開發用 Node 後端（無外部套件），實作 `sync.php` API |
| `sync.php` | 給標準 PHP 主機部署用的後端（與 Node 版邏輯相同） |

前端呼叫的後端端點固定為 `sync.php`；Node 版在該路徑上提供相同的 API，所以前端不需改動。

## 本機執行（Node）

```bash
node server.js
```

開啟 http://localhost:8000 。想測試多人同步，用兩個分頁分別建立/加入同一房號即可。

## 部署到 PHP 主機

把 `index.html`、`style.css`、`script.js`、`sync.php` 一起上傳即可，房間狀態存於 `rooms/` 目錄（需可寫入）。

## 備註

- `cover.jpg`（「幸運貓貓」彩蛋圖）未包含，請自行放一張同名圖片即可顯示。
