import json
import uuid
import asyncio
import threading
import requests

from datetime import datetime
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import StreamingResponse, HTMLResponse
from fastapi.middleware.cors import CORSMiddleware

from config import (
    ONEM2M_BASE_URL,
    MN_CSE_BASE_URL,
    ONEM2M_ORIGIN,
    ONEM2M_CROSS_CSE_PATH,
    PARKING_READ_ONLY,
    REFRESH_INTERVAL
)

from gateway.parking_service import build_parking_data
from gateway.upload_to_onem2m import upload_parking_data
from gateway.fee_snapshot_validator import validate_fee_snapshot

from gateway.download_data import main as download_soa_data
from gateway.download_tdx_data import download_tdx_parking_info
from gateway.normalize_data import main as normalize_soa_data
from gateway.match_tdx_parking import refresh_confirmed_matches


# ==================================================
# oneM2M 設定
# ==================================================

# IN-CSE 作為跨 CSE 存取入口
# MN-CSE ID = /mn-cse
# MN-CSE CSEBase = mn-name

in_cse_url = urlsplit(ONEM2M_BASE_URL)

if ONEM2M_BASE_URL and (in_cse_url.scheme not in {"http", "https"} or
                        not in_cse_url.hostname or in_cse_url.username is not None):
    raise RuntimeError("ONEM2M_BASE_URL 格式錯誤")
if not ONEM2M_CROSS_CSE_PATH.startswith("/~/") or any(
    char in ONEM2M_CROSS_CSE_PATH for char in "?#\\"
):
    raise RuntimeError("ONEM2M_CROSS_CSE_PATH 格式錯誤")

# 使用 IN-CSE 的主機位置，透過 SP-relative addressing 存取 MN-CSE
CROSS_CSE_BASE_URL = (
    f"{in_cse_url.scheme}://{in_cse_url.netloc}"
    f"{ONEM2M_CROSS_CSE_PATH.rstrip('/')}"
)

# ParkingData 最新資料
PARKING_LATEST_URL = (
    f"{CROSS_CSE_BASE_URL}/ParkingData/la"
)

# FeeData 最新資料
FEE_LATEST_URL = (
    f"{CROSS_CSE_BASE_URL}/FeeData/la"
)

# FeeData Container
FEE_CONTAINER_URL = (
    f"{CROSS_CSE_BASE_URL}/FeeData"
)


# ==================================================
# 更新間隔與鎖定
# ==================================================

BASIC_DATA_REFRESH_INTERVAL = 6 * 60 * 60

refresh_lock = threading.Lock()


# ==================================================
# SSE 客戶端管理
# ==================================================

sse_clients = set()


def publish_sse_event(event_name, data):

    message = (
        f"event: {event_name}\n"
        f"data: {json.dumps(data, ensure_ascii=False)}\n\n"
    )

    disconnected = []

    for client_queue in list(sse_clients):

        try:
            if client_queue.full():
                client_queue.get_nowait()

            client_queue.put_nowait(message)

        except Exception as e:
            print("SSE 推送佇列錯誤：", str(e))
            disconnected.append(client_queue)

    for client_queue in disconnected:
        sse_clients.discard(client_queue)


# ==================================================
# oneM2M CIN 資料解析
# ==================================================

def extract_cin_content(notification_event):

    if not isinstance(notification_event, dict):
        return None

    representation = (
        notification_event.get("m2m:rep")
        or notification_event.get("rep")
    )

    if not isinstance(representation, dict):
        return None

    cin = (
        representation.get("m2m:cin")
        or representation.get("cin")
        or representation
    )

    if not isinstance(cin, dict):
        return None

    content = cin.get("con")

    if isinstance(content, str):

        try:
            return json.loads(content)

        except json.JSONDecodeError:
            print("Notification CIN con 不是有效 JSON")
            return None

    if isinstance(content, dict):
        return content

    return None


# ==================================================
# Notification 類型辨識
# ==================================================

def identify_notification_type(signal, notification_event):

    content = extract_cin_content(notification_event)

    if isinstance(content, dict):

        schema_version = content.get("schema_version")

        if (
            isinstance(schema_version, str)
            and schema_version.startswith("fee-snapshot")
        ):
            return "fee", content

        if isinstance(content.get("fees"), list):
            return "fee", content

        if isinstance(content.get("parking_lots"), list):
            return "parking", content

    subscription_uri = (
        signal.get("m2m:sur")
        or signal.get("sur")
        or ""
    )

    if isinstance(subscription_uri, str):

        if "FeeData" in subscription_uri:
            return "fee", content

        if "ParkingData" in subscription_uri:
            return "parking", content

    return "unknown", content


# ==================================================
# oneM2M HTTP Headers
# ==================================================

def get_onem2m_headers():

    return {
        "X-M2M-Origin": ONEM2M_ORIGIN,
        "X-M2M-RI": f"api-{uuid.uuid4().hex[:12]}",
        "Accept": "application/json"
    }


# ==================================================
# 從 IN-CSE 跨 CSE 讀取最新停車資料
# ==================================================

def read_parking_from_onem2m():

    if not ONEM2M_BASE_URL or not ONEM2M_ORIGIN:
        raise HTTPException(
            status_code=500,
            detail="IN-CSE / MN-CSE 設定不存在，請檢查 .env"
        )

    try:

        response = requests.get(
            PARKING_LATEST_URL,
            headers=get_onem2m_headers(),
            timeout=10
        )

        response.raise_for_status()

        result = response.json()
        content = result["m2m:cin"]["con"]

        if isinstance(content, str):
            return json.loads(content)

        if isinstance(content, dict):
            return content

        raise ValueError("ParkingData CIN 的 con 格式不正確")

    except requests.exceptions.RequestException as e:

        raise HTTPException(
            status_code=502,
            detail=f"透過 IN-CSE 讀取 MN-CSE ParkingData 失敗：{str(e)}"
        )

    except (KeyError, ValueError, TypeError) as e:

        raise HTTPException(
            status_code=502,
            detail=f"ParkingData 格式錯誤：{str(e)}"
        )


# ==================================================
# 從 IN-CSE 跨 CSE 讀取有效費率資料
# ==================================================

def read_fee_from_onem2m():

    if not ONEM2M_BASE_URL or not ONEM2M_ORIGIN:
        raise HTTPException(
            status_code=500,
            detail="IN-CSE / MN-CSE FeeData 設定不存在"
        )

    try:

        response = requests.get(
            FEE_CONTAINER_URL,
            headers=get_onem2m_headers(),
            params={"rcn": "4"},
            timeout=10
        )

        response.raise_for_status()

        result = response.json()
        container = result.get("m2m:cnt")

        if not isinstance(container, dict):
            raise ValueError("oneM2M 回應缺少 m2m:cnt")

        instances = container.get("m2m:cin", [])

        if isinstance(instances, dict):
            instances = [instances]

        if not isinstance(instances, list):
            raise ValueError("FeeData 歷史 CIN 格式不正確")

        if not instances:
            raise HTTPException(
                status_code=404,
                detail="MN-CSE 尚無 FeeData CIN"
            )

        instances = sorted(
            instances,
            key=lambda cin: cin.get("ct", "")
            if isinstance(cin, dict) else "",
            reverse=True
        )

        errors = []

        for index, cin in enumerate(instances):

            if not isinstance(cin, dict):
                errors.append(
                    f"第 {index + 1} 筆 CIN 格式錯誤"
                )
                continue

            cin_name = cin.get("rn", "unknown")
            content = cin.get("con")

            try:

                if isinstance(content, str):
                    snapshot = json.loads(content)

                elif isinstance(content, dict):
                    snapshot = content

                else:
                    raise ValueError("CIN con 格式不正確")

                validate_fee_snapshot(snapshot)

                print(
                    f"FeeData 有效版本：{cin_name} "
                    f"(ct={cin.get('ct')})"
                )

                if index > 0:
                    print(
                        f"已回退至第 {index + 1} 筆有效 FeeData"
                    )

                return snapshot

            except (ValueError, TypeError, KeyError) as e:

                message = f"{cin_name}: {str(e)}"
                errors.append(message)

                print(
                    f"FeeData CIN 驗證失敗：{message[:500]}"
                )

        raise HTTPException(
            status_code=502,
            detail={
                "message": "找不到有效的 FeeData Snapshot",
                "checked_cin_count": len(instances),
                "errors": errors
            }
        )

    except HTTPException:
        raise

    except requests.exceptions.RequestException as e:

        raise HTTPException(
            status_code=502,
            detail=f"透過 IN-CSE 讀取 MN-CSE FeeData 失敗：{str(e)}"
        )

    except (KeyError, ValueError, TypeError) as e:

        raise HTTPException(
            status_code=502,
            detail=f"FeeData 歷史資料格式錯誤：{str(e)}"
        )


# ==================================================
# 停車資料刷新
# ==================================================

def perform_refresh():

    with refresh_lock:

        try:

            print("\n========== 開始刷新停車資料 ==========")

            parking_data = build_parking_data()

            if not isinstance(parking_data, dict):
                raise HTTPException(
                    status_code=500,
                    detail="停車資料產生失敗"
                )

            if not parking_data.get("parking_lots"):
                raise HTTPException(
                    status_code=500,
                    detail="最新停車資料為空，取消上傳"
                )

            print("\n正在上傳至 MN-CSE...")

            cin_info = upload_parking_data(parking_data)

            if not cin_info:
                raise HTTPException(
                    status_code=502,
                    detail="MN-CSE 上傳失敗"
                )

            print("\n透過 IN-CSE 讀取 MN-CSE 最新資料...")

            latest_data = read_parking_from_onem2m()

            print("\n刷新完成！")

            return {
                "refresh_status": "success",
                "message": "停車資料刷新成功",
                "cin": {
                    "resource_name": cin_info.get("rn"),
                    "resource_id": cin_info.get("ri"),
                    "content_size": cin_info.get("cs")
                },
                "data": latest_data
            }

        except HTTPException:
            raise

        except requests.exceptions.RequestException as e:

            raise HTTPException(
                status_code=502,
                detail=f"資料更新或 oneM2M 通訊失敗：{str(e)}"
            )

        except Exception as e:

            raise HTTPException(
                status_code=500,
                detail=f"刷新停車資料失敗：{str(e)}"
            )


# ==================================================
# SOA + TDX 基本資料更新
# ==================================================

def perform_basic_data_refresh():

    with refresh_lock:

        try:

            print("\n========== 開始更新基本資料 ==========")

            print("\n========== 下載 SOA 基本資料 ==========")

            soa_result = download_soa_data()

            if not isinstance(soa_result, dict):
                raise ValueError("SOA 下載器回傳格式錯誤")

            soa_success = soa_result.get("success", 0)

            print(f"SOA 下載成功：{soa_success}/3")

            if soa_success != 3:

                return {
                    "success": False,
                    "stage": "soa_download",
                    "message": "SOA 三種資料未全部下載成功",
                    "soa": soa_result
                }

            print("\n========== 下載 TDX 基本資料 ==========")

            tdx_result = download_tdx_parking_info()

            if (
                not isinstance(tdx_result, dict)
                or not tdx_result.get("success")
            ):

                return {
                    "success": False,
                    "stage": "tdx_download",
                    "message": "TDX 基本資料下載失敗",
                    "soa": soa_result,
                    "tdx": tdx_result
                }

            print("\n========== 執行 SOA 資料正規化 ==========")

            normalize_result = normalize_soa_data()

            if (
                not isinstance(normalize_result, dict)
                or not normalize_result.get("success")
            ):
                raise ValueError("SOA 正規化失敗")

            print("\n========== 更新正式配對 ==========")

            match_result = refresh_confirmed_matches()

            if (
                not isinstance(match_result, dict)
                or not match_result.get("success")
            ):
                raise ValueError("正式配對更新失敗")

            print("\n========== 基本資料更新完成 ==========")

            return {
                "success": True,
                "soa": soa_result,
                "tdx": tdx_result,
                "normalize": normalize_result,
                "matching": match_result
            }

        except Exception as e:

            print("\n========== 基本資料更新失敗 ==========")
            print(type(e).__name__, str(e))

            return {
                "success": False,
                "error": str(e)
            }


# ==================================================
# 即時車位自動刷新
# ==================================================

async def auto_refresh_loop():

    print("\n========== 停車資料自動刷新已啟動 ==========")
    print(f"刷新間隔：{REFRESH_INTERVAL} 秒")

    while True:

        await asyncio.sleep(REFRESH_INTERVAL)

        try:

            print("\n========== 執行自動刷新 ==========")

            result = await asyncio.to_thread(perform_refresh)

            print(
                "自動刷新成功：",
                result["cin"]["resource_id"]
            )

        except Exception as e:

            print("\n自動刷新失敗：", str(e))


# ==================================================
# 基本資料自動刷新
# ==================================================

async def auto_basic_data_refresh_loop():

    print("\n========== 基本資料自動更新已啟動 ==========")

    print(
        f"更新間隔：{BASIC_DATA_REFRESH_INTERVAL} 秒"
    )

    while True:

        try:

            result = await asyncio.to_thread(
                perform_basic_data_refresh
            )

            if result.get("success"):
                print("基本資料自動更新成功")
            else:
                print(
                    "基本資料自動更新未完成：",
                    result.get("message") or result.get("error")
                )

        except Exception as e:

            print("基本資料自動更新錯誤：", str(e))

        await asyncio.sleep(
            BASIC_DATA_REFRESH_INTERVAL
        )


# ==================================================
# FastAPI 啟動與關閉
# ==================================================

@asynccontextmanager
async def lifespan(app: FastAPI):
    if PARKING_READ_ONLY:
        yield
        return
    refresh_tasks = [
        asyncio.create_task(auto_refresh_loop()),
        asyncio.create_task(auto_basic_data_refresh_loop())
    ]

    print("\n========== SmartParking 自動排程已啟動 ==========")

    try:
        yield
    finally:
        for task in refresh_tasks:
            task.cancel()
        await asyncio.gather(*refresh_tasks, return_exceptions=True)

    print("\n========== SmartParking 自動排程已停止 ==========")


app = FastAPI(
    title="Smart Parking API",
    description="成大周邊智慧停車系統 API",
    version="1.0.0",
    lifespan=lifespan
)


# ==================================================
# CORS
# ==================================================

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==================================================
# 基本 API
# ==================================================

@app.get("/")
def home():

    return {
        "message": "Smart Parking API is running",
        "status": "ok"
    }


# ==================================================
# ParkingData API
# ==================================================

@app.get("/api/parking")
def get_parking():

    return read_parking_from_onem2m()


@app.post("/api/parking/refresh")
def refresh_parking():
    if PARKING_READ_ONLY:
        raise HTTPException(status_code=405, detail="Parking refresh is disabled in read-only mode")
    return perform_refresh()


# ==================================================
# FeeData API
# ==================================================

@app.get("/api/fees")
def get_fees():

    return read_fee_from_onem2m()


# ==================================================
# oneM2M Notification 接收
# ==================================================

@app.post("/api/notifications")
async def receive_notification(request: Request):

    try:

        raw_body = await request.body()

        print("\n========== 收到 oneM2M Notification ==========")
        print("Content-Type：", request.headers.get("content-type"))
        print("Body 長度：", len(raw_body))

        if not raw_body.strip():
            return Response(status_code=200)

        try:
            notification = json.loads(raw_body)

        except json.JSONDecodeError as e:

            print("Notification JSON 格式錯誤：", str(e))

            return Response(status_code=400)

        if not isinstance(notification, dict):
            return Response(status_code=400)

        signal = (
            notification.get("m2m:sgn")
            or notification.get("sgn")
            or {}
        )

        if not isinstance(signal, dict):
            return Response(status_code=400)

        verification_request = (
            signal.get("m2m:vrq")
            if "m2m:vrq" in signal
            else signal.get("vrq")
        )

        notification_event = (
            signal.get("m2m:nev")
            or signal.get("nev")
        )

        if verification_request:

            print("收到 Subscription 驗證通知")
            return Response(status_code=200)

        if notification_event:

            notification_type, content = identify_notification_type(
                signal,
                notification_event
            )

            timestamp = datetime.now().astimezone().isoformat()

            if notification_type == "parking":

                event_data = {
                    "type": "parking_updated",
                    "message": "停車資料已更新",
                    "fetch_url": "/api/parking",
                    "timestamp": timestamp
                }

                publish_sse_event(
                    "parking_updated",
                    event_data
                )

            elif notification_type == "fee":

                event_data = {
                    "type": "fee_updated",
                    "message": "停車費率資料已更新",
                    "fetch_url": "/api/fees",
                    "timestamp": timestamp
                }

                publish_sse_event(
                    "fee_updated",
                    event_data
                )

            else:

                print("無法辨識 Notification 資料來源")

        return Response(status_code=200)

    except Exception as e:

        print("Notification 接收錯誤：", str(e))
        return Response(status_code=500)


# ==================================================
# SSE 事件串流
# ==================================================

async def event_stream(request: Request):

    async def event_generator():

        client_queue = asyncio.Queue(maxsize=10)

        sse_clients.add(client_queue)

        print(
            f"SSE 客戶端已連線，目前連線數：{len(sse_clients)}"
        )

        try:

            yield (
                "event: connected\n"
                'data: {"status":"connected"}\n\n'
            )

            while True:

                if await request.is_disconnected():
                    break

                try:

                    message = await asyncio.wait_for(
                        client_queue.get(),
                        timeout=15
                    )

                    yield message

                except asyncio.TimeoutError:

                    yield ": keep-alive\n\n"

        finally:

            sse_clients.discard(client_queue)

            print(
                f"SSE 客戶端已斷線，目前連線數：{len(sse_clients)}"
            )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )


# ==================================================
# ParkingData SSE
# ==================================================

@app.get("/api/parking/events")
async def parking_events(request: Request):

    return await event_stream(request)


# ==================================================
# FeeData SSE
# ==================================================

@app.get("/api/fees/events")
async def fee_events(request: Request):

    return await event_stream(request)


# ==================================================
# SSE 手機測試頁
# ==================================================

@app.get("/sse-test", response_class=HTMLResponse)
def sse_test_page():

    return """
    <!DOCTYPE html>
    <html lang="zh-Hant">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>SmartParking SSE Test</title>
        <style>
            body {
                font-family: sans-serif;
                padding: 20px;
                background: #f5f5f5;
            }
            .status {
                padding: 10px;
                margin-bottom: 10px;
                background: white;
                border-radius: 8px;
            }
            #logs {
                background: white;
                padding: 12px;
                border-radius: 8px;
                white-space: pre-wrap;
                overflow-wrap: anywhere;
            }
        </style>
    </head>
    <body>
        <h2>SmartParking SSE 測試</h2>

        <div class="status" id="parking-status">
            Parking：連線中
        </div>

        <div class="status" id="fee-status">
            Fee：連線中
        </div>

        <h3>收到的即時事件</h3>
        <div id="logs">等待事件...</div>

        <script>
            const logs = document.getElementById("logs");

            function addLog(message, data) {
                const time = new Date().toLocaleTimeString();

                logs.textContent =
                    `[${time}] ${message}\\n` +
                    JSON.stringify(data) + "\\n\\n" +
                    logs.textContent;
            }

            function connect(url, statusId, eventNames) {
                const source = new EventSource(url);
                const status = document.getElementById(statusId);

                source.onopen = () => {
                    status.textContent = "連線成功：" + url;
                };

                source.onerror = () => {
                    status.textContent =
                        "連線中斷或重新連線：" + url;
                };

                eventNames.forEach(name => {
                    source.addEventListener(name, event => {
                        const data = JSON.parse(event.data);
                        addLog(name, data);
                    });
                });
            }

            connect(
                "/api/parking/events",
                "parking-status",
                ["connected", "parking_updated"]
            );

            connect(
                "/api/fees/events",
                "fee-status",
                ["connected", "fee_updated"]
            );
        </script>
    </body>
    </html>
    """
