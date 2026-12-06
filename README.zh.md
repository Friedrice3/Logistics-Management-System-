<div align="center">
  <img src="./docs/assets/parcel-logo.svg" alt="Parcel Logo" width="124" height="124" />
  <h1>parcel.</h1>
  <p>
    <img src="https://img.shields.io/badge/Node.js-%E2%89%A522-176b52?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22" />
    <img src="https://img.shields.io/badge/Express-5.1-222222?style=flat-square&logo=express&logoColor=white" alt="Express 5.1" />
    <img src="https://img.shields.io/badge/PostgreSQL-lms2-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL lms2" />
    <img src="https://img.shields.io/badge/Leaflet-1.9.4-199900?style=flat-square&logo=leaflet&logoColor=white" alt="Leaflet 1.9.4" />
    <img src="https://img.shields.io/badge/Tests-76%20Unit%20%2B%2011%20PG-176b52?style=flat-square" alt="Tests" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-176b52?style=flat-square" alt="License: MIT" /></a>
  </p>
  <p>
    <a href="./README.md">English</a> | <strong>繁體中文</strong>
  </p>
</div>

<p align="center">
  基於 Node.js、Express 與 PostgreSQL（<code>lms2</code>）的三角色物流管理系統（Logistics Management System）。
</p>

<p align="center">
  Try our live demo! : https://parcel-lms.onrender.com
</p>

> [!CAUTION]
> **安全與協作規範（使用前必讀）**
>
> - **絕對禁止**將資料庫憑證（`certs/`）或 `.env` 推送到 GitHub。
> - **絕對禁止**將任何真實資料庫 URI、Supabase Project URL/Ref、Pooler Host、API Key 或密碼寫入任何 `.md` 文件、報告或程式碼（`npm test` 內建機密防洩漏掃描）。
> - 資料庫憑證與連線字串請向維護者 **FriedRice3** 索取；修改程式碼請先建立分支並提交 Pull Request，請勿直接推送至 `main`。

---

## 系統功能總覽

| 角色 | UID 前綴與資料表 | 核心能力 |
| --- | --- | --- |
| **管理員（Admin）** | `A*` · `lms2.admins` | 查詢全站訂單、建立訂單（支援重用客戶地址）、派單（併發鎖定 10 單上限）、審核異常／退件與審計歷程、查閱訂單物流追蹤與地圖、管理送貨員名單（`/drivers`）與管理員名單（`/admins`） |
| **送貨員（Driver）** | `S*` · `lms2.staff` | 查看指派訂單（收件人僅顯示姓氏與電話尾四位，可點計數卡快速篩選）、依序推進開始配送／確認送達、派送中手動回報位置（支援 GPS 定位）、回報包裹損壞、使用互動式配送路線規劃（`/routes`） |
| **客戶（Customer）** | `C*` · `lms2.customers` | 公開註冊、登入與修改個人資料／密碼、追蹤個人訂單物流軌跡與彈出式地圖、查閱去敏異常歷程、已送達訂單 7 天內無理由退件（逾 7 天須填寫 10–300 字原因） |

---

## 快速啟動（Quick Start）

需求：**Node.js 22+** 與 PostgreSQL（保持 TLS 憑證驗證開啟）。

```sh
git clone https://github.com/Friedrice3/Logistics-Management-System-.git
cd Logistics-Management-System-
npm install
cp .env.example .env
# 1. 向維護者索取或於資料庫控制台下載 SSL CA 憑證並放入 certs/
# 2. 在 .env 填入 DATABASE_URL、DATABASE_CA_PATH、PORT（如 3001）與選用郵件設定（Brevo HTTPS API 或 SMTP）
npm run db:init
npm start
```

啟動後請開啟終端機顯示的網址（例如 `http://localhost:3001/login`），請勿直接打開 HTML 檔案或使用 Live Server。

- **初次建表**：`npm run db:init` 會在 `lms2` 不存在時執行 `database/schema.sql` 建立全部十一張表；首次建立初始管理員需在 `.env` 設定 `BOOTSTRAP_EMAIL` 與 `BOOTSTRAP_PASSWORD`（預設登入名稱為 `Admin`）。
- **既有資料庫升級**：若資料庫早於近期版本建立，請依序執行：
  ```sh
  npm run db:password-reset:up
  npm run db:order-exceptions:up
  npm run db:order-exception-audit:up
  npm run db:order-photos:up
  npm run db:order-tracking:up
  ```
  對應回滾指令為 `db:order-tracking:down`、`db:order-photos:down`、`db:order-exception-audit:down`、`db:order-exceptions:down`、`db:password-reset:down`（回滾 `003` 前須先將狀態 5–7 的訂單處理回 1–4）。
- **簽收／異常照片儲存（選用）**：於 `.env` 設定 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY` 與私有 Bucket 名稱 `ORDER_PHOTOS_BUCKET=order-photos`（上限 2 MB、限 JPEG/PNG/WebP），後端會以同源 API 代理串流圖片而不外洩專案網址。
- **反向代理部署**：預設監聽 `HOST=127.0.0.1`、`COOKIE_SECURE=false`；上線於反向代理後方時請設定 `HOST`、`COOKIE_SECURE=true` 與 `TRUST_PROXY`。

---

## 帳戶、安全與管理員機制

- **分表識別角色**：後端直接以帳戶來源表（`customers` / `staff` / `admins`）決定角色；PostgreSQL 自動產生前綴流水號（`C*` / `S*` / `A*`），並以跨表觸發器強制登入名稱與電郵不分大小寫唯一。
- **自建密碼與 Session**：密碼以 `scrypt` 搭配隨機 salt 儲存於 `lms2.passwords`（與帳戶於同一交易寫入，外鍵延後至 `COMMIT` 檢查）；登入核發 `HttpOnly`、`SameSite=Strict` Cookie，資料庫僅保存 token 的 SHA-256 摘要（預設 8 小時，單帳戶單一有效工作階段）。
- **修改與郵件重設密碼**：新密碼長度須為 12–256 字元，修改或重設完成後立即撤銷所有 Session。全角色共用 `/forgot-password` 透過 Brevo HTTPS API（`BREVO_API_KEY` + `MAIL_FROM`）或 SMTP 寄出 15 分鐘一次性重設連結（60 秒冷卻，單來源 IP 每 15 分鐘上限 5 次；token 僅以 POST JSON body 驗證）。
- **送貨員名單（`/drivers`）**：管理員可查閱所有送貨員資料、派件方式（1 步兵、2 電單車、3 私家車）、即時進行中訂單數（僅計狀態 2/3，上限 10 單）並建立新送貨員。
- **管理員名單（`/admins`）**：管理員可查閱所有管理員帳戶（當前帳戶顯示 `目前登入` 標記）並建立新管理員。建立新管理員時必須輸入**目前登入管理員密碼**，後端於同一資料庫交易內鎖定（`FOR UPDATE`）並驗證密碼（驗證失敗回傳 `403` 並受獨立固定視窗限流保護）；新管理員擁有獨立 `A*` UID 與登入工作階段，系統不設刪除管理員介面以防止誤鎖。

---

## 訂單生命週期與異常審計

```text
正常配送流程：
1 CREATE ─▶ 2 ASSIGNED ─▶ 3 OUT_FOR_DELIVERY ─▶ 4 DELIVERED

異常／退件流程（所有異動同步寫入 lms2.order_events 不可變審計紀錄）：
1/2/3 (Admin) 或自己的 2/3 (Driver) ──▶ 5 DAMAGED_RETURN（即時釋放司機接單名額）
4 DELIVERED (Customer) ───────────────▶ 6 RETURN_REQUESTED（7 天內可無理由；逾 7 天須 10–300 字；每單上限 3 次）
5 / 6 (Admin confirm_return) ─────────▶ 7 RETURNED
6 (Admin reject_return) ──────────────▶ 4 DELIVERED（保留原 delivered_at，拒絕原因 1–300 字）
```

- 包裹尺寸以 `cm` 輸入與顯示（最多 3 位小數）、以 `mm` 儲存（整數換算避免浮點誤差），重量範圍 `0.01–999.99 kg`。
- 7 天退件視窗以資料庫 `now()` 與 `COALESCE(delivered_at, up_date, cdate)` 計算；文字長度上限皆以 Unicode code point 計數（對齊 PostgreSQL `char_length()`）。
- 訂單詳情對不同角色嚴格分級：Customer 不會收到內部處理人 `exceptionBy` / `actorUid` / `uploadedBy` / `recordedBy`；Driver 僅能看到地址、客戶姓氏及電話尾四位。
- **簽收與異常照片（`lms2.order_photos`）**：送貨員確認送達或回報損壞、客戶申請退件時均可選填上傳舉證照片（前端自動以 `<canvas>` 將超過 1.5 MB 的大圖縮壓至 ≤ 1600px、≤ 2 MB）；後端驗證二進位 Magic Bytes 與角色權限，並透過同源端點代理串流至訂單詳情右側 `DELIVERY PROOF` 與放大燈箱。
- **包裹物流追蹤（`lms2.track`）**：系統於建立、派單、開始配送、確認送達、回報損壞與確認退貨時自動原子寫入系統里程碑節點；僅該筆訂單的指派送貨員可於派送中（狀態 3）手動回報目前位置、選填 GPS 經緯度與備註（每單上限 50 筆）。管理員與客戶可於訂單詳情「物流追蹤」分頁唯讀檢視時間軸，點擊按鈕後才按需載入彈出式 Leaflet 地圖，同時標記包裹軌跡與收件終點位置。

---

## 送貨員配送路線（`/routes`）

送貨員接取並開始配送訂單後，可透過「配送路線」計算建議停靠順序、道路路線、總里程與預計行車時間（支援最後一站結束或返回出發點），並直接在頁面內確認送達。詳細設計與外部服務設定見 [src/routing/README.md](./src/routing/README.md)。

---

## 主要 API 端點

| 方法與路徑 | 權限 | 說明 |
| --- | --- | --- |
| `GET /healthz` | 公開 | 輕量健康檢查（回傳 `{ ok: true }`） |
| `POST /api/login` | 公開 | 登入名稱與密碼驗證（失敗限流保護） |
| `POST /api/register` | 公開 | 客戶註冊（獨立固定視窗限流） |
| `POST /api/logout` | 已登入 | 撤銷目前 Session 並清除 Cookie |
| `POST /api/forgot-password` | 公開 | 寄出重設密碼郵件（統一公開回應避免枚舉） |
| `POST /api/reset-password/verify` | 公開 | 以 JSON body 驗證重設 token |
| `POST /api/reset-password` | 公開 | 重設密碼並撤銷既有 Session |
| `GET /api/me` | 已登入 | 取得目前登入帳戶資料 |
| `POST /api/me/profile` | 已登入 | 修改個人資料（並清除待用重設連結） |
| `POST /api/me/password` | 已登入 | 驗證目前密碼後更新密碼並撤銷 Session |
| `GET /api/admin/drivers` | Admin | 取得送貨員名單與即時接單數 |
| `POST /api/admin/drivers` | Admin | 建立送貨員帳戶（`S*`） |
| `GET /api/admin/admins` | Admin | 取得管理員名單 |
| `POST /api/admin/admins` | Admin | 二次驗證目前密碼後建立管理員帳戶（`A*`） |
| `GET /api/orders` | 依角色 | 搜尋與分頁訂單列表（含角色統計數據） |
| `POST /api/orders` | Admin | 交易建立地址、包裹與 `CREATE` 訂單 |
| `GET /api/orders/:id` | Admin / Customer | 取得訂單詳情、`order_events` 歷程、`tracks` 物流軌跡與 `photos` 清單 |
| `GET /api/orders/:id/destination` | Admin / Customer | 按需將訂單收件地址轉為經緯度供追蹤地圖顯示終點（限流保護） |
| `POST /api/orders/:id/tracks` | Driver | 指派送貨員回報派送中訂單目前位置與選填經緯度／備註（限流保護） |
| `POST /api/orders/:id/photos?kind=...` | 依角色 | 上傳簽收（`delivery`）／損壞（`damage`）／退件（`return`）照片（上限 2 MB、驗 Magic Bytes） |
| `GET /api/orders/:id/photos/:photoId` | 依角色 | 依角色權限代理串流私有訂單照片（不外洩 Storage URL） |
| `GET /api/orders/customers?q=...` | Admin | 查找客戶帳號 |
| `GET /api/orders/customers/:id/addresses` | Admin | 載入客戶已存地址 |
| `GET /api/orders/available-drivers` | Admin | 取得未達 10 單上限的可用送貨員 |
| `POST /api/orders/:id/assign` | Admin | 鎖定司機並指派訂單（檢查 10 單上限） |
| `POST /api/orders/:id/start` | Driver | 開始配送（`2 -> 3`） |
| `POST /api/orders/:id/deliver` | Driver | 確認送達（`3 -> 4`，寫入 `delivered_at`） |
| `POST /api/orders/:id/damage` | Admin / Driver | 回報包裹損壞（`-> 5`） |
| `POST /api/orders/:id/return-request` | Customer | 申請退件（`4 -> 6`） |
| `POST /api/orders/:id/resolve-exception` | Admin | 確認退貨（`-> 7`）或拒絕退件（`6 -> 4`） |
| `GET /api/delivery/orders` | Driver | 取得配送中訂單清單 |
| `GET /api/delivery/locations?q=...` | Driver | 地址地理編碼查詢 |
| `POST /api/delivery/plan` | Driver | 計算最佳化配送順序與路線 |

---

## 專案結構

```text
.
├── public/
│   ├── pages/                 HTML 頁面（登入、註冊、訂單、路線、送貨員、管理員等）
│   ├── js/                    各頁模組、shared/ 共用工具、orders/ 與 routes/ 模組
│   └── css/                   base、auth、workspace、drawers、orders、routes 樣式表
├── src/
│   ├── server.js              HTTP 啟動、環境／資料庫結構檢查與優雅關閉
│   ├── application.js         Express 路由、CSP、Session 驗證、限流與錯誤處理
│   ├── users.js               三角色帳戶查詢、註冊、管理員二次驗證與個人設定
│   ├── password-reset.js      郵件重設密碼與 token 生命週期
│   ├── orders.js              訂單交易、派單併發鎖定、狀態機與異常審計
│   ├── order-photos.js        訂單照片權限、寫入防孤兒與代理串流邏輯
│   ├── order-tracking.js      物流軌跡權限、自動節點寫入與送貨員位置回報
│   ├── order-routes.js        訂單、照片與物流追蹤 API 路由與角色守衛
│   ├── order-validation.js    欄位限制、搜尋驗證、Unicode 計數與 cm/mm 換算
│   ├── storage.js             Supabase Storage REST 客戶端、Magic Bytes 驗證與測試儲存
│   ├── delivery-routes.js     送貨員配送路線規劃 API
│   ├── routing/               地理編碼、OSRM 路線矩陣與 Held–Karp 排序模組
│   ├── auth.js & db.js        scrypt 雜湊、SHA-256 token 摘要、PostgreSQL Pool 與 TLS
│   ├── rate-limit.js          固定視窗限流與上限淘汰機制
│   └── mailer.js              Brevo HTTPS API v3 與 Nodemailer SMTP 郵件發送
├── database/
│   ├── schema.sql             完整 lms2 結構（11 張資料表、觸發器與約束）
│   └── migrations/            002–006 資料庫升級與回滾 SQL
├── scripts/                   setup.js、initialize.js 與 migrate-*.js 腳本
├── tests/                     76 項離線單元／防外洩測試與 integration/orders.test.js
├── .github/workflows/ci.yml   GitHub Actions CI（Node 22 測試、Prettier、Postgres 17）
├── docs/assets/               README 品牌圖示
└── certs/                     本機 TLS 憑證目錄（已列入 .gitignore，絕不提交）
```

---

## 測試與檢查

```sh
npm test                  # 執行 76 項單元、RBAC、限流與機密防洩漏測試（不連接線上資料庫）
npm run format:check      # 檢查 Prettier 程式碼格式
```

若要執行本機 PostgreSQL 整合測試（須使用獨立本機測試資料庫且名稱以 `lms_orders_test_` 開頭，不讀取 `.env`）：

```sh
LMS_TEST_DATABASE_URL='postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/lms_orders_test_example' \
  node --test tests/integration/orders.test.js
```

> 測試用本機 PostgreSQL 實例需具備建立 schema 權限，並預先建立 `anon` 與 `authenticated` 角色供建表 SQL 撤銷存取權限。測試涵蓋三角色隔離、併發派單上限、異常審計歷程、UID 隱私、管理員名單與二次密碼驗證、照片上傳與代理串流，以及物流追蹤自動節點與送貨員位置回報權限。

### 目前未納入範圍

- 管理員刪除／停用帳戶、角色權限變更、訂單取消／改派／修改與獨立地址簿管理。

---

## 技術棧與第三方服務署名

本專案使用下列開源技術、套件與資料服務：

- **執行環境與後端**：[Node.js](https://nodejs.org/)（≥ 22，原生 ESM、`node:crypto`、`node:test`、`--env-file`）、[Express](https://expressjs.com/)（v5.1）
- **資料庫與儲存**：[PostgreSQL](https://www.postgresql.org/)（[node-postgres / `pg`](https://node-postgres.com/)，`lms2` Schema + TLS）、[Supabase Storage](https://supabase.com/storage) REST API（選用，供私有訂單照片代理儲存）
- **前端介面**：原生 HTML5 / CSS3 / ES Modules（無框架、零建置步驟）、`<dialog>`、`<canvas>` 圖片縮壓與瀏覽器 Geolocation API
- **郵件與開發工具**：[Brevo Transactional Email API](https://developers.brevo.com/)（HTTPS 密碼重設）與 [Nodemailer](https://nodemailer.com/)（SMTP 密碼重設）、[Prettier](https://prettier.io/)（v3.6 程式碼格式化）、GitHub Actions（CI 自動化檢查）
- **地圖渲染**：[Leaflet](https://leafletjs.com/)（v1.9.4，本機載入，BSD-2-Clause）與 **Esri World Street Map** 圖磚（含 Esri 與資料提供者署名）
- **地址定位**：香港特別行政區政府 **DATA.GOV.HK 地址搜尋服務（ALS）** 及 [OpenStreetMap / Nominatim](https://www.openstreetmap.org/copyright)
- **路線計算**：[OSRM](http://project-osrm.org/)（可透過 `ROUTING_OSRM_URL` 切換至自架服務）

---

## 開源授權（License）

本專案採用 **[MIT License](./LICENSE)** 開源授權（Copyright © 2026 Friedrice3）。詳情請見 [LICENSE](./LICENSE)。
