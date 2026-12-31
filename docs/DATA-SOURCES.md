# 資料來源與車位時效

## 公開與授權注意事項

- 臺南市交通局的民營、公有免費、公有收費及即時剩餘車位資料集，在資料集詮釋資料中列為「政府資料開放授權條款第一版」。該條款允許不限目的、地域及時間的重製、散布、公開傳輸、編輯與改作，並允許再授權，但資料集公開使用時仍須依附加顯名聲明標示資料提供機關及資料集名稱與版本。
- 對應資料集：
  - [臺南市民營停車場](https://data.tainan.gov.tw/DataSet/Detail/aa47df88-d6a1-4322-be41-a064b5d941c9)
  - [臺南市公有免費停車場](https://data.tainan.gov.tw/DataSet/Detail/6bc6a6ed-8e05-46fc-b727-8f7a7be8f1e5)
  - [臺南市公有收費停車場](https://data.tainan.gov.tw/DataSet/Detail/b88ed973-aef0-40ce-a5bf-e3845e4503c3)
  - [臺南市停車場即時剩餘車位資訊](https://data.tainan.gov.tw/DataSet/Detail/279b497b-43a3-408b-abe6-78da179eadad)
- 通用條款：[政府資料開放授權條款第一版](https://data.gov.tw/license)。顯名至少應包含提供機關、資料集名稱／版本、取得或展示日期及授權條款連結。
- TDX 平臺資料依[交通部運輸資料流通服務平臺資料授權利用條款](https://tdx.transportdata.tw/term)區分免審核與需審核資料。免審核資料可重製、散布、公開傳輸、編輯、改作及再授權；公開或加值衍生物仍須標示「交通部運輸資料流通服務平臺」或資料來源單位。需審核資料必須依來源單位規定取得授權。
- 本專案使用 [TDX 基礎會員](https://tdx.transportdata.tw/pricing)，目前為 0 元／月、3 虛擬點數／月及 5 次／分／金鑰。免費方案僅說明 API 使用及呼叫費用，不代表所有資料均為免審核、可公開散布或可用於商品化。
- 實際停車資料是否為免審核、需審核或套用個別來源限制，應以資料集詮釋資料及當時有效的 TDX 條款為準；正式公開前應保存專案方案、資料集授權分類及取得日期。
- 本專案不得提交 TDX Client Secret、Access Token 或 oneM2M Origin。公開前應確認實際使用的 TDX 資料分類、會員方案及任何資料集個別限制。
- 地圖圖磚與資料來自 OpenStreetMap；瀏覽頁面應保留其署名。OpenStreetMap 資料依 ODbL，衍生資料庫再次散布時需遵守 [ODbL](https://opendatacommons.org/licenses/odbl/)；完整說明見 [OpenStreetMap copyright](https://www.openstreetmap.org/copyright)。
- 本文件確認資料及平台條款，不代表專案自有程式、後端實作或聯合開發成果已取得公開授權。正式公開前仍須由權利人決定專案 License。

## 使用方式

- **即時停車資訊**為預設模式。依 [README](../README.md#api-integration) 啟動正式 HTTPS 代理或同機 loopback 代理，開啟 `http://127.0.0.1:5191/`。頁面從同源 `/backend` 取得資料及串流。
- **展示模式**使用 Mock API。以 5173 啟動 Vite、以 8001 啟動 `node scripts/mock-sse-demo.mjs`，再選「展示模式」或使用 `?source=mock`。在 Mock 終端輸入 `full` 可看到模擬滿位及重新排名。
- 正式 API 首次失敗時顯示新版歷史備援與快照時間，車位僅供展示。如果先前已成功取得正式資料，保留上次有效快照並繼續計算時效。正式 API 失敗不會轉入 Mock。
- 開發用途可用 `?source=sample` 或 `?source=legacy`。舊版 `?snapshot=legacy` 仍可用。靜態部署需由同源伺服器提供 `/backend`，一般 Vite 開發入口未設定代理時顯示設定提示與歷史備援。

## 時間與狀態

| 欄位 | 意義 |
| --- | --- |
| API 結果 | 表示 GET 是否成功取得並驗證快照。HTTP 200 本身不代表時效內。 |
| SSE 狀態 | 表示更新通道連線、中斷或重新連線。斷線不會立即使現有資料過期，連線成功也不會重設資料年齡。 |
| TDX 車位來源時間 | 正式模式以 API 批次來源時間判定。批次時間可驗證且有場站來源時間時，沿用既有逐場比較規則，以較舊的有效時間為準。格式不明或未確認的時間顯示未知。 |
| oneM2M CIN 建立時間 | 目前 ParkingData GET 只提供 CIN 的內容，未提供 CIN 建立時間。畫面標示未提供，不用快照生成或前端取得時間代替。 |
| 前端最後成功取得時間 | 僅表示瀏覽器成功取得並驗證資料的時間。 |
| FeeData 有效性 | 依費率規則、原文與使用者的停車期間獨立判定。 |

沿用既有門檻：300 秒以內為時效內，超過 300 至 600 秒為接近過期，超過 600 秒為已過期。正式車位時間未知或已過期時不參與即時推薦。全數過期會直接顯示無法推薦的原因。導航仍以場站自身座標開啟 Google Maps。

## 介面對照

- [調整前的來源選單](screenshots/source-before.png)
- [調整後的正式資料與來源切換](screenshots/source-after.png)
- [正式 API 失敗時的歷史備援](screenshots/source-fallback.png)
- [SSE 連線但正式車位過期](screenshots/source-stale.png)

## 驗證範圍

以 Windows Edge、隔離的同源 Proxy 及合成 API 驗證。正式模式頁面先取得六筆時效內資料，之後使用相同介面驗證 HTTP 200／SSE 已連線但 TDX 時間超過門檻、SSE 中斷但車位仍有效、HTTP 404／500／逾時、歷史備援及重新取得後恢復。費率 API 在車位 API 失敗時仍可成功取得。切換到 Mock 後，模擬滿位事件會更新排名，導航連結仍使用各場站座標。這些案例未連線至正式 CSE。
