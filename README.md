# 臺南智慧停車系統

前端整合停車場地圖、定位、車位時效、推薦排名及分級估價。後端從 SOA 與 TDX 整理基本資料與汽車動態車位，將 ParkingData 與 FeeData 寫至 MN-CSE。FastAPI 經 IN-CSE 讀取，收到 oneM2M 通知後透過 SSE 通知前端重新取得資料。

## 目錄

- frontend：React、Vite、測試及本機 Mock。
- backend：FastAPI、資料整理及 CIN 上傳工具、費率 Schema。
- contracts：讀取、刷新及事件契約說明。
- deploy：本機代理及 oneM2M 部署前置條件。
- docs：候選版整理紀錄、授權及資料範圍。

## 前端安裝與使用

從專案根目錄開始。Windows 原生已用 Node 24.21.0／npm 11.19.0 驗證，WSL 已用 Node 22.23.3／npm 10.9.9 驗證。請在各自的環境安裝相依套件。

### Windows PowerShell

```powershell
Set-Location frontend
npm.cmd prefix
npm.cmd ci
npm.cmd run check
npm.cmd test
npm.cmd run build
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

### WSL

```sh
cd frontend
pwd
npm prefix
npm ci
npm run check
npm test
npm run build
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

### 本地與 Mock 展示

- **本地模式**：啟動上述 Vite 後，開啟 [本地示範](http://127.0.0.1:5173/)。頁面讀取隨程式提供的合成停車場與費率資料。
- **Mock 模式**：保留 Vite，另開終端並進到 `frontend`。PowerShell 執行 `node.exe scripts/mock-sse-demo.mjs`，WSL 執行 `node scripts/mock-sse-demo.mjs`。開啟 [Mock 示範](http://127.0.0.1:5173/?source=mock)，頁面會向本機 `127.0.0.1:8001` 取得模擬 API 資料與 SSE。可在 Mock 終端輸入 `full` 模擬滿位、`fees` 模擬費率更新，或輸入 `recover` 恢復車位。
- Mock 的預設跨來源設定允許 `127.0.0.1:5173` 與 `localhost:5173`。啟動前請確認 5173 與 8001 可用。結束時在各自終端按 `Ctrl+C`。
- 兩種展示均使用合成資料，不需 ngrok、TDX 憑證或正式後端。OpenStreetMap 底圖仍需網路。

### 正式唯讀模式

- 正式唯讀模式的 Vite 設定只接受 HTTPS 上游。在獲准的測試環境設 PARKING_REMOTE_UPSTREAM 為組員提供的 HTTPS origin，設 PARKING_ENABLE_REMOTE_REFRESH=0，執行 npm run dev -- --config vite.remote.config.ts --host 127.0.0.1 --port 5191 --strictPort，再開啟 http://127.0.0.1:5191/?source=remote 。
- npm run build 產出靜態前端。Mock 與正式代理是 Vite 開發模式入口。

## 後端與完整部署

後端 ASGI 入口為 gateway.api_server:app。候選依賴見 backend/requirements-candidate.txt。Python 支援版本、定版依賴、CSE 資源和權限仍待組員確認。**目前不要直接啟動後端作唯讀展示**，FastAPI 生命週期會啟動排程，基本資料排程會立即抓取或寫入。詳見 [部署前置條件](deploy/README.md)。

## 已知限制

合成樣本為六場。條件式參考估價需確認假設，僅可信嚴格金額可進入費用推薦指標。正式手動刷新維持關閉，回應包裝差異保留待定版。CIN、Subscription、雙類通知與新環境的整合驗收仍待完成。請在授權確認與公開清單審查完成後才發布。

Windows 原生安裝、跨尺寸 Popup 驗證及 npm／Build 的已知警告見[候選版驗證紀錄](docs/RELEASE-PREP.md)。
