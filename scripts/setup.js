import { createDatabasePool } from '../src/db.js';
import { initializeDatabase } from './initialize.js';

let pool;

try {
  pool = createDatabasePool();
  const { adminCreated } = await initializeDatabase({
    database: pool,
    bootstrapEmail: process.env.BOOTSTRAP_EMAIL,
    bootstrapPassword: process.env.BOOTSTRAP_PASSWORD,
  });

  console.log(
    adminCreated
      ? '第一個 Admin 已建立。使用登入名稱 Admin 及設定的密碼登入。'
      : '資料表已確認；保留原有管理員帳戶及密碼。',
  );
} catch (error) {
  const hints = {
    ENOTFOUND: '無法解析資料庫主機名稱；請確認 DATABASE_URL，並檢查網絡及 IPv6 支援。',
    ENETUNREACH: '無法連到資料庫網絡；若網絡不支援 IPv6，可使用 Session pooler。',
    SELF_SIGNED_CERT_IN_CHAIN: '無法驗證憑證鏈；請下載 Supabase CA 並設定 DATABASE_CA_PATH。',
    '28P01': '資料庫帳戶或密碼不正確；請檢查連線字串及密碼的 URL 編碼。',
  };
  console.error('初始化失敗：', hints[error.code] || error.code || error.message);
  process.exitCode = 1;
} finally {
  if (pool) {
    await pool.end();
  }
}
