# 本機代理與 oneM2M 部署前置條件

## 代理規劃

本機開發使用獨立設定。僅接受明確填入的 http://127.0.0.1:<port> origin，驗證無帳密、附加路徑、查詢或 fragment。上游禁止重新導向，前端維持同源 /backend。固定轉送 GET /api/parking、GET /api/fees、GET /api/parking/events，阻擋其他方法及路徑，保留 SSE 串流和斷線清理。固定 loopback 綁定，保留 Host 檢查。現行正式設定維持 HTTPS 與憑證驗證。這份規劃尚未新增 HTTP 代理入口。

## 組員需提供

1. CSE 產品與版本、IN-CSE／MN-CSE 拓撲及跨節點註冊步驟。
2. AE、ParkingData／FeeData Container、CIN 保留及存取權限的初始化方式。現有程式的跨 CSE 路徑仍假定既有資源名稱。
3. Subscription 建立條件、驗證回呼與網路可達性。回呼須從 CSE 主機驗證。
4. 測試用 CSE 與資料種子，或經授權的 parking_mapping.json 及 SOA／TDX 配對再生流程。
5. Python 版本及確定依賴、唯讀啟動方式、排程開關和兩個寫入端點的存取政策。
6. 正式 refresh 契約、CIN 回讀、兩類通知及 SSE 重連的聯合驗收方式。

同機部署可在完成上述設定後移除 ngrok。未完成前使用前端獨立 Mock。請勿將 .env.example 填完後提交。
