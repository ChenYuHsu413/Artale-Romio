# 羅朱小工具（Artale 羅密歐與茱麗葉 組隊任務小工具）

🔗 **Demo：** https://artale-romio.vercel.app

參考 https://iloveartale.com 重製的多人即時同步樓層標記工具。
建立/加入房間後，每位隊友選一個顏色（101–104），點擊格子標記正確平台，
路線會每 1.5 秒輪詢同步給全隊。房間 20 分鐘無更新自動關閉。

## 檔案

| 檔案 | 說明 |
|------|------|
| `index.html` / `style.css` / `script.js` | 前端 |
| `api/sync.js` | Vercel Serverless Function 後端（用 Upstash Redis / Vercel KV 儲存房間） |
| `server.js` | 本機開發用 Node 後端（記憶體儲存，免設定資料庫） |
| `sync.php` | （選用）給傳統 PHP 主機部署的後端 |

前端呼叫的後端路徑為 `/api/sync`；本機 `server.js` 與 Vercel `api/sync.js` 都提供同一組 API。

## 本機執行

```bash
node server.js
```

開啟 http://localhost:8000 。想測多人同步就開兩個分頁加入同一房號。
（本機版把房間存在記憶體，不需要任何資料庫。）

## 部署到 Vercel

GitHub Pages 只能放靜態檔案、不能跑後端，所以改用 Vercel。

1. 到 https://vercel.com 用 GitHub 登入，**Add New → Project**，匯入這個 repo。
2. framework 選 **Other**（不需設定 build 指令），先不要按 Deploy。
3. 建立資料庫：專案的 **Storage** 分頁 → 建立一個 **KV / Upstash Redis**（免費方案），
   連結到本專案。它會自動注入環境變數
   （`KV_REST_API_URL`、`KV_REST_API_TOKEN`，或 `UPSTASH_REDIS_REST_URL`、`UPSTASH_REDIS_REST_TOKEN`）。
4. 按 **Deploy**。完成後就能用 `https://你的專案.vercel.app` 多人連線。

> 房間狀態存在 Redis，key 設 20 分鐘 TTL，每次更新自動續期 → 閒置逾時自動關閉。

### 不透過 GitHub（用 Vercel CLI 直接部署）

```bash
npm i -g vercel
vercel            # 首次會引導登入與建立專案
vercel env add KV_REST_API_URL      # 貼上 Upstash 的 REST URL
vercel env add KV_REST_API_TOKEN    # 貼上 Upstash 的 REST Token
vercel --prod
```

## 備註

- `cover.jpg`（「幸運貓貓」彩蛋圖）未包含，放一張同名圖即可顯示。
