# Before read and use this repo

```
目前tech stack:
backend : node.js (javascript)
frontend : html + css
DB : supabase (postgresSQL);我知道文檔裡原來寫的是 oracle sql語法 ,我會找東西轉譯 不用擔心正常寫就行了
現在有什麼？： 一個login ，資料存在了supabase
怎麼連接？： 找我 'FriedRice3' 要證書和access url
請 絕對  不要將 數據庫證書 和 .env 推上 GitHub 後果非常嚴重
請 絕對  不要將 數據庫證書 和 .env 推上 GitHub 後果非常嚴重
請 絕對  不要將 數據庫證書 和 .env 推上 GitHub 後果非常嚴重
請 絕對  不要將 任何資料庫 URI、Supabase Project URL/Ref、Pooler Host、API Key 或密碼寫入任何 .md 文件或報告
如果你要做事 想修改代碼 請先fork一個分支 在自己分支修改後提出 PR(Pull Request) 後通知我 我會合併
請不要直接修改主倉庫
```

# Quick start

```sh
git clone https://github.com/Friedrice3/Logistics-Management-System-.git
cd Logistics-Management-System
npm install
cp .env.example .env
[填寫.env文件 內容找我 或進入supabase後自行下載]
[建立 certs/ 並放入數據庫證書；填好 DATABASE_CA_PATH，內容找我 或進入supabase後自行下載]
npm start
```

數據庫 cert在supabase點進testserver後點左邊菜單database，再點setting，有一個SSL configuration ，下載證書放到certs文件夾裡  
database_ca_path就填這個certs的路徑  
url在project overview，testserver字樣下面有一個網址 旁邊有個copy，點copy之後再點gēt connect,再direct connect string，往下滾第一個connect string就是，記得替換密碼（密碼還是得找我）port也是填下面顯示那個

下面的部分由ai生成 只是for看效果用 我不排除會有大改動（包括網站流程）

# Logistics Management System — lms2

適配 supabase的 `lms2` 資料庫，提供登入、客戶註冊、個人資料與密碼修改、管理員送貨員名單，以及三種角色分別的訂單管理。

## 帳戶與資料表

- Customer → `lms2.customers`，登入名稱欄位 `uname`，UID 前綴 `C`。
- Driver → `lms2.staff`，登入名稱欄位 `sname`，UID 前綴 `S`。
- Admin → `lms2.admins`，登入名稱欄位 `aname`，UID 前綴 `A`。
- PostgreSQL 自動產生前綴和流水號；程式新增帳戶時不自行計算 UID。流水號可能因交易回滾而跳號。
- 資料表已經不再存 PermissionRole。後端直接按查到的帳戶表識別角色，API 仍回傳 1 Customer、2 Driver、3 Admin，供現有頁面顯示。
- 登入使用登入名稱及密碼，名稱不分大小寫；電郵和 UID 不作登入名稱。三種角色之間也不可使用重複的登入名稱或電郵。
- 公開註冊只會新增 Customer。
- 密碼存於 `lms2.passwords.pwd`，使用 scrypt 與隨機 salt；`version` 記錄改密碼時間。
- 帳戶與密碼同一交易新增。帳戶的 UID 外鍵延後至 COMMIT 檢查，確保兩筆一同成功或一同回滾。
- Session 使用 `lms2.sessions` 的 `tokenhash`、`uid`、`expiretime`。瀏覽器持有 HttpOnly / SameSite=Strict Cookie，資料庫只存 token 的 SHA-256 digest；token目前默認有效期 8 小時。
- 每個帳戶只保留一個 Session。新登入成功後會替換同一 UID 的 Session，舊瀏覽器下一次呼叫受保護的 API 時須重新登入。
- 修改密碼須先驗證目前密碼，完成後撤銷該帳戶所有 Session，再重新登入。新密碼須為 12 至 256 字元。（後續新增忘記密碼功能）

所有角色可修改自己的登入名稱、姓氏、名字、電郵、電話及通訊地址，不能修改 UID 或角色。FName / fname 沿用為姓氏、最多 10 字；LName / lname 沿用為名字、最多 20 字。登入名稱 20 字、電郵 100 字、電話 18 字、通訊地址 100 字。

訂單使用 `addresses`、`packages`、`orders` 三張既有資料表。Phase 1 每張訂單對應一個包裹；尺寸以 cm 輸入及顯示（最多三位小數），以 mm 儲存（兩位小數），以整數換算避免浮點誤差。

舊 `lms` schema 保留，但網站和初始化腳本改用 `lms2`；切換前的 Cookie 和畫面快取不會被當作新版登入。

## 管理員送貨員名單

管理員登入後，從工作台開啟「送貨員名單」（`/drivers`）。名單顯示 UID、姓名與登入名稱、派件方式、目前接單數及可用狀態；可按「詳細資料」，以只讀表單查看完整聯絡資料、通訊地址、生日及帳戶建立日期。

按「新增送貨員」會在名單內開啟表單彈窗。填寫帳戶資料、選填生日及初始密碼；派件方式按《草稿-9》定義：1 步兵（預設）、2 電單車、3 私家車。初始密碼須為 12 至 256 字元，需再次確認。

建立成功會關閉彈窗、清空密碼並重新載入名單。管理員保留自己的登入，新送貨員可使用設定的登入名稱及初始密碼登入。

目前接單數由訂單即時計算：DUID 對應該送貨員，且 Status 為 2 assigned 或 3 out for delivery。少於 10 單為「可用」，10 單或以上為「已滿額」。1 create 與 4 delivered 不計入；指派 API 會在交易內鎖定該送貨員並重新檢查容量，避免同時派單超過 10 張。

`GET /api/admin/drivers` 與 `POST /api/admin/drivers` 均逐次驗證 Session 及 Admin 身分；Customer、Driver 和未登入請求不可讀取名單或建立帳戶。後端固定建立 Staff／Driver，不接受前端指定 UID 或角色。UID 由資料庫產生 S 前綴，Staff 與 Password 同一交易建立，密碼使用 scrypt 雜湊；沿用跨角色名稱及電郵唯一性限制。

## 訂單管理

三種角色登入後使用 `/orders`：

- Admin：查看全部訂單，按單號、客戶 UID、送貨員 UID 或狀態搜尋。面板右上方的「新增訂單」會開啟表單彈窗。
- Customer：只可查看及搜尋自己的訂單，搜尋條件為單號或狀態；可查看完整訂單詳細資料。
- Driver：只可查看及操作指派給自己的訂單。收件資訊只回傳單號、地址、Customer.FName 姓氏及 Address.TEL 數字尾四位；另回傳狀態供配送操作使用。完整姓名、電話、包裹等資料不會傳給司機端。

新增時先查找現有客戶（UID 或登入名稱），再選該客戶已存地址，或輸入新收件地址。新地址會存入該客戶的地址資料，後續訂單可重用；選已存地址時只讀，不修改原地址。包裹類型為普通／生鮮；重量範圍 0.01–999.99 kg，尺寸範圍 0.001–999.999 cm。一張地址、一個包裹與訂單在同一交易中建立，失敗一同回滾。

流程固定為：

```text
正常流程：
1 CREATE → 2 ASSIGNED → 3 OUT_FOR_DELIVERY → 4 DELIVERED

異常／退件：
1/2/3（Admin）或自己的 2/3（Driver）→ 5 DAMAGED_RETURN
4 DELIVERED（Customer）→ 6 RETURN_REQUESTED
5/6（Admin confirm_return）→ 7 RETURNED
6（Admin reject_return）→ 4 DELIVERED（保留 delivered_at）
```

建立後固定為 CREATE，未指派送貨員。Admin 可稍後按「指派送貨員」，從未完成訂單少於 10 張的送貨員中選擇。Driver 依序按「開始配送」、「確認送達」；不能跳步、重複推進或修改別人的訂單。確認送達時會寫入 `delivered_at`。完成後即不佔用接單名額，所有角色均可查閱自己有權查看的已完成訂單。

### 訂單異常與退件

異常／退件狀態沿用同一張訂單表：

- `5` DAMAGED_RETURN（包裹損壞準備退貨）：Admin 可將狀態 1/2/3 的訂單標記損壞；Driver 只可回報指派給自己且狀態為 2/3 的訂單。原因必填 1–300 字。
- `6` RETURN_REQUESTED（客戶申請退件）：Customer 只可為自己的狀態 4 訂單申請。送達後 7 天內可無理由申請，原因選填，未填時記錄為「7天無理由退件」；超過 7 天則須填寫 10–300 字詳細原因。
- `7` RETURNED（已退件）：Admin 可確認狀態 5/6 的退貨；備註選填最多 300 字。Admin 亦可拒絕狀態 6 的退件，訂單會回到狀態 4，`delivered_at` 不會被覆寫，拒絕原因必填 1–300 字。

7 天界線以資料庫的 `now()` 與 `COALESCE(delivered_at, up_date, cdate)` 比較。司機接單容量仍只計算狀態 2/3，因此狀態 2/3 轉為 5 後會即時釋放名額。詳細資料彈窗會顯示送達時間、異常／退件原因、管理員備註及安全處理人名稱；只有 Admin 的回應包含處理人 UID，Customer 不會收到 `exceptionBy`。第四個「異常歷程」分頁會讀取 `GET /api/orders/:id`，按時間新到舊顯示每次回報、申請及審核。

每次損壞回報、退件申請、確認退貨及拒絕退件，都會在同一個交易內更新訂單並寫入 `lms2.order_events`；較舊的原因、備註與處理人不會被覆蓋。`exception_by` 參照 `lms2.passwords(uid)`，狀態 5/6 必須有非空原因，待處理訂單另有部分索引。

現有資料庫須先執行 `npm run db:order-exceptions:up`（等於套用 `database/migrations/003-order-exceptions.up.sql`），再執行 `npm run db:order-exception-audit:up`（等於套用 `database/migrations/004-order-exception-audit.up.sql`）。回滾 004 使用 `npm run db:order-exception-audit:down`；回滾 003 使用 `npm run db:order-exceptions:down`。回滾 003 前須先將狀態 5–7 的訂單處理回 1–4，否則舊約束無法套用，整個 migration 會自動回滾。全新 `npm run db:init` 會直接建立包含上述結構的 schema。

本次不新增取消、改派、修改訂單或獨立地址簿管理功能。

搜尋使用完整單號／UID 比對，狀態以選單選擇；每頁 20 張。切回頁面時會重新讀取訂單，也可按「重新整理」。詳細資料使用只讀表單彈窗。窄螢幕將訂單表格排成含欄位名稱的卡片。

訂單列表、詳細資料及指派選單以送貨員姓名顯示：Admin 為 FName＋LName 全名；Customer 只顯示 FName 姓氏，API 不回傳送貨員登入名稱、名字或 UID。

## 本機啟動

需要 Node.js 22+。首次下載專案：

```sh
npm install
cp .env.example .env
```

在 `.env` 填寫 `DATABASE_URL`、`DATABASE_CA_PATH` 和網頁使用的 `PORT`。資料庫的連線埠位於 DATABASE_URL 中；PORT 是 Node.js 網頁服務的連線埠，例如 3001。

資料庫連線資料與憑證請向專案負責人取得，勿加入 Git。TLS 憑證驗證保持開啟。這是自建登入，沒有使用 Supabase Auth，帳戶不在 Authentication Users 頁。

```sh
npm run db:init
npm start
```

開啟終端顯示的網址，例如 `http://localhost:3001/login`。不要直接打開 HTML 或使用 Live Server。

`db:init` 在 `lms2` 不存在時執行 `database/schema.sql` 建立九張表；schema 已存在時直接使用現有表。已有 Admin 時不改帳戶及密碼；首次建立 Admin 才需要設定 `BOOTSTRAP_EMAIL` 及 `BOOTSTRAP_PASSWORD`。預設新管理員登入名稱是 Admin。

本機由舊版複製過來的管理員沿用原有登入名稱和密碼，UID 由新資料庫自動產生。其他舊帳戶不會自動搬入。初始化不會重設或清除舊 schema。

可以在 SQL Editor 或 PostgreSQL CLI 查管理員；勿查出或分享 `pwd`：

```sql
SELECT uid, aname, email FROM lms2.admins;
```

## 程式結構與修改入口

```text
public/
  pages/       login.html、register.html、forgot-password.html、reset-password.html、orders.html、routes.html、profile.html、password.html、drivers.html
  js/          各頁同名 JS
    shared/    api.js（請求）、workspace.js（Session、側欄、登出）、drawers.js（抽屜與分頁）
    orders/    forms.js（新增、指派與異常彈窗）、view.js（列表、詳細資料與異常歷程）
    routes/    location.js、map.js、view.js（送貨員配送路線）
  css/         base.css、auth.css、workspace.css、drawers.css、orders.css、routes.css
src/
  server.js          啟動 HTTP、環境與資料庫結構檢查、優雅關閉
  application.js     API、Session 驗證、限流及錯誤回應
  rate-limit.js      固定視窗與上限保護的記憶體限流器
  users.js           三種帳戶的查詢、註冊、個人資料與密碼
  password-reset.js  忘記密碼與重設密碼流程
  mailer.js          SMTP 郵件寄送設定
  order-routes.js    訂單 API 路由與角色驗證
  orders.js          訂單查詢、交易建立、派單、狀態推進與異常審計
  order-validation.js 欄位限制、搜尋條件、異常原因與 cm/mm 換算
  delivery-routes.js 送貨員路線規劃 API
  routing/           路線規劃與地理編碼模組
  auth.js            密碼雜湊與 token digest
  db.js              PostgreSQL Pool 與 TLS 設定
database/      schema.sql（lms2 定義）及 migrations/（現有資料庫升級 SQL）
scripts/       setup.js、initialize.js、migrate-*.js
tests/         不連 Supabase 的自動檢查與防洩漏測試
certs/         本機憑證，不提交
```

前端請求集中於 `public/js/shared/api.js`；頁面沿用 `/login`、`/register`、`/orders`、`/profile`、`/password`。每個頁面只放自己的內容，沒有更換前端框架。

切頁沿用分頁內的用戶顯示快取以避免登入檢查畫面閃動；快取不含密碼或 Session token。每個受保護的 API 都會在後端驗證 Cookie、Session 到期時間和帳戶是否仍存在。

- `GET /healthz`：輕量健康檢查（回傳 `{ ok: true }`）。
- `POST /api/login`：登入名稱及密碼。
- `POST /api/register`：註冊客戶（受獨立固定視窗限流保護）。
- `POST /api/forgot-password`、`POST /api/reset-password/verify`、`POST /api/reset-password`：郵件重設密碼（token 經 JSON body 驗證，不經 API GET query 傳遞）。
- `GET /api/admin/drivers`：管理員讀取送貨員名單及目前接單數。
- `POST /api/admin/drivers`：管理員建立送貨員帳戶。
- `GET /api/orders`：依登入角色篩選的訂單列表；接受 `field`、`q`、`page`。Admin 另取得全站 `exceptionCounts`，Driver 取得自己的 `driverCounts`。
- `GET /api/orders/:id`：Customer 讀取自己的訂單、Admin 讀取任何訂單，回傳 `order` 及新到舊的 `events`；Driver 一律 403。Customer 的回應不含 `exceptionBy`、`actorUid`。
- `POST /api/orders`：Admin 建立訂單；接受 `customerId`、`addressId` 或 `address`，以及 `package`。
- `GET /api/orders/customers?q=...`：Admin 查找客戶。
- `GET /api/orders/customers/:id/addresses`：Admin 載入指定客戶的已存地址。
- `GET /api/orders/available-drivers`：Admin 取得目前可用送貨員。
- `POST /api/orders/:id/assign`：Admin 指派；接受 `driverId`，不接受前端指定狀態。
- `POST /api/orders/:id/start`、`POST /api/orders/:id/deliver`：Driver 開始配送／確認送達。
- `POST /api/orders/:id/damage`：Driver（自己的狀態 2/3 訂單）或 Admin（狀態 1/2/3）回報包裹損壞；接受 `reason`。
- `POST /api/orders/:id/return-request`：Customer 為自己的已送達訂單申請退件；接受選填 `reason`，超過 7 天時須 10–300 字。
- `POST /api/orders/:id/resolve-exception`：Admin 確認退貨或拒絕退件；接受 `action`（`confirm_return`／`reject_return`）及 `note`。
- `GET /api/me`：目前帳戶。
- `POST /api/me/profile`：修改自己的個人資料。
- `POST /api/me/password`：修改自己的密碼，撤銷所有 Session。
- `POST /api/logout`：撤銷目前 Session。

SQL 參數使用參數化查詢；個人資料更新的目標表由後端固定角色對照選擇，不接受瀏覽器指定資料表或身份。`lms2` 不向 anon / authenticated 開放資料表存取。

基本檢查：

```sh
npm test
npm run format:check
```

預設監聽 `HOST=127.0.0.1`，本機 HTTP 使用 `COOKIE_SECURE=false`；部署於反向代理後方時可設定 `HOST`、`COOKIE_SECURE=true` 與 `TRUST_PROXY`。

服務尚未提供管理員建立其他類型帳戶、角色管理及簽收照片上傳。

訂單整合測試另放在 `tests/integration/orders.test.js`。只可指定獨立本機測試資料庫（名稱須以 `lms_orders_test_` 開頭），測試自行建立 schema；不可使用已有的專案資料庫，也不讀取 `.env`：

```sh
LMS_TEST_DATABASE_URL='postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/lms_orders_test_example' \
  node --test tests/integration/orders.test.js
```

本機 PostgreSQL 測試帳戶需要能建立 schema，且有 `anon`／`authenticated` 角色供現有建表 SQL 撤銷權限。測試涵蓋三角色權限、地址歸屬、完整狀態流程、尺寸換算、交易回滾、9 張訂單時同時派單只能再成功 1 張，以及損壞回報、7 天退件規則、Emoji code point 字數界線、拒絕退件保留 `delivered_at`、司機名額釋放、`order_events` 歷程保留與詳情 API 的 UID 隱私。

## 郵件重設密碼

現有資料庫先執行 `npm run db:password-reset:up`，為 `lms2.passwords` 加入兩個可空欄位 `reset_token_hash` 和 `reset_expires_at`。

在本機 `.env` 設定 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASS` 和 `APP_BASE_URL`，欄位範本見 `.env.example`。Gmail SMTP 使用 `smtp.gmail.com`、465 埠及應用程式密碼。`APP_BASE_URL` 填寫實際運行的網站網址，上線時使用 HTTPS。

登入頁的「忘記密碼？」會前往 `/forgot-password`。重設郵件寄到帳戶資料中的電郵，Customer、Driver 和 Admin 共用此功能。連結有效 15 分鐘，同帳戶 60 秒內的重複申請會共用已有連結，每個來源 IP 每 15 分鐘最多接受 5 次申請。

成功重設後，原有 Session 失效，使用者需重新登入。更改個人資料或使用已登入的改密功能，也會清除待用的重設連結。

資料庫回滾指令為 `npm run db:password-reset:down`。先停止網站服務，再撤回資料庫欄位及切回舊版程式。這會撤回密碼重設功能，已完成的帳戶改密操作需另外處理。


## 送貨員配送路線（預覽）

送貨員在訂單管理接取訂單後，可按「規劃配送路線」或側邊欄「配送路線」。選擇出發點及本次訂單，即可計算建議順序、道路路線、里程及預計行車時間。可用地址查詢、目前位置或地圖點選設定起點，也可修正本次路線使用的收件位置。確認送達會更新原本的訂單狀態。

使用原本 `npm start`，不需要另外啟動 map-tool，也不需要更改資料庫。支援最後一站結束或返回起點；目前是行車路線，沒有即時交通、步行／電單車專屬規則或客戶追蹤功能。重新整理頁面後，依剩餘配送中訂單重新規劃。模組說明見 `src/routing/README.md`。
