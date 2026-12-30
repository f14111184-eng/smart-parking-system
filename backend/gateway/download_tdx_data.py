
import json
import requests

from pathlib import Path
from datetime import datetime, timezone

from gateway.tdx_client import get_access_token


# ============================================================
# 專案路徑
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[1]
RAW_DIR = BASE_DIR / "data" / "raw"

RAW_DIR.mkdir(parents=True, exist_ok=True)


# ============================================================
# TDX API 設定
# ============================================================

API_URL = (
    "https://tdx.transportdata.tw/api/basic/v1/"
    "Parking/OffStreet/CarPark/City/Tainan?$format=JSON"
)

OUTPUT_FILE = RAW_DIR / "tdx_parking_info.json"
METADATA_FILE = RAW_DIR / "tdx_download_metadata.json"


# ============================================================
# 時間與 JSON 工具
# ============================================================

def get_current_time():
    """取得目前含時區的 ISO 8601 時間"""

    return datetime.now(timezone.utc).astimezone().isoformat(
        timespec="seconds"
    )


def save_json_atomic(path, data):
    """使用暫存檔案，避免寫入中斷造成原始資料損毀"""

    temp_path = path.with_suffix(path.suffix + ".tmp")

    with open(temp_path, "w", encoding="utf-8") as file:
        json.dump(
            data,
            file,
            ensure_ascii=False,
            indent=4
        )

    temp_path.replace(path)


def load_metadata():
    """讀取先前的 TDX 下載紀錄"""

    if not METADATA_FILE.exists():
        return {}

    try:
        with open(METADATA_FILE, "r", encoding="utf-8") as file:
            data = json.load(file)

        return data if isinstance(data, dict) else {}

    except (OSError, json.JSONDecodeError):
        print("警告：TDX 更新紀錄讀取失敗")
        return {}


# ============================================================
# TDX 停車場基本資料下載
# ============================================================

def download_tdx_parking_info():

    print("\n" + "=" * 60)
    print("開始下載：TDX 停車場基本資料")
    print("=" * 60)

    metadata = load_metadata()
    previous = metadata.get("parking_info", {})

    try:

        # ----------------------------------------------------
        # 1. 取得 Access Token
        # ----------------------------------------------------

        print("\n1. 取得 TDX Access Token")

        token = get_access_token()

        print("Token 取得成功")

        # ----------------------------------------------------
        # 2. 呼叫 TDX API
        # ----------------------------------------------------

        print("\n2. 下載臺南市停車場基本資料")

        response = requests.get(
            API_URL,
            headers={
                "Authorization": f"Bearer {token}"
            },
            timeout=60
        )

        response.raise_for_status()

        result = response.json()

        # ----------------------------------------------------
        # 3. 解析 TDX 回傳物件
        # ----------------------------------------------------

        if not isinstance(result, dict):
            raise ValueError("TDX 回傳格式不是 JSON 物件")

        required_fields = [
            "UpdateTime",
            "UpdateInterval",
            "SrcUpdateTime",
            "SrcUpdateInterval",
            "CarParks"
        ]

        for field in required_fields:
            if field not in result:
                raise ValueError(
                    f"TDX 回傳資料缺少必要欄位：{field}"
                )

        records = result["CarParks"]

        if not isinstance(records, list):
            raise ValueError(
                "TDX 的 CarParks 欄位不是 JSON 陣列"
            )

        if len(records) == 0:
            raise ValueError(
                "TDX 回傳空資料，取消覆蓋原始檔案"
            )

        # ----------------------------------------------------
        # 4. 驗證停車場資料
        # ----------------------------------------------------

        print("\n3. 驗證停車場資料")

        carpark_ids = set()

        for index, item in enumerate(records):

            if not isinstance(item, dict):
                raise ValueError(
                    f"第 {index} 筆資料不是 JSON 物件"
                )

            if not item.get("CarParkID"):
                raise ValueError(
                    f"第 {index} 筆資料缺少 CarParkID"
                )

            if not isinstance(item.get("CarParkName"), dict):
                raise ValueError(
                    f"第 {index} 筆資料缺少 CarParkName"
                )

            carpark_ids.add(item["CarParkID"])

        duplicate_count = len(records) - len(carpark_ids)

        # ----------------------------------------------------
        # 5. 儲存原始資料
        # ----------------------------------------------------

        print("\n4. 儲存原始資料")

        # 保留原本的 JSON 陣列格式
        # 不將 TDX 外層 API 物件寫入正式原始資料檔案

        save_json_atomic(
            OUTPUT_FILE,
            records
        )

        fetched_at = get_current_time()

        # ----------------------------------------------------
        # 6. 更新下載紀錄
        # ----------------------------------------------------

        metadata["parking_info"] = {
            "filename": OUTPUT_FILE.name,
            "status": "success",

            # 本系統實際取得資料的時間
            "fetched_at": fetched_at,

            # TDX API 提供的資料更新時間
            "update_time": result.get("UpdateTime"),
            "update_interval": result.get("UpdateInterval"),

            # TDX 上游來源資料更新時間
            "source_update_time": result.get("SrcUpdateTime"),
            "source_update_interval": result.get("SrcUpdateInterval"),

            # 資料版本
            "version_id": result.get("VersionID"),
            "authority_code": result.get("AuthorityCode"),

            # 資料統計
            "record_count": len(records),
            "unique_carpark_count": len(carpark_ids),
            "duplicate_count": duplicate_count,

            "http_status": response.status_code,
            "last_error": None
        }

        save_json_atomic(
            METADATA_FILE,
            metadata
        )

        # ----------------------------------------------------
        # 7. 顯示下載結果
        # ----------------------------------------------------

        print("\n" + "=" * 60)
        print("TDX 停車場基本資料下載成功")
        print("=" * 60)

        print(f"HTTP 狀態碼：{response.status_code}")
        print(f"取得筆數：{len(records)}")
        print(f"不重複停車場數：{len(carpark_ids)}")
        print(f"重複資料筆數：{duplicate_count}")

        print(f"\n實際取得時間：{fetched_at}")

        print(
            f"TDX 資料更新時間："
            f"{result.get('UpdateTime')}"
        )

        print(
            f"TDX 更新間隔："
            f"{result.get('UpdateInterval')} 秒"
        )

        print(
            f"來源資料更新時間："
            f"{result.get('SrcUpdateTime')}"
        )

        print(
            f"來源資料更新間隔："
            f"{result.get('SrcUpdateInterval')} 秒"
        )

        print(f"資料版本：{result.get('VersionID')}")

        print(f"\n原始資料：{OUTPUT_FILE}")
        print(f"更新紀錄：{METADATA_FILE}")

        print("=" * 60)

        return {
            "success": True,
            "record_count": len(records),
            "fetched_at": fetched_at,
            "update_time": result.get("UpdateTime"),
            "source_update_time": result.get("SrcUpdateTime")
        }

    except Exception as error:

        # ----------------------------------------------------
        # 下載失敗：保留上一次成功的資料紀錄
        # ----------------------------------------------------

        metadata["parking_info"] = {
            **previous,
            "filename": OUTPUT_FILE.name,
            "status": "failed",
            "last_attempt_at": get_current_time(),
            "last_error": str(error)
        }

        save_json_atomic(
            METADATA_FILE,
            metadata
        )

        print("\n" + "=" * 60)
        print("TDX 停車場基本資料下載失敗")
        print("=" * 60)

        print(f"錯誤原因：{error}")

        print("原有原始資料不會因下載失敗而被覆蓋")

        print("=" * 60)

        return {
            "success": False,
            "error": str(error)
        }


# ============================================================
# 主程式
# ============================================================

if __name__ == "__main__":
    download_tdx_parking_info()
