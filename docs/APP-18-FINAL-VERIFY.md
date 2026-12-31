# APP-18 最終整合驗收

**結論：發布候選版的前端與隔離整合通過。正式後端驗收仍為 BLOCKED。** 本次未發現需要修改功能程式的缺陷。

## 驗收矩陣

| 工作 | 狀態 | 證據或阻礙 |
| --- | --- | --- |
| Windows 原生乾淨安裝與建置 | PASS | Node 24.21.0／npm 11.19.0，獨立目錄執行 npm ci、TypeScript、470／470 測試（25 檔）及 Production Build。 |
| WSL 乾淨安裝與建置 | PASS | Node 22.23.3／npm 10.9.9，另一個獨立目錄執行相同流程，470／470 測試。 |
| 地圖、定位、Popup、桌面與手機版面 | PASS | Windows Edge 1280 × 900 與 390 × 844 模擬視窗。驗證地圖標記、頁內模擬定位、停止定位與 Popup 開關。手機為桌面瀏覽器模擬。 |
| 四種推薦偏好、權重降級及排名 | PASS | 四種偏好均可選；費率不足時實際排名不考慮費用。Mock 滿位事件後原場站退榜。 |
| 嚴格估價與條件式參考估價 | PASS | 參考價須同意假設才可見；Mock 以確認費率事件送入合成規則後可嚴格估價。 |
| Google Maps 導航 | PASS | 回歸測試與桌面／窄視窗連結核對均通過，目的地來自對應合成場站，連結不含起點。實體 Android／iOS 的原生 App 切換未驗。 |
| 官方模式、展示模式及歷史備援 | PASS | 透過 loopback 模擬正式 API 的新鮮快照、404／500／逾時、歷史備援及重新取得。錯誤不會轉入 Mock，費率 GET 可獨立成功。 |
| 車位時效與 SSE 斷線／重連 | PASS | HTTP 200 及 SSE 已連線時仍可排除過期資料。SSE 斷線時未使有效資料提前過期，恢復後重抓快照。 |
| Mock 獨立啟動 | PASS | Windows 原生乾淨副本從 loopback 啟動 Node Mock 和 Vite，不需正式服務、ngrok 或 TDX 憑證。 |
| Python 依賴與唯讀整合 | PASS | WSL 以全新 CPython 3.14.7 環境安裝候選版本，依賴檢查通過。兩項後端測試在裸 FastAPI 及啟用 Vite Proxy 兩種情境各通過。包含兩個 GET、無效費率 CIN 備援、通知轉 SSE、唯讀刷新阻擋，以及初始化組裝、重用與衝突。 |
| 正式 ParkingData GET | BLOCKED | 已知正式入口唯讀探測回 HTTP 404 和 ERR_NGROK_3200，無可用快照。 |
| 正式 FeeData、Adapter、SSE／通知與實際 App 行為 | BLOCKED | 正式入口不可用後停止其他請求。待入口恢復後確認 GET、Adapter、來源時間、排序、估價及目的地。 |
| 真實 oneM2M 部署與寫入鏈 | BLOCKED | 尚缺 CSE 版本、拓撲、回呼與資源初始化資料及聯合驗證窗口。正式 POST、CSE 寫入和費率發布未執行。 |
| 文件與安全審核 | PASS | 已核對 README、契約、部署及操作指南，掃描候選文字與 PNG 中繼資料，確認工作樹差異無空白錯誤。 |
| 公開授權 | BLOCKED | 自有程式、組員後端、第三方聲明及正式 SOA／TDX 資料再散布仍待確認。候選只保留合成資料，Repository 維持 Private。 |

本輪沒有 FAIL。現有建置仍可看到 Zod 最佳化註解與 Windows npm 安裝腳本政策提示，流程正常完成。WSL 負責後端驗證，未宣稱 Windows 原生 Python 後端部署已通過。

## 實機瀏覽器畫面

- [桌面來源切換、合成官方快照與連線狀態](screenshots/app18-desktop.png)
- [窄視窗地圖 Popup 與導航](screenshots/app18-mobile.png)
- [導航操作](NAVIGATION.md)及[時效、來源與備援操作](DATA-SOURCES.md)有其他實際畫面。

## 待提交分組

| 建議 commit | 應納入的變更 |
| --- | --- |
| `feat: validate read-only parking integration` | APP-15 的 backend 設定、依賴、唯讀 API、初始化與隔離測試。frontend 的 loopback proxy、環境設定與 refresh envelope 驗證及測試。 |
| `feat: add Google Maps navigation for parking destinations` | APP-16 的 ParkingNavigation、導航 URL、地圖與清單整合、相關 CSS 及導航測試。 |
| `refactor: simplify data source selection and clarify freshness status` | APP-17 的主入口、資料來源控制器、時效與費率顯示、來源按鈕 CSS 及回歸測試。 |
| `docs: record final verification and deployment boundaries` | README、contracts／deploy 說明、APP-15 整合、導航、時效與本報告，以及三階段實機截圖。 |

共用的 `parkingDataController.ts` 和 `style.css` 應按變更區塊暫存，再逐批執行 `git diff --cached --check` 與暫存區掃描。不要加入私人 .env、建置輸出、依賴目錄、正式快照或原始驗收紀錄。完成暫存區審核並取得 commit／push 批准後，才同步私人 Repository。保持正式驗收及公開授權明列為待辦。
