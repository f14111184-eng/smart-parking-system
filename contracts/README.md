# API 契約盤點

- GET /api/parking 回傳 ParkingData 1.0。合成例見 ../frontend/tests/fixtures/parking.json。
- GET /api/fees 回傳 fee-snapshot-0.1-draft。合成例見 ../frontend/tests/fixtures/fees.json，JSON Schema 見 ../backend/schemas/。
- GET /api/parking/events 的 SSE 可承載 connected、parking_updated、fee_updated。兩種更新對應固定的 GET 路徑。後端另提供 /api/fees/events，現行前端共用停車事件串流。
- POST /api/parking/refresh 後端回傳 refresh_status、message、cin、data。現行前端驗證頂層 ParkingData，兩端需另行定版。本候選未修改此契約。
- POST /api/notifications 供 CSE 呼叫，前端代理不轉送。
