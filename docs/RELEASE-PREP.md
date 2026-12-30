# 候選版整理與來源

白名單保留前端程式、鎖檔、全部測試、Mock 及測試需要的推薦分析工具。後端保留 gateway Python 程式、config.py 與 FeeData JSON Schema。後端副本把私人網路預設與 origin 預設移除，預設 API bind 改為 loopback。原始 ZIP、原始資料、私人 .env、虛擬環境、歷史 Chromium 腳本及驗收證據未收入。

前端展示與測試的場站識別、名稱、地址、電話和費率文字經合成處理。數值與相對幾何保留既有回歸案例形狀，費率草案以現行 parser 產生。SOA／TDX 字樣為現行 Adapter 所需的模型欄位，並非這些示範場站的資料來源。正式封存資料留在原專案。

權利人尚需確認自有程式授權、後端程式公開權限及套件授權。正式資料的再散布需另行確認 SOA／TDX 來源與條款。React-Leaflet 及其 core 於鎖檔標示 Hippocratic-2.1。展示圖應保留 OpenStreetMap 署名。候選未指定新的發布授權。

候選前端在費率預覽的既有折算確認選項加入合成場站 demo_5，並以通用文字顯示選項。正式場站的既有識別仍保留，折算證據與使用者明示確認仍是必要條件。核心 calculator、推薦引擎、正式代理及刷新契約未變。

## 本機驗證

WSL Node 22.23.3 與 npm 10.9.9 在候選目錄執行乾淨 npm ci，23 個測試檔、446 項測試通過。獨立 loopback Mock 以臨時埠驗到六筆停車場、十二筆費率與 SSE parking_updated。後端 15 個 Python 檔案僅執行語法解析，沒有匯入或啟動後端。
Production Build 通過，含 TypeScript 檢查。建置保留兩則既有 Zod 註解警告。真實 CSE 整合尚未驗證。

## Windows 原生驗證與 Popup 回歸

- APP-11-C 在不複用 WSL 相依套件的副本，以 Windows Node 24.21.0／npm 11.19.0 完成乾淨安裝、446 項測試、型別檢查和 Build。Windows Edge 實測本地合成資料、模擬定位、分級費率及 Mock 停車／費率 SSE 更新。實體定位與正式通知鏈仍待驗證。
- APP-11-D 重現 1280 × 900 的關閉異常。第一個 Popup 的關閉按鈕上緣為 170 px，地圖上緣為 201 px。Leaflet 在內容完成排版後仍需校正位置，原本的 `popupopen` 處理過早關閉自動平移，使按鈕落在地圖裁切範圍之外。Edge 命中測試落到下方的 `main`。移除兩個切換自動平移的處理後，按鈕回到地圖範圍內，保留原有 CSS 裁切與堆疊。
- 原生 Edge 逐一點擊六個標記，再實際點擊 Popup 關閉按鈕。1280 × 900、1024 × 768、768 × 600、390 × 844、320 × 568 共 30 組，修正前 8 組通過，修正後 30 組通過。窄視窗以桌面瀏覽器模擬。
- Windows npm 的 esbuild 提示屬於依賴安裝腳本政策。實測鎖檔提供對應平台的 esbuild 套件，預設安裝可完成測試與 Build。其他 CI 腳本政策仍應各自驗證。保留現有安裝政策，不全域放行安裝腳本。[npm 安裝腳本說明](https://docs.npmjs.com/cli/commands/npm-install-scripts/)
- Zod 的兩則警告來自 Rollup 無法使用位置不合規的最佳化註解，打包器會移除該註解。此項影響最佳化判斷，回歸測試與 Production Build 未見功能差異。兩類訊息都不是安全掃描結果，套件清單與鎖檔保持原樣。
- APP-11-D 在 WSL 重跑 TypeScript、23 個測試檔共 446 項測試與 Production Build，全部通過。
