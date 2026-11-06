# Before read and use this repo
```
26/11/5 2348：請先不要進行任何更改 數據庫尚未更新新版
目前tech stack:     
backend : node.js (javascript)      
frontend : html + css
DB : supabase (postgresSQL);我知道文檔裡原來寫的是 oracle sql語法 ,我會找東西轉譯 不用擔心正常寫就行了      
現在有什麼？： 一個login ，資料存在了supabase   
怎麼連接？： 找我 'FriedRice3' 要證書和access url    
請 絕對  不要將 數據庫證書 和 .env 推上 GitHub 後果非常嚴重  
請 絕對  不要將 數據庫證書 和 .env 推上 GitHub 後果非常嚴重    
請 絕對  不要將 數據庫證書 和 .env 推上 GitHub 後果非常嚴重         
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

下面的部分由ai生成 只是for看效果用 我不排除會有大改動（包括網站流程）   

# Logistics Management System — lms2

已適配 `lms2` 資料庫，提供登入、客戶註冊、修改個人資料、修改密碼及管理員新增送貨員帳戶。訂單頁維持準備中，尚未接入訂單 API。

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
- 修改密碼須先驗證目前密碼，完成後撤銷該帳戶所有 Session，再重新登入。新密碼須為 12 至 256 字元。（後續新增忘記密碼功能）

所有角色可修改自己的登入名稱、姓氏、名字、電郵、電話及通訊地址，不能修改 UID 或角色。FName / fname 沿用為姓氏、最多 10 字；LName / lname 沿用為名字、最多 20 字。登入名稱 20 字、電郵 100 字、電話 18 字、通訊地址 100 字。

其餘資料表為 `addresses`、`packages`、`orders`。Phase 1 每張訂單對應一個包裹，尺寸以 mm 儲存。這次只適配帳戶功能。

舊 `lms` schema 保留，但網站和初始化腳本改用 `lms2`；切換前的 Cookie 和畫面快取不會被當作新版登入。

## 管理員送貨員名單

管理員登入後，從工作台開啟「送貨員名單」（`/drivers`）。名單顯示 UID、姓名與登入名稱、派件方式、目前接單數及可用狀態；可按「詳細資料」，以只讀表單查看完整聯絡資料、通訊地址、生日及帳戶建立日期。

按「新增送貨員」會在名單內開啟表單彈窗。填寫帳戶資料、選填生日及初始密碼；派件方式按《草稿-9》定義：1 步兵（預設）、2 電單車、3 私家車。初始密碼須為 12 至 256 字元，需再次確認。

建立成功會關閉彈窗、清空密碼並重新載入名單。管理員保留自己的登入，新送貨員可使用設定的登入名稱及初始密碼登入。

目前接單數由訂單即時計算：DUID 對應該送貨員，且 Status 為 2 assigned 或 3 out for delivery。少於 10 單為「可用」，10 單或以上為「已滿額」。1 create 與 4 delivered 不計入；此處顯示查詢當下的容量，指派訂單 API 尚未實作。

`GET /api/admin/drivers` 與 `POST /api/admin/drivers` 均逐次驗證 Session 及 Admin 身分；Customer、Driver 和未登入請求不可讀取名單或建立帳戶。後端固定建立 Staff／Driver，不接受前端指定 UID 或角色。UID 由資料庫產生 S 前綴，Staff 與 Password 同一交易建立，密碼使用 scrypt 雜湊；沿用跨角色名稱及電郵唯一性限制。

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

`db:init` 在 `lms2` 不存在時執行 `database/schema.sql` 建立八張表；schema 已存在時直接使用現有表。已有 Admin 時不改帳戶及密碼；首次建立 Admin 才需要設定 `BOOTSTRAP_EMAIL` 及 `BOOTSTRAP_PASSWORD`。預設新管理員登入名稱是 Admin。

本機由舊版複製過來的管理員沿用原有登入名稱和密碼，UID 由新資料庫自動產生。其他舊帳戶不會自動搬入。初始化不會重設或清除舊 schema。

可以在 SQL Editor 或 PostgreSQL CLI 查管理員；勿查出或分享 `pwd`：

```sql
SELECT uid, aname, email FROM lms2.admins;
```

## 程式結構與修改入口

```text
public/
  pages/       login.html、register.html、orders.html、profile.html、password.html、drivers.html
  js/          各頁同名 JS
    shared/    api.js（請求）、workspace.js（Session、側欄、登出）
  css/         base.css、auth.css、workspace.css
src/
  server.js       啟動 HTTP 與資料庫連線
  application.js  API、Session 驗證及錯誤回應
  users.js        三種帳戶的查詢、註冊、個人資料與密碼
  auth.js         密碼雜湊與 token digest
  db.js           PostgreSQL Pool 與 TLS 設定
database/      schema.sql（lms2 定義，由初始化腳本包在交易內執行）
scripts/       setup.js、initialize.js
tests/         不連 Supabase 的基本自動檢查
certs/         本機憑證，不提交
```

前端請求集中於 `public/js/shared/api.js`；頁面沿用 `/login`、`/register`、`/orders`、`/profile`、`/password`。每個頁面只放自己的內容，沒有更換前端框架。

切頁沿用分頁內的用戶顯示快取以避免登入檢查畫面閃動；快取不含密碼或 Session token。每個受保護的 API 都會在後端驗證 Cookie、Session 到期時間和帳戶是否仍存在。

- `POST /api/login`：登入名稱及密碼。
- `POST /api/register`：註冊客戶。
- `GET /api/admin/drivers`：管理員讀取送貨員名單及目前接單數。
- `POST /api/admin/drivers`：管理員建立送貨員帳戶。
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

目前服務只綁定 127.0.0.1，本機 HTTP 使用 `COOKIE_SECURE=false`。    
服務尚未提供忘記密碼、管理員建立其他類型帳戶、角色管理和訂單 API。
