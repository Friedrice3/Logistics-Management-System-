# Parcel / LMS2 — 本地驗證證據摘要

- 掃描時間：2026-12-02
- 倉庫：`C:\Users\waish\Downloads\Logistics-Management-System-`
- 分支：`main`（up to date with `origin/main`）
- HEAD：`5faad07`（Merge pull request #8 from Friedrice3/password_reset）
- 執行環境：Windows、Node.js `v24.13.0`（符合 `>=22`）、npm `11.6.2`
- 安全聲明：本輪**沒有**讀取 `.env`、**沒有**讀取 `certs/` 內容、**沒有**連線任何遠端 Supabase / PostgreSQL，也**沒有**修改業務程式碼、SQL 結構或執行破壞性 Git 指令。所有新產出均在 `report/`。

---

## 1. 五項事實核查（以 HEAD `5faad07` 為準）

| # | 核查項目 | 結果 | 檔案與行號證據 |
| --- | --- | --- | --- |
| 1 | `Track` 表或訂單歷史審計表 | **未實作** | `database/schema.sql` 全份只建立 8 張表：`passwords` (27–34)、`customers` (38–53)、`admins` (55–70)、`staff` (72–88)、`sessions` (175–181)、`addresses` (183–192)、`packages` (194–206)、`orders` (208–223)。沒有 `Track`、`order_history`、`audit_log` 或任何逐筆歷史表。`orders.up_date` (216) 只是最後更新時間；trigger `orders_updated_time` (236–238) 只執行 `set_order_updated_time()` (225–234)，會覆寫同一列，不保留歷史。全 repo 搜尋 `track`、`audit`、`history` 無相關實作（只有 `public/js/login.js:25` 的瀏覽器 `history.replaceState`）。 |
| 2 | `orders.status` 只支援 1..4，或已加入異常／退貨狀態 | **只支援 1..4；沒有異常／退貨／取消狀態** | `database/schema.sql:214`：`CHECK (status IN (1, 2, 3, 4))`。`src/order-validation.js:2–7` 只定義 `CREATE`、`ASSIGNED`、`OUT_FOR_DELIVERY`、`DELIVERED`；`:121` 的狀態搜尋也只接受 1–4。`database/schema.sql:217–220` 另有 `orders_driver_status_check`，限制 status 1 時 `duid IS NULL`，2/3/4 時 `duid IS NOT NULL`。README:90 明確寫「本次不新增取消、改派、修改訂單」。 |
| 3 | 送貨員路線導航／地圖 API（如 Data.gov.hk） | **未實作** | `src/order-routes.js:25–46` 只有列表、建立、客戶搜尋、地址、可用司機、指派、開始配送、確認送達；沒有任何路線／地圖端點。`package.json:17–20` 依賴只有 `express`、`nodemailer`、`pg`，沒有地圖或 routing library。全 repo 搜尋 `data.gov.hk`、`mapbox`、`leaflet`、`google.maps` 均無結果。前端 `public/js/orders.js` 只渲染列表／詳情／狀態操作。 |
| 4 | `.github/workflows/` CI/CD 設定 | **未實作** | 倉庫根目錄及全 repo 沒有 `.github` 目錄或任何 workflow YAML。`package.json:8–15` 只有 `start`、`db:init`、兩個 password-reset migration script、`test`、`format`、`format:check`；沒有 CI 指令。`git ls-files` 亦沒有 `.github/**`。 |
| 5 | 生產環境部署設定（Dockerfile、Render/Vercel/Fly、HTTPS 反向代理） | **未實作** | 根目錄沒有 `Dockerfile`、`docker-compose.yml`、`render.yaml`、`vercel.json`、`fly.toml`、`nginx.conf` 或 Caddy 設定；全 repo 搜尋亦無結果。`src/server.js:40` 明確 `app.listen(port, '127.0.0.1', ...)`，只綁本機 loopback。`package.json:9` 的 `start` 是 `node --env-file=.env src/server.js`，沒有 process manager 或 HTTPS termination。`README.md:25–27` 只描述本機 Supabase 憑證設定。 |

**結論：** 五項之中，第 1、3、4、5 項未實作；第 2 項只支援 1..4，沒有異常／退貨狀態。唯一與「歷史」沾邊的是 `orders.up_date` 與其 BEFORE UPDATE trigger，但它是覆寫式時間戳，不是審計表。

---

## 2. `npm test` 實際輸出與案例數

### 2.1 合併執行

命令：

```text
npm test
```

實際終端輸出（UTF-8；Windows 部分字型會把 `✔` 顯示成 `?`，以下保留終端內容並以 `✔` 標示）：

```text
> test
> node --test tests/*.test.js

✔ login, restore and logout use a revocable HttpOnly session (77.066ms)
✔ successful logins do not consume the failed-login limit (430.9203ms)
✔ failed logins are limited, include Retry-After and recover after the window (368.3228ms)
✔ wrong password and unknown account cannot log in (52.5948ms)
✔ normalises login name and takes the role from the database, not the request (26.847ms)
✔ viewing or creating drivers requires a signed-in Admin regardless of the submitted role (56.4744ms)
✔ Admin driver creation rejects an unsupported delivery method before writing (29.508ms)
✔ session replacement rolls back if insertion fails (49.6738ms)
✔ logging in rotates the current token and cleans up expired sessions (50.4939ms)
✔ logging in without the previous cookie replaces the account session (51.8103ms)
✔ expired sessions clear the stale cookie and deleted accounts lose access (48.3556ms)
✔ database outages do not consume login attempts or leak connection details (36.6709ms)
✔ invalid inputs and cross-origin requests are rejected (6.4863ms)
✔ only frontend assets are public and missing API routes return JSON (14.8661ms)
✔ secure deployments set the Secure session cookie (25.106ms)
✔ salted password hash verifies correct password and rejects wrong password (99.0124ms)
✔ malformed hashes are rejected (0.1309ms)
✔ session token is stored as a digest (0.2354ms)
✔ malformed hash suffix and non-string values are rejected (23.0379ms)
✔ configuration errors give actionable messages without printing secrets (0.9148ms)
✔ URI parameters cannot disable TLS verification (0.3678ms)
✔ existing Admin allows initialization without bootstrap credentials (0.6022ms)
✔ first-time initialization validates credentials and rolls back (3.8294ms)
✔ first Admin is created with a salted password hash in one transaction (48.7455ms)
✔ cm/mm conversion preserves three cm decimals and rejects overflow or excess precision (0.8941ms)
✔ driver counts use the signed-in UID and remain independent of search and pagination (1.4712ms)
✔ order validation supports saved addresses or a new address and rejects incomplete inputs (0.4397ms)
✔ search accepts bigint IDs without number rounding and restricts role-specific fields (0.2268ms)
✔ malformed reset links and short passwords fail before database access (1.5347ms)
✔ password recovery uses one public response, hashes its token and limits requests (51.3323ms)
✔ mail configuration requires a trusted reset URL and complete SMTP credentials (1.0723ms)
ℹ tests 31
ℹ suites 0
ℹ pass 31
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1521.8673
```

> 早一次相同 `npm test` 的結果亦為 `tests 31 / pass 31 / fail 0`，`duration_ms 1562.9794`；交付前重跑亦為 `tests 31 / pass 31 / fail 0`，`duration_ms 1517.047`。三次均完整通過。最終報告以約 `1.52 s` 表示，明細採用上方的 `1521.8673 ms`。

### 2.2 各測試檔案例數

Node 合併執行時沒有按檔分組的 suite 輸出，以下以逐檔 `node --test <file>` 量度：

| 測試檔 | 通過案例 | 失敗 | 個別 `duration_ms` |
| --- | ---: | ---: | ---: |
| `tests/application.test.js` | 15 | 0 | 1541.4605 |
| `tests/auth.test.js` | 4 | 0 | 168.7643 |
| `tests/db.test.js` | 2 | 0 | 92.9344 |
| `tests/initialize.test.js` | 3 | 0 | 107.3733 |
| `tests/orders.test.js` | 4 | 0 | 58.8309 |
| `tests/password-reset.test.js` | 3 | 0 | 283.4202 |
| **合計** | **31** | **0** | 合併執行總時 1521.8673 |

> 個別檔案的 duration 是該檔單獨啟動的 wall-clock，和合併執行的 total 不可直接相加（合併時多個檔並行）。案例數合計 15 + 4 + 2 + 3 + 4 + 3 = 31，與 `npm test` 一致。

---

## 3. `npm run format:check` 實際輸出

命令：

```text
npm run format:check
```

結果：**失敗，48 個檔案被 Prettier 標示格式不符**。完整終端輸出：

```text
> format:check
> prettier --check "public/**/*.{html,css,js}" "src/**/*.js" "scripts/**/*.js" "tests/**/*.js" package.json .prettierrc.json

Checking formatting...
[warn] public/css/auth.css
[warn] public/css/base.css
[warn] public/css/drawers.css
[warn] public/css/orders.css
[warn] public/css/workspace.css
[warn] public/js/drivers.js
[warn] public/js/forgot-password.js
[warn] public/js/login.js
[warn] public/js/orders.js
[warn] public/js/orders/forms.js
[warn] public/js/orders/view.js
[warn] public/js/password.js
[warn] public/js/profile.js
[warn] public/js/register.js
[warn] public/js/reset-password.js
[warn] public/js/shared/api.js
[warn] public/js/shared/drawers.js
[warn] public/js/shared/workspace.js
[warn] public/pages/drivers.html
[warn] public/pages/forgot-password.html
[warn] public/pages/login.html
[warn] public/pages/orders.html
[warn] public/pages/password.html
[warn] public/pages/profile.html
[warn] public/pages/register.html
[warn] public/pages/reset-password.html
[warn] src/application.js
[warn] src/auth.js
[warn] src/db.js
[warn] src/mailer.js
[warn] src/order-routes.js
[warn] src/order-validation.js
[warn] src/orders.js
[warn] src/password-reset.js
[warn] src/server.js
[warn] src/users.js
[warn] scripts/initialize.js
[warn] scripts/migrate-password-reset.js
[warn] scripts/setup.js
[warn] tests/application.test.js
[warn] tests/auth.test.js
[warn] tests/db.test.js
[warn] tests/initialize.test.js
[warn] tests/integration/orders.test.js
[warn] tests/orders.test.js
[warn] tests/password-reset.test.js
[warn] package.json
[warn] .prettierrc.json
[warn] Code style issues found in 48 files. Run Prettier with --write to fix.
```

### 3.1 原因核實

- `git config --get core.autocrlf` 輸出：`true`
- `.prettierrc.json` 內容：

```json
{
  "singleQuote": true,
  "printWidth": 100,
  "tabWidth": 2,
  "trailingComma": "all"
}
```

- 沒有設定 `endOfLine`，Prettier 3 預設 `lf`；Windows checkout 是 CRLF，所以全部 48 個受檢檔案被判定不符。
- 以同一組規則、允許目前行尾格式重跑：

```text
npx prettier --check --end-of-line auto "public/**/*.{html,css,js}" "src/**/*.js" "scripts/**/*.js" "tests/**/*.js" package.json .prettierrc.json
Checking formatting...
All matched files use Prettier code style!
```

**判讀：** 這是行尾（CRLF/LF）問題，不是程式碼風格問題；但 `npm run format:check` 在目前 Windows checkout 的實際結果是失敗，最終報告不可寫成「格式檢查通過」。

---

## 4. 本地 PostgreSQL 與整合測試

### 4.1 本機探測（只查本機，不讀 `.env`）

```text
Get-Service | Where-Object { $_.Name -like '*postgres*' }
# 無輸出：沒有 Windows PostgreSQL 服務

Get-Command psql, pg_isready
# 無輸出：PATH 上沒有 psql / pg_isready

Test-NetConnection 127.0.0.1 -Port 5432
ComputerName   : 127.0.0.1
RemotePort     : 5432
TcpTestSucceeded : False
```

**結論：本機未啟動 PostgreSQL。** 因此沒有安全地建立 `lms_orders_test_report` 的條件，**未執行** `tests/integration/orders.test.js` 的 6 項整合子測試；沒有偽造任何整合輸出。

### 4.2 無 `LMS_TEST_DATABASE_URL` 時的實際輸出

命令：

```text
node --test tests/integration/orders.test.js
```

實際輸出：

```text
✔ order lifecycle, role isolation, saved addresses and concurrent capacity against PostgreSQL (0.4049ms) # SKIP
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 0
ℹ cancelled 0
ℹ skipped 1
ℹ todo 0
ℹ duration_ms 192.5955
```

這是測試檔的 skip guard：`tests/integration/orders.test.js:10–13` 在 `LMS_TEST_DATABASE_URL` 不存在時 skip；`tests/integration/orders.test.js:16–17` 另外硬性要求 host 只能是 `127.0.0.1` / `localhost`，且 database name 必須符合 `^/lms_orders_test_[a-z0-9_]+$`。本輪未提供任何本機測試庫連線。

另外，`package.json:13` 的 `test` script 是 `node --test tests/*.test.js`，glob 不包含 `tests/integration/`；因此 `npm test` 的 31 個案例本來就不含這 6 項整合子測試，必須以 `LMS_TEST_DATABASE_URL=... node --test tests/integration/orders.test.js` 單獨執行。

### 4.3 6 項整合子測試（未執行，僅列出真實案例名稱）

1. `only Admin can create, assign, search accounts or read address lists`
2. `new address and one parcel are saved atomically with CREATE and exact mm dimensions`
3. `saved addresses are reusable only by their owner and failures do not leave partial orders`
4. `assigned driver receives only allowed fields and can advance only own orders in sequence`
5. `capacity is enforced under simultaneous assignment at nine active orders`
6. `search preserves ownership and rejects tampered conditions and malformed IDs`

> 以上 6 項**全部未執行**，因為本機沒有 PostgreSQL。不得把它們計入通過數。

---

## 5. （選做）in-memory 本地端點量測

- 方法：用 `createApp` 注入 in-memory test double（無真實 DB、無 Supabase），只監聽 `127.0.0.1`；預熱 5 次後，每個端點連續 30 次 request，量度 fetch 來回加 JSON parse。
- 腳本位置：`%TEMP%\opencode\perf.mjs`（不在 repo，不修改業務程式碼）。
- **這不是生產負載測試，也不是 PostgreSQL 效能；只是本地 Express + mock DB 的參考值。**

| 端點 | 樣本 | mean | p50 | p95 |
| --- | ---: | ---: | ---: | ---: |
| `GET /api/orders`（已登入 Admin，空結果） | 30 | 0.610 ms | 0.517 ms | 1.306 ms |
| `POST /api/login`（成功登入，含 scrypt 驗證） | 30 | 22.881 ms | 22.758 ms | 24.241 ms |

**判讀：** 訂單列表的框架開銷低於 1 ms；登入的 ~23 ms 主要來自 `crypto.scrypt` 密碼驗證，不是資料庫。NFR-2 只可引用為「本地 in-memory 量測」，不可寫成生產 SLA。

---

## 6. 最新 `git log` 增量里程碑摘要

`git status`：`main` 與 `origin/main` 同步；唯一未追蹤檔案是既有的 `PROJECT_STATUS.md`（本輪沒有修改它）。`git branch -a` 顯示遠端分支包括 `main`、`Order_Features`、`adapt_new_db`、`create_driver`、`driver_routes`、`fix_Login`、`password_reset`、`ui_drawers`、`v1`、`v1.3`。

由舊底稿基準 `663a8db`（Merge PR #3 `create_driver`）到 HEAD `5faad07` 的增量：

| Commit | 日期 | 里程碑 |
| --- | --- | --- |
| `5faad07` | 2026-12-02 | Merge PR #8 `password_reset` |
| `b9e0afa` | 2026-12-02 | feat(auth): email password reset links；`passwords.reset_token_hash` / `reset_expires_at`、SMTP、15 分鐘單次 token |
| `c555dfa` | 2026-12-02 | feat(driver): 顯示 assigned / out-for-delivery 訂單數 |
| `c12365f` | 2026-12-02 | Merge PR #6 `ui_drawers` |
| `03a3911` | 2026-12-02 | feat(ui): modal forms 改為右側 drawers |
| `1552cdc` | 2026-11-07 | Merge PR #5 `fix_Login` |
| `ce5505b` | 2026-11-07 | fix(login): 每個帳戶只保留一個 Session；`sessions_one_per_uid` UNIQUE |
| `8f99fe0` | 2026-11-06 | README database setup |
| `f32e177` | 2026-11-06 | Merge PR #4 `Order_Features` |
| `7d9d951` | 2026-11-06 | 三角色訂單管理與配送流程：create / list / assign / start / deliver |
| `663a8db` | 2026-11-06 | Merge PR #3 `create_driver`（舊底稿基準） |

再往前：`2cc6ad4` 管理員送貨員模組、`0b1220e` / `3de5dcf` lms2 schema 適配、`42746f9` 帳戶功能與結構重整。`git tag` 只有 `v1.3`；HEAD 沒有 tag。`git ls-files` 現有 **59** 個 tracked files。

---

## 7. 與既有底稿的差異清單

> 倉庫內**沒有**英文報告底稿。唯一可對照的既有文件是 `PROJECT_STATUS.md`，其開頭標明「掃描日期 2026-11-06、程式版本 main @ 663a8db」。以下逐項列出它與最新 HEAD 的出入；若你手上的英文底稿是另一份文件，請以同一清單原則覆核。

| # | `PROJECT_STATUS.md`（@ `663a8db`）的說法 | HEAD `5faad07` 的實況 | 證據 |
| --- | --- | --- | --- |
| 1 | 訂單頁只是「準備中」佔位頁；沒有建立／查詢／指派／狀態更新 API | 已完整實作三角色訂單流程、分頁搜尋、詳情、建立、指派、開始配送、確認送達 | `src/order-routes.js:25–46`；`src/orders.js:55–272`；`public/js/orders.js`、`public/js/orders/forms.js`、`public/js/orders/view.js` |
| 2 | 忘記密碼／重設密碼未開始 | 已實作 email token、15 分鐘有效、單次使用、SMTP、重設後撤銷所有 Session | `src/password-reset.js`；`src/mailer.js`；`database/migrations/002-password-reset.up.sql` |
| 3 | 測試 23 個，23 pass | 31 個，31 pass；新增 orders、password-reset 及更多 application 案例 | 本文件第 2 節 |
| 4 | `format:check` 30 個檔案失敗（CRLF） | 48 個檔案失敗；原因仍是 CRLF，`core.autocrlf=true` | 本文件第 3 節 |
| 5 | 沒有真正的 migration 工具；只有 `schema.sql` | 已有 `database/migrations/001-single-session.{up,down}.sql`、`002-password-reset.{up,down}.sql` 及 `scripts/migrate-password-reset.js`；但仍沒有通用 migration runner | `database/migrations/`；`package.json:11–12` |
| 6 | 每個帳戶可有多個 Session（未提及 single-session） | `sessions_one_per_uid UNIQUE(uid)`；新登入替換舊 Session | `database/schema.sql:179`；`database/migrations/001-single-session.up.sql:15`；`src/application.js:112–118` |
| 7 | 檔案清單 37 個（不含 `.git`、`node_modules`） | 59 個 tracked files；新增 order 模組、mailer、password-reset、drawers、migrations、integration test | `git ls-files` |
| 8 | 管理員只有送貨員名單／新增送貨員；沒有訂單指派 | 管理員另有訂單列表、建立、客戶搜尋、地址查詢、可用司機、指派 | `src/order-routes.js:25–40` |
| 9 | 應用層沒有任何 API 會寫入／更新訂單 | 已寫入：`createOrder`、`assignOrder`、`advanceOrder` | `src/orders.js:155–197, 217–272` |
| 10 | 訂單狀態 1–4 | 仍然只有 1–4；沒有異常／退貨 | `database/schema.sql:214`；`src/order-validation.js:2–7` |
| 11 | 沒有 `Track` / 審計日志 | 仍然沒有；只有 `orders.up_date` 覆寫式 trigger | `database/schema.sql:216, 225–238` |
| 12 | 沒有 CI/CD、Dockerfile、正式部署 | 仍然沒有 | 本文件第 1 節第 4、5 項 |
| 13 | 沒有路線導航／地圖 API | 仍然沒有 | 本文件第 1 節第 3 項 |
| 14 | README 頂部保留 2026-11-05「數據庫尚未更新新版」舊警告 | README 仍保留該警告；但程式碼與 CHANGELOG 已使用 `lms2`。實際 Supabase schema 是否已更新**未能驗證**（禁止連線） | `README.md:1–14`；`CHANGELOG.md` |

**其他仍然成立的底稿描述：** 8 張表、`orders.puuid` UNIQUE、`addresses.uid` / `orders.cuid` / `orders.duid` 外鍵、`REVOKE ALL`、登入限流 15 次／15 分鐘、Session 8 小時、密碼 12–256 字元、`deliveryway` 1/2/3。

---

## 8. 交付物清單與仍需人工補上

已產出：

- `report/EVIDENCE_SUMMARY.md`（本文件）
- `report/FINAL_REPORT.md`（英文最終版，已做扣程式碼區塊字數驗證）
- `report/diagrams/01-use-case.puml`
- `report/diagrams/02-erd.puml`
- `report/diagrams/03-order-state-machine.puml`
- `report/diagrams/04-assign-order-sequence.puml`
- `report/diagrams/05-architecture.puml`
- `report/diagrams/rendered/*.png`（PlantUML 1.2025.10，200 dpi，5 張）

仍需人工補上：

1. Group 40 全體組員姓名與 Student ID（`FINAL_REPORT.md` 已保留指定 placeholder）。
2. 真實介面截圖（登入、訂單列表、新增訂單 drawer、司機配送、管理員送貨員名單）；本輪沒有啟動需要 `.env` 的正式站，也沒有讀取憑證。
3. 如要在報告中引用真實 PostgreSQL 整合結果，需在**本機**啟動 PostgreSQL、建立 `lms_orders_test_report` 後執行第 4 節指令；本輪明確未執行。
4. 如要提交 `format:check` 通過的證據，需由團隊決定加 `.gitattributes`（`* text=auto eol=lf`）或 Prettier `"endOfLine": "auto"`，再統一重跑；本輪沒有修改任何業務檔案。
5. README 頂部舊警告與 Supabase 實際 schema 狀態，需由專案負責人確認。

---

## 9. Final report word-count check (code blocks excluded)

One-off Node.js command:

```js
const fs = require('fs');
const raw = fs.readFileSync('report/FINAL_REPORT.md', 'utf8');
const fenced = raw.match(/```[\s\S]*?```/g) || [];
const withoutCode = raw.replace(/```[\s\S]*?```/g, ' ');
const words = withoutCode.trim().split(/\s+/).filter(Boolean).length;
console.log(JSON.stringify({ codeBlocks: fenced.length, words }, null, 2));
```

Actual output:

```json
{
  "codeBlocks": 2,
  "words": 889
}
```

- Method: remove both fenced code blocks with the regex above, then split the remaining text on whitespace.
- Hard limit 1,000: pass.
- 920-word trim threshold: not triggered (889).
- Target band 750-900: pass (889).
