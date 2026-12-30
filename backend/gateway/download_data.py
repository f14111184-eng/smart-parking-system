
import json
import requests

from pathlib import Path
from datetime import datetime, timezone


# ============================================================
# 專案路徑
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[1]
RAW_DIR = BASE_DIR / "data" / "raw"

RAW_DIR.mkdir(parents=True, exist_ok=True)

METADATA_FILE = RAW_DIR / "soa_download_metadata.json"


# ============================================================
# 臺南市政府停車場 API
# ============================================================

API_LIST = {
    "公有免費停車場": {
        "url": "https://soa.tainan.gov.tw/Api/Service/Get/d7349de7-2260-436f-afcb-6699373f0460",
        "filename": "tainan_public_free.json"
    },
    "公有收費停車場": {
        "url": "https://soa.tainan.gov.tw/Api/Service/Get/24b8d897-7971-45f9-8489-b4918ee41ed7",
        "filename": "tainan_public_paid.json"
    },
    "民營停車場": {
        "url": "https://soa.tainan.gov.tw/Api/Service/Get/3d9abc60-8192-4e8a-9c75-3d14ec979ddf",
        "filename": "tainan_parking.json"
    }
}


# ============================================================
# 時間工具
# ============================================================

def get_current_time():
    """取得目前帶有時區的時間"""

    return datetime.now(timezone.utc).astimezone().isoformat(
        timespec="seconds"
    )


# ============================================================
# Metadata 管理
# ============================================================

def load_metadata():
    """讀取既有更新紀錄"""

    if not METADATA_FILE.exists():
        return {}

    try:
        with open(METADATA_FILE, "r", encoding="utf-8") as file:
            result = json.load(file)

        return result if isinstance(result, dict) else {}

    except (json.JSONDecodeError, OSError):
        print("警告：更新紀錄檔讀取失敗，將重新建立")
        return {}


# ============================================================
# JSON 安全寫入
# ============================================================

def save_json_atomic(output_path, data):
    """透過暫存檔安全寫入 JSON"""

    temp_path = output_path.with_suffix(
        output_path.suffix + ".tmp"
    )

    with open(temp_path, "w", encoding="utf-8") as file:
        json.dump(
            data,
            file,
            ensure_ascii=False,
            indent=4
        )

    temp_path.replace(output_path)


# ============================================================
# HTTP Header 檢查
# ============================================================

def get_response_headers(response):
    """取得 HTTP 回應中的時間及版本資訊"""

    headers = response.headers

    return {
        "last_modified": headers.get("Last-Modified"),
        "http_date": headers.get("Date"),
        "etag": headers.get("ETag"),
        "content_type": headers.get("Content-Type")
    }


# ============================================================
# 單一 API 下載
# ============================================================

def download_parking_data(name, config, metadata):
    """下載單一類型停車場資料"""

    print(f"\n開始下載：{name}")

    output_path = RAW_DIR / config["filename"]

    try:

        # ----------------------------------------------------
        # 1. 發送 API 請求
        # ----------------------------------------------------

        response = requests.get(
            config["url"],
            timeout=30
        )

        response.raise_for_status()

        # ----------------------------------------------------
        # 2. 解析 JSON
        # ----------------------------------------------------

        result = response.json()

        if isinstance(result, dict):

            records = result.get("data", [])

        elif isinstance(result, list):

            records = result

        else:

            raise ValueError(
                "API 回傳格式不是 JSON 物件或陣列"
            )

        if not isinstance(records, list):

            raise ValueError(
                "API 的 data 欄位不是資料清單"
            )

        if len(records) == 0:

            raise ValueError(
                "API 回傳空資料，取消覆蓋原始檔案"
            )

        # ----------------------------------------------------
        # 3. 取得 HTTP Header
        # ----------------------------------------------------

        response_headers = get_response_headers(response)

        # ----------------------------------------------------
        # 4. 安全寫入原始資料
        # ----------------------------------------------------

        save_json_atomic(
            output_path,
            records
        )

        fetched_at = get_current_time()

        # ----------------------------------------------------
        # 5. 更新 Metadata
        # ----------------------------------------------------

        metadata[name] = {
            "filename": config["filename"],
            "status": "success",

            # 本系統實際取得資料的時間
            "fetched_at": fetched_at,

            # HTTP Header 資訊
            "last_modified": response_headers["last_modified"],
            "http_date": response_headers["http_date"],
            "etag": response_headers["etag"],
            "content_type": response_headers["content_type"],

            # SOA 目前尚未確認提供來源更新時間
            "source_update_time": None,

            # 資料統計
            "record_count": len(records),
            "http_status": response.status_code,

            "last_error": None
        }

        # ----------------------------------------------------
        # 6. 顯示結果
        # ----------------------------------------------------

        print(f"HTTP 狀態：{response.status_code}")
        print(f"取得筆數：{len(records)}")

        print(f"實際取得時間：{fetched_at}")

        print(
            f"Last-Modified："
            f"{response_headers['last_modified']}"
        )

        print(
            f"HTTP Date："
            f"{response_headers['http_date']}"
        )

        print(
            f"ETag："
            f"{response_headers['etag']}"
        )

        print(
            f"Content-Type："
            f"{response_headers['content_type']}"
        )

        print(f"儲存位置：{output_path}")

        return len(records)

    except Exception as error:

        # ----------------------------------------------------
        # 下載失敗：保留上一次成功紀錄
        # ----------------------------------------------------

        previous = metadata.get(name, {})

        metadata[name] = {
            **previous,
            "filename": config["filename"],
            "status": "failed",
            "last_attempt_at": get_current_time(),
            "last_error": str(error)
        }

        print(f"下載失敗：{name}")
        print(f"錯誤原因：{error}")

        return None


# ============================================================
# 主程式
# ============================================================

def main():

    print("=" * 50)
    print("Tainan Smart Parking - Data Gateway")
    print("=" * 50)

    metadata = load_metadata()

    total = 0
    success = 0

    for name, config in API_LIST.items():

        count = download_parking_data(
            name,
            config,
            metadata
        )

        if count is not None:

            total += count
            success += 1

    # --------------------------------------------------------
    # 儲存三個 API 的更新紀錄
    # --------------------------------------------------------

    save_json_atomic(
        METADATA_FILE,
        metadata
    )

    # --------------------------------------------------------
    # 顯示下載結果
    # --------------------------------------------------------

    print("\n" + "=" * 50)
    print("資料下載結果")
    print("=" * 50)

    print(f"成功下載 API：{success}/3")
    print(f"總資料筆數：{total}")

    print(f"更新紀錄：{METADATA_FILE}")

    print("=" * 50)

    return {
        "success": success,
        "total": total,
        "metadata": metadata
    }


if __name__ == "__main__":
    main()
