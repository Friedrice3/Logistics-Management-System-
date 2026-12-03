# 路線計算模組

從本機 `map-tool` 的核心模組移入，接入 LMS 的登入及訂單流程。原工具仍獨立保留。

- `config.mjs`：地址服務、OSRM、快取及最多 10 站設定。
- `lib/geocode.mjs`：香港政府 ALS 地址定位，無結果時使用 Nominatim；後者的請求依序限速。
- `lib/osrm.mjs`：道路時間／距離矩陣與路線 GeoJSON。
- `lib/optimize.mjs`：Held–Karp 排序。
- `lib/planner.mjs`：整理站點、排序、路線及中文行車指示。

LMS 新增 `options.returnToStart: false`：使用虛擬終點（各站到終點成本為 0）求出最後一站不限的排序，向 OSRM 取得幾何時移除此虛擬終點。`true` 則返回出發點。

`../delivery-routes.js` 檢查送貨員身分、讀取自己的配送中訂單，以資料庫地址建立計算輸入，計算後再次檢查訂單。規劃 API 不修改訂單或地址；送達沿用原有 `/api/orders/:id/deliver`。

目前使用行車 profile，無即時交通、步行／電單車專屬限制或停靠服務時間。距離目標使用 OSRM 最快路徑矩陣的距離，並非保證整個道路網絡的絕對最短距離。公開 OSRM 服務用於這次原型，可透過 `ROUTING_OSRM_URL` 換成自架服務。

前端使用本地安裝的 Leaflet 1.9.4、Esri World Street Map 圖磚及 Esri／資料提供者署名。只有地圖頁的 CSP 允許該圖磚來源。沒有新增資料表或在瀏覽器儲存登入憑證；路線只保留在當前頁面記憶體，重新整理後以訂單狀態重新規劃。
