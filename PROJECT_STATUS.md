# 物流管理系統（LMS）現況說明

> 掃描日期：2026-11-06  
> 程式版本：`main` @ `663a8db`（Merge PR #3 `create_driver`）  
> 文件性質：**現況快照**，不是最終產品規格、不是交付證明，也不代表專案已完成  
> 介面語言：繁體中文（`zh-Hant`）；本次執行環境：`zh-HK` / `Asia/Hong_Kong`

---

## 0. 先講結論

這個 App 現在是一個**以帳戶與角色為基礎的物流管理系統雛形**，不是最終完成版。

- **已經可用**：登入、登出、Session、客戶註冊、個人資料修改、修改密碼、管理員查看送貨員名單、管理員新增送貨員、送貨員詳細資料。
- **正在處理／下一個明顯缺口**：訂單流程。資料庫已經有 `orders`、`addresses`、`packages` 三張表，但網站只有「訂單管理尚未開放」的佔位頁，沒有任何訂單 API。
- **尚未開始**：忘記密碼、角色管理、送貨員自助查看／更新配送訂單、地址簿、包裹建立、管理員編輯／停用送貨員、搜尋／分頁、CI／E2E、正式部署設定。

### 進度總覽

| 模組 | 狀態 | 現在的情況 |
| --- | --- | --- |
| 帳戶與登入 | ✅ 可用 | Customer / Driver / Admin 三種角色可登入，使用 `lms2` 資料表 |
| 客戶註冊 | ✅ 可用 | 公開註冊固定建立 Customer |
| 個人資料 | ✅ 可用 | 所有已登入角色可修改自己的名稱、電郵、電話、地址 |
| 修改密碼 | ✅ 可用 | 需驗證目前密碼；成功後撤銷該帳戶所有 Session |
| 管理員送貨員名單 | ✅ 剛完成 | 名單、目前接單數、可用狀態、詳細資料、新增送貨員 |
| 訂單管理 | 🟡 只有佔位頁 | 頁面存在，但沒有建立、查詢、指派、狀態更新 API |
| 地址／包裹管理 | ⛔ 只有資料表 | 沒有前端或 API |
| 送貨員配送工作台 | ⛔ 未開始 | 送貨員登入後只看到訂單佔位頁 |
| 忘記密碼 | ⛔ 未開始 | README 明確列為尚未提供 |
| 角色／權限管理 | ⛔ 未開始 | 角色由帳戶所在資料表決定，沒有管理介面 |
| 正式部署 | ⛔ 未開始 | 只綁定 `127.0.0.1`，本機 HTTP 開發設定 |

> 狀態圖示：✅ 已可用；🟡 部分完成／佔位；⛔ 尚未實作。

---

## 1. 這個 App 是什麼

這是一個自建登入的物流管理系統（Logistics Management System），目標是把**客戶、送貨員、管理員**連到同一個工作台，處理訂單與配送流程。

目前實作重心是「先把帳戶、角色、送貨員管理打好基礎」，訂單流程仍是下一階段。專案沒有使用 Supabase Auth；帳戶與密碼由 Node.js 後端直接管理，資料存在 Supabase PostgreSQL 的 `lms2` schema。

### 技術棧

| 層 | 技術 |
| --- | --- |
| 後端 | Node.js 22+（本次實際使用 v24.13.0）、Express 5 |
| 前端 | 原生 HTML + CSS + ES Modules，沒有前端框架 |
| 資料庫 | Supabase PostgreSQL，schema `lms2`，使用 `pg` Pool + TLS |
| 密碼 | Node.js `crypto.scrypt`，隨機 salt |
| Session | 隨機 32-byte token；資料庫只存 SHA-256 digest；HttpOnly Cookie |
| 格式化 | Prettier 3.6.2 |
| 測試 | Node.js 內建 `node:test` |

### 高層架構

```text
瀏覽器（public/ 的 HTML + CSS + ES Modules）
        │
        │ 同源 fetch，JSON，HttpOnly / SameSite=Strict Cookie
        ▼
Express 應用（src/application.js）
        │
        │ pg Pool，TLS 憑證驗證
        ▼
Supabase PostgreSQL（lms2 schema）
  customers / staff / admins / passwords / sessions
  addresses / packages / orders
```

---

## 2. 現在已經有的功能

### 2.1 登入、登出與 Session

- 使用**登入名稱 + 密碼**登入，不是用電郵或 UID。
- 登入名稱不分大小寫；Customer、Driver、Admin 三種角色之間不可重複。
- 登入成功後：
  - 產生 32-byte 隨機 token。
  - 瀏覽器取得 `lms_session` Cookie：`HttpOnly`、`SameSite=Strict`、`Path=/`；本機 HTTP 時不設 `Secure`，部署時可用 `COOKIE_SECURE=true` 開啟。
  - 資料庫只在 `lms2.sessions.tokenhash` 存 token 的 SHA-256 digest，不存原始 token。
  - Session 有效期 8 小時。
- 再次登入會輪換目前 token，並順便清除過期 Session。
- 登出會刪除目前 Session 並清除 Cookie。
- 每個受保護 API 都會重新查資料庫，確認 Session 未過期、帳戶仍存在；不是只信任前端快取。
- 登入失敗有限流：同一 IP 15 分鐘內最多 15 次失敗，超過回傳 `429` 與 `Retry-After`。
- 查無帳戶時仍會執行一次密碼雜湊，降低用回應時間判斷帳戶是否存在的能力。

### 2.2 客戶註冊

- `/register` 提供客戶註冊表單。
- 公開註冊**只會建立 Customer**，不接受前端指定角色。
- 欄位：登入名稱、姓氏、名字、電郵、電話、通訊地址（選填）、密碼、確認密碼。
- 密碼長度 12–256 字元；兩次密碼需一致。
- 帳戶與密碼在同一個交易建立；UID 由 PostgreSQL sequence 產生，Customer 前綴為 `C`。
- 註冊成功後導回登入頁，並保留登入名稱提示。

### 2.3 個人資料

- `/profile` 讓所有已登入角色修改：
  - 登入名稱（最多 20 字）
  - 姓氏（最多 10 字）
  - 名字（最多 20 字）
  - 電郵（最多 100 字）
  - 電話（最多 18 字）
  - 通訊地址（最多 100 字，選填）
- 不能修改 UID 或角色。
- 後端依登入者角色，固定更新對應的 `customers`、`staff` 或 `admins` 資料表，不接受瀏覽器指定資料表。
- 電郵會轉小寫；登入名稱與電郵有跨角色唯一性檢查。
- 儲存成功後會更新側欄顯示資料與前端快取。

### 2.4 修改密碼

- `/password` 需先輸入目前密碼。
- 新密碼 12–256 字元，且不可與目前密碼相同。
- 成功後：
  - 更新 `lms2.passwords.pwd` 與 `version`。
  - 刪除該帳戶所有 Session，所有裝置都要重新登入。
  - 清除目前 Cookie，導回登入頁。
- 頁面會提示「更新後所有裝置都會登出」。

### 2.5 管理員送貨員名單

- 只有 Admin 角色可以進入 `/drivers`；Customer、Driver、未登入者會被前端隱藏或由 API 拒絕。
- 名單欄位：UID、送貨員姓名／登入名稱、派件方式、目前接單數、可用狀態、詳細資料按鈕。
- 派件方式：
  - `1` 步兵（預設）
  - `2` 電單車
  - `3` 私家車
- 目前接單數的計算方式：
  - 只計算 `orders.status` 為 `2`（assigned）或 `3`（out for delivery）。
  - `1`（create）與 `4`（delivered）不計入。
  - 少於 10 單顯示「可用」；10 單或以上顯示「已滿額」。
- 「詳細資料」以唯讀表單顯示 UID、登入名稱、姓名、電郵、電話、派件方式、生日、目前接單數、可用狀態、帳戶建立日期、通訊地址。
- 「新增送貨員」彈窗可建立 Staff/Driver 帳戶：
  - 帳戶資料、派件方式、選填生日、初始密碼、確認初始密碼。
  - 初始密碼 12–256 字元。
  - 後端固定建立 Driver，不接受前端指定 UID 或角色。
  - Staff 與 Password 同一交易建立；UID 由資料庫產生 `S` 前綴。
  - 成功後保留管理員登入、清空密碼、關閉彈窗並重新載入名單。
- 名單與建立 API 都會逐次驗證 Session 與 Admin 身分。

### 2.6 工作台與共用前端

- 登入後導向 `/orders`。
- 側欄依角色顯示：
  - 所有角色：訂單管理、個人資料、修改密碼。
  - Admin 額外顯示：送貨員名單。
- 顯示目前登入者名稱、角色、頭像首字。
- 前端會用 `sessionStorage` 暫存**顯示用**帳戶資料（最長 5 分鐘），避免切頁時閃動登入檢查畫面；這不是權限證明，後端仍逐次驗證。
- 頁面聚焦或從瀏覽器快取返回時，會重新確認 Session。
- 共用 API 封裝有 15 秒 timeout，錯誤訊息統一轉成中文。

### 2.7 介面與可用性

- 繁體中文介面，`<html lang="zh-Hant">`。
- 登入／註冊頁是左右分欄版面；工作台是側欄 + 主內容。
- 響應式設計：1050px、740px、480px 等斷點。
- 表單有 label、`aria-describedby`、錯誤提示、`aria-busy`、送出中禁用狀態。
- 有 skip link、focus-visible 樣式、`prefers-reduced-motion` 支援。
- 送貨員帳戶建立日期以 `zh-HK`、`Asia/Hong_Kong` 時區格式顯示。

---

## 3. 目前正在處理、但還不是最終版的部分

### 3.1 訂單管理（最大缺口）

`/orders` 頁面已經存在，但內容是：

- 標籤「準備中」
- 標題「訂單管理尚未開放」
- 依角色顯示不同說明文字（客戶／送貨員／管理員）

實際上**沒有**：

- 建立訂單 API
- 查詢訂單 API
- 指派送貨員 API
- 更新配送狀態 API
- 訂單列表、詳情、篩選、分頁
- 客戶查看自己的訂單
- 送貨員查看獲指派訂單
- 管理員查看訂單歷程

資料庫的 `orders` 表已建好，狀態欄位也已定義，但應用層尚未接上。

### 3.2 地址與包裹

資料庫有 `lms2.addresses` 與 `lms2.packages`，但：

- 沒有客戶地址簿頁面。
- 沒有新增／編輯／刪除地址 API。
- 沒有包裹建立頁面或 API。
- 沒有把地址與包裹連到訂單的前端流程。

`addresses.type` 與 `packages.type` 只定義為 `1` 或 `2`，程式碼與 schema 沒有註明兩者的語義，後續需要補文件。

### 3.3 送貨員工作台

送貨員目前可以登入、改個人資料、改密碼，但**不能**：

- 查看被指派的訂單
- 更新訂單狀態（已取件、配送中、已送達）
- 查看配送路線或客戶地址
- 標記無法配送

也就是說，Driver 角色目前只有帳戶功能，還沒有配送工作流程。

### 3.4 管理員功能

目前只有「送貨員名單」與「新增送貨員」。還沒有：

- 編輯送貨員資料
- 停用／刪除送貨員
- 重設送貨員密碼
- 搜尋、篩選、分頁
- 建立 Customer 或 Admin 帳戶
- 角色管理
- 訂單指派
- 儀表板統計
- 操作紀錄／審計日志

### 3.5 帳戶相關

尚未提供：

- 忘記密碼／重設密碼
- 電郵驗證
- 修改電郵後重新驗證
- 帳戶停用／刪除
- 登入裝置管理
- 兩步驟驗證
- 管理員重設他人密碼

### 3.6 工程與部署

尚未提供或尚未完善：

- 真正的資料庫 migration 工具；目前 `schema.sql` 只在 `lms2` 不存在時建立。
- 自動化 E2E／瀏覽器測試；現有測試使用假的資料庫物件，不連 Supabase。
- CI pipeline。
- Session 定期清理排程；目前只在登入時順便刪除過期 Session。
- 分散式限流；目前登入限流存在單一 Node process 的記憶體中。
- 正式環境部署設定、HTTPS、反向代理、備份與監控。
- 多語系框架；目前中文訊息是硬編碼，沒有語言切換。
- `.gitattributes`；Windows checkout 的 CRLF 會讓 `npm run format:check` 誤報（詳見第 8 節）。

### 3.7 文件與資料庫狀態的注意事項

README 頂部仍保留一則 2026-11-05 23:48 的舊警告：

> 「請先不要進行任何更改 數據庫尚未更新新版」

但 CHANGELOG 已有 2026-11-06「適配 lms2 資料庫」與「管理員送貨員名單」紀錄，程式碼也已經使用 `lms2`。兩者時間點接近，**發佈或交接前應向專案負責人確認 Supabase 上的實際 schema 是否已是最新 `lms2`**，不要只依賴 README 頂部警告或 CHANGELOG 其中一方。

---

## 4. 資料庫現況（`lms2`）

`database/schema.sql` 會建立 8 張表。舊 `lms` schema 保留，不會被此腳本修改或刪除。

| 資料表 | 用途 | 重點 |
| --- | --- | --- |
| `lms2.passwords` | 密碼 | `uid` 主鍵；`pwd` 存 `scrypt:salt:hash`；`version` 記錄更新時間 |
| `lms2.customers` | 客戶 | UID 前綴 `C`；登入名稱欄位 `uname` |
| `lms2.staff` | 送貨員 | UID 前綴 `S`；登入名稱欄位 `sname`；`deliveryway` 1/2/3；`bod` 生日 |
| `lms2.admins` | 管理員 | UID 前綴 `A`；登入名稱欄位 `aname` |
| `lms2.sessions` | 登入 Session | `tokenhash` 主鍵；`uid`；`expiretime` |
| `lms2.addresses` | 客戶地址 | `uid` 指向 Customer；地址、收件人、電話、郵遞區號、type 1/2 |
| `lms2.packages` | 包裹 | 名稱、type 1/2、重量、長、寬、高 |
| `lms2.orders` | 訂單 | 客戶、送貨員、地址、包裹、狀態、建立／更新時間 |

### 4.1 UID 與唯一性

- UID 型別 `varchar(19)`，由 PostgreSQL sequence 產生：
  - Customer：`C` + 數字
  - Staff/Driver：`S` + 數字
  - Admin：`A` + 數字
- 程式新增帳戶時不自行計算 UID。
- 交易回滾可能造成流水號跳號，這是正常現象。
- 三張帳戶表都有「登入名稱不分大小寫唯一」與「電郵不分大小寫唯一」索引。
- 另外有一個 trigger `lms2.check_account_identity()`：
  - 去除登入名稱與電郵前後空白。
  - 電郵轉小寫。
  - 用 advisory lock 序列化跨表檢查。
  - 禁止修改 UID。
  - 跨 Customer / Staff / Admin 檢查登入名稱與電郵是否重複。

### 4.2 訂單狀態

`lms2.orders.status` 只允許 `1`–`4`：

| 值 | 推測語義（依 README／程式註解） | 送貨員欄位 |
| --- | --- | --- |
| `1` | create（已建立，未指派） | `duid` 必須是 `NULL` |
| `2` | assigned（已指派） | `duid` 必須有值 |
| `3` | out for delivery（配送中） | `duid` 必須有值 |
| `4` | delivered（已送達） | `duid` 必須有值 |

- `orders.puuid` 有 UNIQUE 約束，Phase 1 是一張訂單對應一個包裹。
- `orders.auuid` 指向 `addresses`，`cuid` 指向 `customers`，`duid` 指向 `staff`。
- `orders.up_date` 由 trigger `lms2.set_order_updated_time()` 在每次 UPDATE 時用 `clock_timestamp()` 更新。
- 目前沒有應用程式 API 會寫入或更新訂單。

### 4.3 權限

- schema 建立時會 `REVOKE ALL` 於 schema、所有表、sequence、function，對象包含 `PUBLIC`、`anon`、`authenticated`。
- 瀏覽器不會直接透過 Supabase Data API 讀表；所有資料都經 Node.js 後端。
- 後端使用 `.env` 的 `DATABASE_URL` 連線；TLS 憑證驗證保持開啟。
- `db.js` 會移除 URI 中的 `sslmode`、`sslcert`、`sslkey`、`sslrootcert`，避免用連線字串繞過憑證驗證。

---

## 5. API 現況

| 方法 | 路徑 | 權限 | 說明 |
| --- | --- | --- | --- |
| `POST` | `/api/login` | 公開（有限流） | 登入名稱 + 密碼；成功設 Cookie |
| `POST` | `/api/register` | 公開（有限流） | 建立 Customer |
| `GET` | `/api/me` | 已登入 | 取得目前帳戶 |
| `POST` | `/api/me/profile` | 已登入 | 修改自己的個人資料 |
| `POST` | `/api/me/password` | 已登入（有限流） | 修改密碼；撤銷所有 Session |
| `POST` | `/api/logout` | 公開 | 有 Cookie 就撤銷目前 Session |
| `GET` | `/api/admin/drivers` | Admin | 送貨員名單 + 接單數 + 可用狀態 |
| `POST` | `/api/admin/drivers` | Admin | 建立送貨員帳戶 |
| `GET` | `/api/missing` | — | 未知 API 回傳 JSON 404 |

### 頁面路由

| 路徑 | 頁面 | 備註 |
| --- | --- | --- |
| `/login` | `login.html` | 登入 |
| `/register` | `register.html` | 客戶註冊 |
| `/orders` | `orders.html` | 訂單佔位頁 |
| `/profile` | `profile.html` | 個人資料 |
| `/password` | `password.html` | 修改密碼 |
| `/drivers` | `drivers.html` | 管理員送貨員名單 |
| `/drivers/new` | — | 重新導向 `/drivers` |
| `/`、`/main.html` | — | 重新導向 `/login` |
| `/css/*`、`/js/*` | 靜態檔 | 只公開前端資源 |

> 注意：頁面 HTML 本身沒有在伺服器端做登入檢查；未登入者仍可取得頁面外殼，但前端會呼叫 `/api/me`，失敗就導回 `/login`。真正受保護的是 API 與資料。

### 請求與錯誤處理

- API 只接受同源請求：
  - `Sec-Fetch-Site: cross-site` 會被拒絕。
  - `Origin` 與目前 host 不同會被拒絕。
  - POST 必須是 `application/json`。
- JSON body 上限 8 KB。
- API 回應加 `Cache-Control: no-store`。
- 安全標頭：`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、CSP（`default-src 'self'`、`style-src 'self'`、`script-src 'self'`、`frame-ancestors 'none'`、`form-action 'self'`）。
- 重複登入名稱／電郵回 `409`；驗證錯誤回 `400`；未登入 `401`；非 Admin `403`；限流 `429`；伺服器錯誤 `500` 只回通用訊息，不洩漏連線細節。

---

## 6. 專案結構與檔案清單

### 6.1 目錄結構

```text
Logistics-Management-System-/
├─ certs/                 本機資料庫憑證，不提交
├─ database/
│  └─ schema.sql          lms2 建表、索引、trigger
├─ public/
│  ├─ css/                base / auth / workspace
│  ├─ js/                 各頁 JS + shared
│  └─ pages/              login / register / orders / profile / password / drivers
├─ scripts/
│  ├─ initialize.js       建 schema + 首個 Admin
│  └─ setup.js            db:init CLI 包裝
├─ src/
│  ├─ server.js           HTTP 啟動、Pool、關閉
│  ├─ application.js      Express、路由、Session、錯誤處理
│  ├─ users.js            帳戶查詢、建立、個人資料、密碼、送貨員名單
│  ├─ auth.js             scrypt、token digest
│  └─ db.js               pg Pool、TLS
├─ tests/                 帳戶 / API / 初始化 / DB 設定的自動檢查
├─ .env.example
├─ .gitignore
├─ .prettierrc.json
├─ CHANGELOG.md
├─ package.json
├─ package-lock.json
├─ README.md
└─ PROJECT_STATUS.md       本文件
```

### 6.2 完整檔案清單（掃描時 37 個，不含 `.git`、`node_modules`）

| 檔案 | 用途 |
| --- | --- |
| `.env.example` | 環境變數範例：`DATABASE_URL`、`DATABASE_CA_PATH`、`PORT`、`COOKIE_SECURE`、`BOOTSTRAP_EMAIL`、`BOOTSTRAP_PASSWORD` |
| `.gitignore` | 忽略 `node_modules/`、`.env`、`.env.*`、憑證、`certs/*` |
| `.prettierrc.json` | Prettier 設定：單引號、printWidth 100、2 空格、trailingComma all |
| `CHANGELOG.md` | 版本紀錄：帳戶功能、lms2 適配、管理員送貨員名單 |
| `package-lock.json` | npm 依賴鎖定 |
| `package.json` | 專案資訊、啟動／初始化／測試／格式化指令 |
| `README.md` | 專案說明、啟動方式、功能範圍、舊警告 |
| `certs/.gitkeep` | 保留憑證目錄，憑證本身不提交 |
| `database/schema.sql` | `lms2` schema：8 張表、sequence、索引、trigger、權限撤銷 |
| `public/css/auth.css` | 登入／註冊頁版面 |
| `public/css/base.css` | 設計變數、表單、按鈕、通知、響應式、無障礙 |
| `public/css/workspace.css` | 工作台側欄、表格、對話框、響應式 |
| `public/js/drivers.js` | 管理員送貨員名單、詳細資料、新增送貨員 |
| `public/js/login.js` | 登入表單、密碼顯示切換、已登入導向、舊 hash 路由 |
| `public/js/orders.js` | 訂單佔位頁與角色說明 |
| `public/js/password.js` | 修改密碼表單與重新登入 |
| `public/js/profile.js` | 個人資料表單 |
| `public/js/register.js` | 客戶註冊表單與密碼確認 |
| `public/js/shared/api.js` | 同源 fetch 封裝、15 秒 timeout、`ApiError` |
| `public/js/shared/workspace.js` | 側欄、Session 快取、角色導覽、登出、提示、busy 狀態 |
| `public/pages/drivers.html` | 送貨員名單頁、新增與詳細資料 dialog |
| `public/pages/login.html` | 登入頁 |
| `public/pages/orders.html` | 訂單佔位頁 |
| `public/pages/password.html` | 修改密碼頁 |
| `public/pages/profile.html` | 個人資料頁 |
| `public/pages/register.html` | 客戶註冊頁 |
| `scripts/initialize.js` | 在交易內建 schema；沒有 Admin 時建立首個 Admin |
| `scripts/setup.js` | `npm run db:init` CLI；中文錯誤提示 |
| `src/application.js` | Express app、API、Session 驗證、限流、靜態檔、錯誤處理 |
| `src/auth.js` | scrypt 密碼雜湊／驗證、SHA-256 token digest |
| `src/db.js` | PostgreSQL Pool、TLS CA、連線字串驗證 |
| `src/server.js` | 讀環境變數、啟動 HTTP、優雅關閉 |
| `src/users.js` | 帳戶 UNION 查詢、欄位驗證、建立 Customer/Driver、個人資料、密碼、送貨員名單 |
| `tests/application.test.js` | 登入／Session／限流／權限／靜態檔／安全標頭測試（假 DB） |
| `tests/auth.test.js` | scrypt 雜湊與 token digest 測試 |
| `tests/db.test.js` | DB 設定錯誤與 TLS 參數測試 |
| `tests/initialize.test.js` | 初始化、首個 Admin、交易 rollback 測試 |

---

## 7. 角色權限矩陣

| 功能 | 未登入 | Customer | Driver | Admin |
| --- | --- | --- | --- | --- |
| 登入／登出 | ✅ | ✅ | ✅ | ✅ |
| 註冊 Customer | ✅ | —（前端會導向 `/orders`） | — | — |
| 查看訂單頁 | 頁面外殼 | ✅（佔位） | ✅（佔位） | ✅（佔位） |
| 查看／修改個人資料 | ⛔ | ✅ | ✅ | ✅ |
| 修改密碼 | ⛔ | ✅ | ✅ | ✅ |
| 送貨員名單 | ⛔ | ⛔ | ⛔ | ✅ |
| 新增送貨員 | ⛔ | ⛔ | ⛔ | ✅ |
| 建立／查詢／指派訂單 | ⛔ | ⛔ | ⛔ | ⛔ |
| 地址／包裹管理 | ⛔ | ⛔ | ⛔ | ⛔ |
| 忘記密碼 | ⛔ | ⛔ | ⛔ | ⛔ |

---

## 8. 本次實際執行與驗證（中文環境）

### 8.1 執行環境

| 項目 | 值 |
| --- | --- |
| 作業系統 | Windows |
| Node.js | v24.13.0（符合 `>=22`） |
| npm | 11.6.2 |
| 系統文化 | `zh-HK`（Chinese Traditional, Hong Kong S.A.R.） |
| Node `Intl` locale | `zh-HK` |
| 時區 | `Asia/Hong_Kong` |
| 主機時間格式範例 | `2026年11月6日星期五 上午12:00:00 [GMT+8]` |
| 介面語言 | `zh-Hant`（繁體中文） |

本次使用的中文環境設定：

```powershell
$env:LANG='zh_TW.UTF-8'
$env:LC_ALL='zh_TW.UTF-8'
$env:TZ='Asia/Hong_Kong'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$OutputEncoding=[System.Text.Encoding]::UTF8
```

> Windows PowerShell 預設 console 編碼可能是 GB2312；不切 UTF-8 時，中文日誌可能顯示亂碼。上述設定只影響本次執行環境，不會修改系統設定。

### 8.2 相依安裝

```text
npm install
added 80 packages, and audited 81 packages in 2s
found 0 vulnerabilities
```

### 8.3 自動測試

```text
npm test
tests 23
pass  23
fail  0
```

涵蓋：

- 登入、Session 還原、登出、token 輪換、過期 Session。
- 登入失敗限流與 `Retry-After`。
- 錯誤密碼／不存在帳戶。
- 登入名稱正規化與角色取自資料庫，不信任前端 role。
- Admin 才能讀取／建立送貨員。
- 不支援的派件方式在寫入前被拒絕。
- 交易失敗 rollback。
- DB 中斷不消耗登入次數、不洩漏連線細節。
- 跨來源請求、非 JSON、過大 body、未知 API。
- 靜態資源公開範圍。
- `Secure` Cookie 選項。
- scrypt 雜湊、malformed hash、token digest。
- DB URI／CA 設定錯誤。
- 初始化與首個 Admin 建立。

### 8.4 格式化檢查

直接執行：

```text
npm run format:check
```

結果：30 個檔案被 Prettier 標示格式不符。

原因不是程式碼風格，而是 Windows checkout 的 **CRLF** 與 Prettier 預設 `endOfLine: "lf"` 不一致：

```text
git config --get core.autocrlf
true
```

以同一組規則、但允許目前行尾格式重跑：

```text
npx prettier --check --end-of-line auto "public/**/*.{html,css,js}" "src/**/*.js" "scripts/**/*.js" "tests/**/*.js" package.json .prettierrc.json
Checking formatting...
All matched files use Prettier code style!
```

建議（尚未修改，避免產生全專案換行 diff）：

- 加入 `.gitattributes`，例如 `* text=auto eol=lf`；或
- 在 Prettier 設定加 `"endOfLine": "auto"`；
- 團隊確認後再統一執行 `npm run format`。

### 8.5 實際啟動與煙霧測試

本次已下載 Supabase 公開 CA 至 `certs/prod-ca-2021.crt`，並在 `.env` 填入此專案的 Session pooler host；但**尚未取得資料庫密碼**，所以未完成真實 Supabase 登入。為了先跑起整個 App，本次在暫存目錄建立了一個 PGlite（in-process PostgreSQL WASM）適配器：

- 使用**真實的** `database/schema.sql`（只移除指向不存在 Supabase role 的 `REVOKE` 行）。
- 使用**真實的** `src/application.js`、`src/users.js`、`src/auth.js` 與 `public/` 前端。
- 種入 1 個 Admin、1 個 Driver、1 個 Customer、1 張已指派訂單。
- 以 `zh-HK` / `Asia/Hong_Kong` 環境啟動。

煙霧測試結果：**14 / 14 全部通過**。

| 檢查 | 結果 |
| --- | --- |
| `GET /login` 回 200，頁面含「登入你的工作台」 | ✅ |
| Admin 登入 | ✅ |
| `GET /api/me` 取得 Admin 角色 | ✅ |
| `POST /api/admin/drivers` 建立送貨員，UID `S1`，派件方式 2 | ✅ |
| `GET /api/admin/drivers` 回 1 位送貨員，可用狀態 true | ✅ |
| `POST /api/register` 建立 Customer，UID `C1` | ✅ |
| Customer 登入 | ✅ |
| `POST /api/me/profile` 更新地址 | ✅ |
| `POST /api/me/password` 修改密碼 | ✅ |
| 修改密碼後舊 Session 回 401 | ✅ |
| 用新密碼重新登入 | ✅ |
| `GET /orders` 顯示「訂單管理尚未開放」 | ✅ |
| `GET /drivers` 頁面回 200 | ✅ |
| `POST /api/logout` | ✅ |

另外以 PowerShell 直接對執行中的示範站驗證：

```text
GET /login -> 200，含「登入你的工作台」
POST /api/login -> Admin / Admin
GET /api/admin/drivers -> 1 位；driver01 1/10
```

### 8.6 目前正在執行的示範站

- 網址：`http://localhost:3100/login`
- 管理員：`Admin` / `Admin-password-123`
- 送貨員：`driver01` / `Driver-password-123`
- 客戶：`customer01` / `Customer-password-123`
- 示範資料：送貨員 `S1`、客戶 `C1`、1 張已指派訂單（送貨員顯示 `1 / 10`）

**重要限制**：

- 這是**暫存目錄中的 PGlite 示範站**，不是正式 App，也不是 Supabase 連線。
- 資料存在記憶體，程序重啟就重設。
- PGlite 沒有加入 `package.json`，也不是專案依賴；正式執行仍應使用 Supabase PostgreSQL。
- 示範站只用來驗證 UI、API、Session、角色與資料流程；不能用來推論正式資料庫的資料或權限狀態。

---

## 9. 正式啟動方式（需要 Supabase 憑證）

### 9.1 前置需求

- Node.js 22 或以上（本次使用 v24.13.0）。
- 本專案的 Supabase Project URL 是 `https://hlfyhbiquurvjoiwqxic.supabase.co`，但**這不是 PostgreSQL URI**；`DATABASE_URL` 必須以 `postgresql://` 開頭。
- 需要向專案負責人取得**資料庫密碼**；公開 CA 已下載到 `certs/prod-ca-2021.crt`。
- `NEXT_PUBLIC_SUPABASE_URL` 與 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` 是 Supabase Data API／Auth 用的前端公開變數。本專案不是 Next.js，也沒有使用 Supabase JS／Data API；後端用 `pg` 直接連 PostgreSQL，因此**不會讀取這兩個變數**。Publishable key 不是資料庫密碼。
- `sb_secret_...` 是 Supabase 的**特權伺服器端 API key**（類似 service role），不是資料庫密碼；本專案也沒有使用它。**Secret key 不應出現在前端、`NEXT_PUBLIC_*`、截圖、聊天或 Git**；若外洩，應立即在 Dashboard → Project Settings → API Keys → Secret keys 撤銷／輪換。
- **不要把 `.env`、資料庫密碼或 secret key 推上 GitHub。**

### 9.2 步驟

```powershell
npm install
Copy-Item .env.example .env
# 編輯 .env，填入 DATABASE_URL、DATABASE_CA_PATH、PORT、COOKIE_SECURE、BOOTSTRAP_EMAIL、BOOTSTRAP_PASSWORD
npm run db:init
npm start
```

開啟：

```text
http://localhost:3000/login
```

> README 寫的是 Unix 的 `cp`；Windows PowerShell 請用 `Copy-Item`。不要直接打開 HTML，也不要用 Live Server，否則 API 與 Cookie 不會正常運作。

### 9.3 `.env` 欄位

| 變數 | 用途 |
| --- | --- |
| `DATABASE_URL` | Supabase PostgreSQL 連線字串；不要包含 `sslmode` |
| `DATABASE_CA_PATH` | CA 憑證路徑，例如 `certs/prod-ca-2021.crt` |
| `PORT` | Node.js HTTP 連接埠，預設 3000 |
| `COOKIE_SECURE` | 本機 HTTP 用 `false`；正式 HTTPS 用 `true` |
| `BOOTSTRAP_EMAIL` | 首次 `db:init` 建立 Admin 用的電郵 |
| `BOOTSTRAP_PASSWORD` | 首次 Admin 密碼，12–256 字元 |

### 9.4 初始化行為

- `npm run db:init` 會先檢查 `lms2` 是否存在：
  - 不存在：在交易內執行 `database/schema.sql` 建立 8 張表。
  - 已存在：直接使用現有表，不覆寫。
- 若 `lms2.admins` 已有資料：
  - 不建立新 Admin。
  - 不修改現有帳戶或密碼。
  - 不需要再次提供 `BOOTSTRAP_EMAIL` / `BOOTSTRAP_PASSWORD`。
- 若沒有 Admin：
  - 驗證 `BOOTSTRAP_EMAIL` 與 12–256 字元的 `BOOTSTRAP_PASSWORD`。
  - 建立登入名稱 `Admin` 的第一個管理員。
- 初始化腳本不會重設或清除舊 `lms` schema。

### 9.5 本專案（hlfyhbiquurvjoiwqxic）的連線設定

`https://hlfyhbiquurvjoiwqxic.supabase.co` 是 Supabase **Project URL**，不是資料庫連線字串。直接把這個 URL 放進 `DATABASE_URL` 會失敗，因為 `src/db.js` 只接受 `postgres://` 或 `postgresql://`。

本次實測：

- Direct connection `db.hlfyhbiquurvjoiwqxic.supabase.co:5432` 在這台電腦失敗（IPv6／`ENOTFOUND`，TCP 5432 不通）。
- 已確認正確的 Session pooler：
  - Host：`aws-1-ap-northeast-1.pooler.supabase.com`
  - Port：`5432`
  - User：`postgres.hlfyhbiquurvjoiwqxic`
  - 用故意錯誤的密碼測試會回 `28P01 password authentication failed`，代表 host／tenant 正確。
  - 使用者提供的 Project Settings 已確認 Project region 是 `ap-northeast-1`（Northeast Asia / Tokyo），與上述 pooler 一致；Postgres 版本為 `17.6.1.166`。
- 仍請以 Supabase Dashboard → Connect → **Session pooler** → URI 顯示的字串為準；如果 Dashboard 顯示不同 region，改用 Dashboard 的。

`.env` 目前已設定成：

```env
DATABASE_URL=postgresql://postgres.hlfyhbiquurvjoiwqxic:YOUR_URL_ENCODED_DATABASE_PASSWORD@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres
DATABASE_CA_PATH=certs/prod-ca-2021.crt
PORT=3000
COOKIE_SECURE=false
BOOTSTRAP_EMAIL=admin@example.com
BOOTSTRAP_PASSWORD=
```

接下來只缺：

1. 把 `YOUR_URL_ENCODED_DATABASE_PASSWORD` 換成真正的資料庫密碼（用 URL encode）。
2. 把 `BOOTSTRAP_EMAIL` 改成你的電郵。
3. 把 `BOOTSTRAP_PASSWORD` 設為 12–256 字元。
4. 執行：

```powershell
npm run db:init
npm start
```

> 不要把資料庫密碼貼到 GitHub、聊天室或截圖。`.env` 已被 `.gitignore` 忽略。

### 9.6 部署注意

- 目前 `src/server.js` 只綁定 `127.0.0.1`，不是 `0.0.0.0`。
- 本機 HTTP 用 `COOKIE_SECURE=false`。
- 正式環境應放在 HTTPS 反向代理後方，並設 `COOKIE_SECURE=true`。
- 目前沒有 Dockerfile、CI/CD、process manager 或雲端部署設定。

---

## 10. 風險與技術債

| 項目 | 影響 | 建議 |
| --- | --- | --- |
| 訂單 API 完全未實作 | 核心業務流程缺失 | 優先實作建立、查詢、指派、狀態更新 |
| 頁面沒有伺服器端登入保護 | 未登入者可取得 HTML 外殼（但不含資料） | 可在 Express 加頁面層 Session 檢查，或維持前端導向 |
| 限流存在單一 process 記憶體 | 重啟即清空；多實例不共享 | 正式環境改用 Redis／共用儲存 |
| 沒有 CSRF token | 目前靠 SameSite=Strict + Origin/Sec-Fetch-Site + JSON 檢查緩解 | 高風險部署前可加 CSRF token |
| Session 沒有定期清理排程 | 過期資料可能累積 | 加 cron／排程刪除 `expiretime <= now()` |
| 沒有 migration 工具 | schema 變更難以版本化 | 引入 migration 或至少版本化 SQL |
| 測試用假 DB | 無法保證真實 PostgreSQL／Supabase 行為 | 加整合測試與 E2E |
| 沒有 CI | 回歸風險 | 加 GitHub Actions 跑 test / format |
| CRLF 與 Prettier 衝突 | `format:check` 在 Windows 失敗 | 加 `.gitattributes` 或 `endOfLine: auto` |
| 中文訊息硬編碼 | 無法切換語言 | 未來可抽 i18n 資源 |
| 沒有審計日志 | 無法追蹤管理員操作 | 加操作紀錄表 |
| README 舊警告與 CHANGELOG 時間接近 | 交接時可能誤判資料庫狀態 | 向負責人確認 Supabase 實際 schema |

---

## 11. 建議下一步（優先順序）

### P0：先把核心流程接起來

1. 向專案負責人確認 Supabase `lms2` 是否已是最新，並取得 `.env` 與 CA。
2. 用真實 Supabase 跑一次 `npm run db:init`、登入、新增送貨員。
3. 實作訂單 API：
   - 客戶建立訂單（地址 + 包裹 + 訂單）。
   - 客戶查詢自己的訂單。
   - 管理員查詢全部訂單、指派送貨員。
   - 送貨員查詢獲指派訂單、更新狀態。
4. 把 `/orders` 從佔位頁改成真正的列表／詳情。

### P1：把物流流程補完整

1. 客戶地址簿（新增／編輯／刪除／預設地址）。
2. 包裹建立與尺寸／重量驗證。
3. 管理員編輯／停用送貨員、重設密碼。
4. 忘記密碼流程。
5. 訂單狀態歷程與 `up_date` 顯示。

### P2：工程品質

1. 加 `.gitattributes` 或調整 Prettier `endOfLine`，讓 `format:check` 在 Windows 穩定通過。
2. 加真實 PostgreSQL 整合測試與瀏覽器 E2E。
3. 加 CI（test + format check）。
4. 加 Session 清理排程與分散式限流。
5. 加部署設定（HTTPS、反向代理、備份、監控）。
6. 補 API／資料表文件，特別是 `addresses.type`、`packages.type` 的語義。

---

## 12. 一句話總結

**現在這個 App 已經有可用的帳戶、登入、Session、個人資料、修改密碼與管理員送貨員管理；它正在往訂單與配送流程前進，但訂單、地址、包裹、送貨員工作台與正式部署都仍未完成，所以它是開發中的雛形，不是最終版。**
