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
如果你要做事 想修改代碼 請先fork一個分支 在自己分支修改後提出 PR(Pull Request) 後通知我 我會合併    
請不要直接修改主倉庫    
```
# Quick start
```sh
git clone https://github.com/Friedrice3/Logistics-Management-System-.git
cd Logistics-Management-System
npm install
cp .env.example .env
[填寫.env文件 內容找我]
[複製數據庫證書到文件夾內 依舊找我]
npm start
```

下面的部分由ai生成 只是for看效果用 我不排除會有大改動（包括網站流程）   

# Logistics Management System — Supabase direct connection

已實作電郵／密碼登入、資料庫 Session、重新整理保持登入及登出。訂單 API 尚未接入，登入後顯示空工作台。原有前端示範保存在 demo-app.js，不會由伺服器公開。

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

自動執行 schema.sql，建立 lms.users / passwords / addresses / sessions，以及第一個 Admin（角色 3）。已有 Admin 不會覆寫原帳戶。成功後可移除 BOOTSTRAP_PASSWORD；再執行初始化前須重新設定。

這是自建登入，沒有使用 Supabase Auth。帳戶不在 Authentication Users 頁；Table Editor 選 lms schema，或 SQL Editor 查：

```sql
select uid, uname, email, permission_role from lms.users;
```

## 4. 啟動

```sh
npm test
npm start
```

開啟 http://localhost:3000，使用上述電郵／密碼登入。不要雙擊 main.html，也不要用 Live Server。

驗收：正確密碼可登入；錯誤密碼拒絕；重新整理仍登入；登出後重新整理不再登入。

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

- server.js：Express API 及靜態檔案白名單，不公開 .env 或後端檔案。
- db.js：pg Pool，Direct connection + TLS。
- auth.js：scrypt 雜湊及密碼驗證。
- schema.sql / setup.js：建表及初始 Admin。
- POST /api/login：email/password；GET /api/me：登入帳戶；POST /api/logout：撤銷 Session。

Session token 放在 HttpOnly / SameSite=Strict cookie；資料庫只存 token digest，8 小時到期。SQL 使用參數化查詢。初始化以 transaction 執行。

私有 lms schema 不透過 Data API 暴露。此階段用 Connect 提供的 postgres 角色供本機開發；部署前改為最小權限 DB role。應用程式的 Admin 與 postgres 資料庫角色是不同概念。

目前只綁定 127.0.0.1。本機 HTTP 使用 COOKIE_SECURE=false，正式 HTTPS 部署需設 true。單程序 IP 登入限流並非多節點方案。尚未提供註冊、忘記密碼、角色管理及訂單 API。

官方說明：https://supabase.com/docs/guides/database/connecting-to-postgres
