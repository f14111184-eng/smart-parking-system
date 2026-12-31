# API 契約盤點

- GET /api/parking 回傳 ParkingData 1.0。合成例見 ../frontend/tests/fixtures/parking.json。
- GET /api/fees 回傳 fee-snapshot-0.1-draft。合成例見 ../frontend/tests/fixtures/fees.json，JSON Schema 見 ../backend/schemas/。
- GET /api/parking/events 的 SSE 可承載 connected、parking_updated、fee_updated。兩種更新對應固定的 GET 路徑。後端另提供 /api/fees/events，現行前端共用停車事件串流。
- POST /api/parking/refresh 成功回應為 `{ refresh_status: "success", message, cin, data }`，其中 `data` 為 ParkingData 1.0。App 驗證狀態與內層快照，再用獨立 GET 讀取狀態。過渡期間也接受直接回傳有效 ParkingData 的舊版。失敗狀態或無效快照不會觸發第二次 GET。唯讀後端及 loopback Proxy 禁止刷新。
- POST /api/notifications 供 CSE 呼叫，前端代理不轉送。

## 時間與驗收

- ParkingData 的 `availability_source_update_time` 與 `source_update_time` 供前端判定車位時效。`generated_at`、瀏覽器 GET 完成時間及 SSE 到達時間用途各異。GET 只回傳 CIN 內容，未附 CIN 的建立時間。
- FeeData 的有效性依適用規則、停車期間及原文判定。車位的新鮮度不會改變費率資格。
- 隔離測試驗到 ParkingData、FeeData、Notification 與兩種 SSE 更新。正式跨 CSE 通知鏈與實際更新仍列於[最終驗收矩陣](../docs/APP-18-FINAL-VERIFY.md)。
