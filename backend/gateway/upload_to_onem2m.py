
import json
import uuid
from pathlib import Path

import requests

from config import (
    MN_CSE_BASE_URL,
    ONEM2M_ORIGIN
)


# ==========================================
# 路徑與 MN-CSE 設定
# ==========================================

PROJECT_ROOT = Path(__file__).resolve().parent.parent

DATA_FILE = (
    PROJECT_ROOT
    / "data"
    / "processed"
    / "parking_live.json"
)

CONTAINER_URL = (
    f"{MN_CSE_BASE_URL.rstrip('/')}/SmartParking/ParkingData"
    if MN_CSE_BASE_URL else None
)

# MN-CSE ParkingData Container 的 mbs 設定
MAX_CONTENT_SIZE = 1_000_000


# ==========================================
# 更新時間欄位
# ==========================================

AVAILABILITY_FIELDS = [
    "generated_at",
    "availability_fetched_at",
    "availability_source_update_time",
    "availability_source_update_interval",
    "availability_status"
]


# ==========================================
# 檢查停車資料
# ==========================================

def validate_parking_data(parking_data):

    if not isinstance(parking_data, dict):
        raise ValueError(
            "停車資料格式錯誤：預期為 JSON Object"
        )

    if not isinstance(parking_data.get("parking_lots"), list):
        raise ValueError(
            "停車資料缺少有效的 parking_lots"
        )

    if not parking_data["parking_lots"]:
        raise ValueError(
            "停車資料為空，取消上傳"
        )

    print("\n========== 上傳資料時間欄位檢查 ==========")

    missing_fields = []

    for field in AVAILABILITY_FIELDS:

        value = parking_data.get(field)

        print(f"{field}: {value}")

        if field not in parking_data:
            missing_fields.append(field)

    if missing_fields:
        raise ValueError(
            "停車資料缺少必要欄位："
            + ", ".join(missing_fields)
        )

    if parking_data.get("availability_status") != "success":
        raise ValueError(
            "TDX 即時資料狀態不是 success，取消上傳"
        )

    print("\n更新時間欄位檢查通過")


# ==========================================
# 上傳停車資料至 MN-CSE
# ==========================================

def upload_parking_data(parking_data=None):

    if not MN_CSE_BASE_URL or not ONEM2M_ORIGIN:
        raise ValueError(
            "請檢查 .env 的 MN-CSE 設定"
        )

    if not CONTAINER_URL:
        raise ValueError(
            "MN-CSE ParkingData Container URL 不存在"
        )

    # --------------------------------------
    # 1. 載入資料
    # --------------------------------------

    if parking_data is None:

        if not DATA_FILE.exists():
            raise FileNotFoundError(
                f"找不到資料檔案：{DATA_FILE}"
            )

        with open(
            DATA_FILE,
            "r",
            encoding="utf-8"
        ) as f:

            parking_data = json.load(f)

    # --------------------------------------
    # 2. 檢查資料
    # --------------------------------------

    validate_parking_data(parking_data)

    # --------------------------------------
    # 3. JSON 序列化
    # --------------------------------------

    content = json.dumps(
        parking_data,
        ensure_ascii=False,
        separators=(",", ":")
    )

    content_size = len(content.encode("utf-8"))

    if content_size > MAX_CONTENT_SIZE:
        raise ValueError(
            f"ParkingData CIN 大小 {content_size} bytes，"
            f"超過 Container 的 1 MB 容量限制"
        )

    payload = {
        "m2m:cin": {
            "con": content
        }
    }

    # --------------------------------------
    # 4. HTTP Headers
    # --------------------------------------

    headers = {
        "X-M2M-Origin": ONEM2M_ORIGIN,
        "X-M2M-RI": f"parking-{uuid.uuid4().hex[:12]}",
        "Content-Type": "application/json;ty=4",
        "Accept": "application/json"
    }

    # --------------------------------------
    # 5. 上傳前資訊
    # --------------------------------------

    print("\n========== MN-CSE 資料上傳 ==========")

    print(f"目標 CSE：{MN_CSE_BASE_URL}")

    print(f"目標 Container：{CONTAINER_URL}")

    print(f"停車場數量：{parking_data.get('parking_count')}")

    print(f"資料大小：{content_size} bytes")

    print("資料產生時間：", parking_data.get("generated_at"))

    print(
        "TDX 資料取得時間：",
        parking_data.get("availability_fetched_at")
    )

    print(
        "TDX 來源更新時間：",
        parking_data.get("availability_source_update_time")
    )

    print(
        "TDX 來源更新間隔：",
        parking_data.get("availability_source_update_interval")
    )

    print("\n正在上傳至 MN-CSE...")

    # --------------------------------------
    # 6. POST 至 MN-CSE
    # --------------------------------------

    try:

        response = requests.post(
            CONTAINER_URL,
            headers=headers,
            json=payload,
            timeout=15
        )

    except requests.exceptions.RequestException as e:

        print("MN-CSE 通訊失敗：", str(e))
        raise

    print(f"HTTP Status：{response.status_code}")

    rsc = response.headers.get("X-M2M-RSC")

    print(f"oneM2M RSC：{rsc}")

    # --------------------------------------
    # 7. 解析回應
    # --------------------------------------

    try:
        result = response.json()
    except ValueError:
        result = {}

    # --------------------------------------
    # 8. 確認上傳成功
    # --------------------------------------

    if response.status_code == 201 and rsc == "2001":

        cin = result.get("m2m:cin")

        if not isinstance(cin, dict):
            raise RuntimeError(
                "MN-CSE 回應成功，但缺少 m2m:cin"
            )

        print("\nMN-CSE 上傳成功！")

        print(f"CIN Resource Name：{cin.get('rn')}")

        print(f"CIN Resource ID：{cin.get('ri')}")

        print(f"Content Size：{cin.get('cs')} bytes")

        print("\n本次上傳資料包含更新時間欄位：")

        for field in AVAILABILITY_FIELDS:
            print(f"{field}: {parking_data.get(field)}")

        return cin

    # --------------------------------------
    # 9. 上傳失敗
    # --------------------------------------

    print("\nMN-CSE 上傳失敗！")
    print(response.text)

    response.raise_for_status()

    raise RuntimeError(
        "MN-CSE 未回傳預期的 HTTP 201 / RSC 2001"
    )


# ==========================================
# 單獨執行測試
# ==========================================

if __name__ == "__main__":

    upload_parking_data()
