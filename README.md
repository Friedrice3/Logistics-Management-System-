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

# Logistics Management System — Supabase direct connection

已實作登入名稱／密碼登入、客戶註冊、修改個人資料及密碼，以及資料庫 Session、重新整理保持登入及登出。訂單管理尚未開放，不會以示範訂單或假數量填充畫面。

### 帳戶功能

- 登入名稱沿用 UName（uname，varchar(20)），不使用數字 UID 登入，且不分大小寫。
- 首次初始化的管理員登入名稱是 Admin；密碼仍使用當時的 BOOTSTRAP_PASSWORD。既有帳戶的登入名稱以資料庫 uname 為準。
- 電郵保留為聯絡資料，不作為登入憑證。
- 登入頁 /login 的「註冊客戶帳戶」開啟 /register；後端固定建立角色 1，不接受前端指定角色。
- 所有角色都可以修改自己的登入名稱、姓氏、名字、電郵、電話及通訊地址，不能修改 UID 或角色。
- 姓氏沿用原稿 FName / fname，名字沿用 LName / lname；未新增個人資料欄位。
- 修改密碼需要目前密碼；更新後所有裝置登出，再使用新密碼登入。新密碼須為 12–256 字元。
- 上線前執行 npm run db:init，為 uname 加入唯一索引。若原有資料重複，需先協調名稱，不會自動改名。

## 1. 安裝（Node.js 22+）

```sh
npm install
cp .env.example .env
```

## 2. 填入本機 .env

Supabase 項目 → Connect → Direct connection → 複製 URI，填入 DATABASE_URL。使用建立項目時的 Database password，並非 Supabase 網站密碼或 API key。

```env
DATABASE_URL=postgresql://postgres:YOUR_ENCODED_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres
BOOTSTRAP_EMAIL=your-email@example.com
BOOTSTRAP_PASSWORD=choose-your-own-password-at-least-12-chars
```

密碼包含 @、#、%、:、/ 等符號時，先 URL encode 密碼部分，不是整條 URI。不要把連線字串或密碼貼進前端、GitHub 或聊天。

Direct connection 通常需要 IPv6。若 ENETUNREACH，確認本機網絡支援 IPv6；否則可用 Connect 的 Session pooler URI，仍由 Node.js PostgreSQL driver 連接，但不是 Direct connection endpoint。

TLS 憑證鏈錯誤時，在 Supabase database SSL 設定下載 CA 憑證，設定 DATABASE_CA_PATH=/absolute/path/to/certificate.crt。程式保持 TLS 憑證驗證。

## 3. 初始化資料庫

```sh
npm run db:init
```

自動執行 database/schema.sql，建立 lms.users / passwords / addresses / sessions，以及第一個 Admin（角色 3）。已有 Admin 不會覆寫原帳戶；再次初始化時不需要 BOOTSTRAP_EMAIL / BOOTSTRAP_PASSWORD，成功後可將它們從 .env 移除。

這是自建登入，沒有使用 Supabase Auth。帳戶不在 Authentication Users 頁；Table Editor 選 lms schema，或 SQL Editor 查：

```sql
select uid, uname, email, permission_role from lms.users;
```

## 4. 啟動

```sh
npm test
npm start
```

開啟 http://localhost:3000/login，使用登入名稱及密碼登入。不要直接開啟 HTML，也不要用 Live Server。

驗收：正確密碼可登入；錯誤密碼拒絕；重新整理仍登入；登出後重新整理不再登入；服務無法連線時顯示錯誤。

## 程式風格

使用兩格縮排、單引號 JavaScript，並將畫面、API、啟動及初始化邏輯分開。修改後執行：

```sh
npm run format
npm run format:check
npm test
```

測試涵蓋 HTTP 登入／登出、Cookie、Session 撤銷及交易失敗、登入限流、初始化重跑等情境。HTTP 測試使用記憶體測試替身，不會連線或修改 Supabase。

## 草稿調整

| 原稿 | PostgreSQL |
| --- | --- |
| User | lms.users，避開關鍵字 |
| NUMBER(19) | bigint identity / 外鍵 |
| NUMBER(1) | smallint + CHECK |
| VARCHAR2 | varchar |
| RAW(16) | uuid |
| PWD VARCHAR2(64) | password_hash text，scrypt + 隨機 salt |
| VERSION DATE | changed_at timestamptz |
| ADREEN | address_en |

角色：1 Customer、2 Driver、3 Admin。FName / LName 保留為 fname / lname，欄位長度增至 50；新功能開始前應確認你們對 first/last name 的定義。Address 建表但目前沒有 UI。

## 結構

```text
public/
  pages/       login.html、register.html、orders.html、profile.html、password.html
  js/          各頁同名 JS
    shared/    api.js（請求）、workspace.js（登入檢查、側欄、登出）
  css/         base.css、auth.css、workspace.css
src/           server.js、application.js、auth.js、users.js、db.js
database/      schema.sql
scripts/       setup.js、initialize.js
tests/         現有的 *.test.js
certs/         本機 Supabase CA；不提交憑證
```

每個 HTML 只包含自己的頁面內容。側欄由 public/js/shared/workspace.js 共用；API 請求集中於 public/js/shared/api.js。

切頁會直接顯示畫面，不再顯示整頁登入檢查。登入回應中的用戶顯示資料暫存在本分頁的 sessionStorage；一分鐘內切頁重用，超過一分鐘則背景確認 /api/me，超過五分鐘未確認則重新載入帳戶欄位。快取不含密碼或 Session token，不能用來取得後端權限；所有需要登入的 API 仍由 Node.js 驗證 Cookie 與資料庫 Session。登出、修改密碼或登入過期時清掉快取。

網址：/login、/register、/orders、/profile、/password。舊的 /#register、/#orders、/#profile、/#security 連結會轉到對應頁面。

npm start、npm run db:init、npm test 和格式化指令保持不變。.env 留在根目錄，DATABASE_CA_PATH 使用 certs/ 下的路徑。

- POST /api/login：username/password；POST /api/register：建立客戶。
- GET /api/me：登入帳戶；POST /api/me/profile：修改自己的資料。
- POST /api/me/password：修改自己的密碼；POST /api/logout：撤銷 Session。

Session token 放在 HttpOnly / SameSite=Strict cookie；資料庫只存 token digest，8 小時到期。SQL 使用參數化查詢。初始化及登入時替換 Session 均以 transaction 執行；登入成功時一併清理過期 Session。登入限流只累計輸入／認證失敗，不累計成功登入及資料庫故障。

私有 lms schema 不透過 Data API 暴露。此階段用 Connect 提供的 postgres 角色供本機開發；部署前改為最小權限 DB role。應用程式的 Admin 與 postgres 資料庫角色是不同概念。

目前只綁定 127.0.0.1。本機 HTTP 使用 COOKIE_SECURE=false，正式 HTTPS 部署需設 true。單程序 IP 登入限流並非多節點方案。尚未提供忘記密碼、管理員建立帳戶、角色管理及訂單 API。

官方說明：https://supabase.com/docs/guides/database/connecting-to-postgres
