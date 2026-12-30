
import json
from pathlib import Path
from datetime import datetime, timezone, timedelta

import requests
from gateway.tdx_client import get_access_token


# ==========================================
# 基本設定
# ==========================================

BASE_DIR = Path(__file__).resolve().parents[1]

SOA_FILE = (
    BASE_DIR / "data" / "processed" / "parking_normalized.json"
)

CONFIRMED_FILE = (
    BASE_DIR / "data" / "processed" / "tdx_confirmed_matches.json"
)

OUTPUT_FILE = (
    BASE_DIR / "data" / "processed" / "parking_live.json"
)

TDX_AVAILABILITY_URL = (
    "https://tdx.transportdata.tw/api/basic/v1/"
    "Parking/OffStreet/ParkingAvailability/City/Tainan"
)

TAIWAN_TZ = timezone(timedelta(hours=8))


# ==========================================
# 時間處理
# ==========================================

def get_current_time():
    """取得台灣時區的目前時間。"""

    return datetime.now(
        TAIWAN_TZ
    ).isoformat(timespec="seconds")


# ==========================================
# 載入 JSON
# ==========================================

def load_json(path):
    """讀取 JSON 檔案。"""

    if not path.exists():
        raise FileNotFoundError(
            f"找不到資料檔案：{path}"
        )

    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


# ==========================================
# 取得 TDX 即時停車資料
# ==========================================

def fetch_tdx_availability():
    """從 TDX 取得台南市停車場即時剩餘車位資料。"""

    token = get_access_token()

    response = requests.get(
        TDX_AVAILABILITY_URL,
        params={"$format": "JSON"},
        headers={
            "Authorization": f"Bearer {token}"
        },
        timeout=30,
    )

    response.raise_for_status()

    data = response.json()

    if not isinstance(data, dict):
        raise ValueError(
            "TDX 即時資料格式錯誤：預期為 JSON Object"
        )

    availability_list = data.get(
        "ParkingAvailabilities"
    )

    if not isinstance(availability_list, list):
        raise ValueError(
            "TDX 即時資料缺少 ParkingAvailabilities"
        )

    return data, availability_list


# ==========================================
# 統一 ID 格式
# ==========================================

def normalize_id(value):
    if value is None:
        return None

    return str(value).strip()


# ==========================================
# 原子方式儲存 JSON
# ==========================================

def save_json_atomic(path, data):
    """先寫入暫存檔，再取代正式檔案。"""

    path.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    temp_path = path.with_suffix(
        path.suffix + ".tmp"
    )

    try:
        with open(
            temp_path,
            "w",
            encoding="utf-8"
        ) as f:

            json.dump(
                data,
                f,
                ensure_ascii=False,
                indent=4
            )

        temp_path.replace(path)

    finally:
        if temp_path.exists():
            temp_path.unlink()


# ==========================================
# 建立停車資料
# ==========================================

def build_parking_data():
    """
    取得並整合 SOA 與 TDX 資料。

    SOA：
        停車場基本資料、費率與座標。

    TDX：
        停車場即時車位資料。

    汽車車位統一使用 SpaceType = 1。

    最後輸出：
        data/processed/parking_live.json
    """

    # --------------------------------------
    # 1. 讀取 SOA 基本資料
    # --------------------------------------

    print("正在讀取 SOA 停車場資料...")

    soa_data = load_json(SOA_FILE)

    print("正在讀取 TDX 配對資料...")

    confirmed_data = load_json(CONFIRMED_FILE)

    if not isinstance(confirmed_data, list):
        raise ValueError(
            "TDX 配對資料格式錯誤：預期為 List"
        )

    if isinstance(soa_data, dict):

        soa_list = next(
            (
                v for v in soa_data.values()
                if isinstance(v, list)
            ),
            []
        )

    else:

        soa_list = soa_data

    if not isinstance(soa_list, list):
        raise ValueError(
            "SOA 正規化資料格式錯誤：預期為 List"
        )

    soa_index = {
        item.get("parking_uid"): item
        for item in soa_list
        if isinstance(item, dict)
        and item.get("parking_uid")
    }

    print("SOA 停車場資料：", len(soa_list))
    print("已確認配對數量：", len(confirmed_data))

    # --------------------------------------
    # 2. 取得 TDX 即時資料
    # --------------------------------------

    print("\n正在取得 TDX 即時停車資料...")

    availability_fetched_at = get_current_time()

    tdx_response, availability_list = (
        fetch_tdx_availability()
    )

    print("TDX 即時資料：", len(availability_list))

    availability_index = {
        normalize_id(item.get("CarParkID")): item
        for item in availability_list
        if isinstance(item, dict)
        and item.get("CarParkID") is not None
    }

    # --------------------------------------
    # 3. 整合停車場資料
    # --------------------------------------

    parking_lots = []
    warnings = []

    for confirmed in confirmed_data:

        if not isinstance(confirmed, dict):
            continue

        if confirmed.get("match_status") != "confirmed":
            continue

        parking_uid = confirmed.get(
            "soa_parking_uid"
        )

        carpark_id = normalize_id(
            confirmed.get("tdx_carpark_id")
        )

        # 取得 SOA 基本資料
        soa = soa_index.get(parking_uid)

        if soa is None:

            warnings.append(
                f"找不到 SOA 資料：{parking_uid}"
            )

            continue

        # 取得 TDX 即時資料
        live_data = availability_index.get(
            carpark_id
        )

        available_spaces = None
        car_spaces = None
        collect_time = None

        if live_data is None:

            data_status = "no_live_data"

        else:

            collect_time = live_data.get(
                "DataCollectTime"
            )

            # 只取 SpaceType = 1（汽車）
            availabilities = live_data.get(
                "Availabilities",
                []
            )

            car_data = next(
                (
                    item for item in availabilities
                    if isinstance(item, dict)
                    and item.get("SpaceType") == 1
                ),
                None
            )

            if car_data is not None:

                raw_total = car_data.get(
                    "NumberOfSpaces"
                )

                raw_available = car_data.get(
                    "AvailableSpaces"
                )

                # 汽車總車位
                if (
                    isinstance(raw_total, (int, float))
                    and not isinstance(raw_total, bool)
                    and raw_total >= 0
                ):

                    car_spaces = raw_total

                # 汽車剩餘車位
                if (
                    isinstance(raw_available, (int, float))
                    and not isinstance(raw_available, bool)
                    and raw_available >= 0
                ):

                    available_spaces = raw_available

                if (
                    car_spaces is not None
                    and available_spaces is not None
                ):

                    data_status = "available"

                else:

                    data_status = "unknown"

            else:

                data_status = "unknown"

        # ----------------------------------
        # 4. 取得 SOA 座標
        # ----------------------------------

        latitude = soa.get("latitude")
        longitude = soa.get("longitude")

        coordinate_valid = (
            latitude is not None
            and longitude is not None
        )

        # ----------------------------------
        # 5. 建立 App 使用的資料格式
        # ----------------------------------

        basic_data_fetched_at = soa.get(
            "fetched_at"
        )

        basic_data_normalized_at = soa.get(
            "normalized_at"
        )

        parking = {

            "parking_uid": parking_uid,

            "parking_name": soa.get(
                "parking_name"
            ),

            "parking_type": soa.get(
                "parking_type"
            ),

            "address": soa.get(
                "address"
            ),

            "phone": soa.get(
                "phone"
            ),

            "latitude": latitude,
            "longitude": longitude,

            "coordinate_valid": coordinate_valid,

            # 汽車總車位
            # 優先使用 TDX SpaceType = 1
            # 沒有即時資料時使用 SOA 基本資料

            "regular_car_spaces": (
                car_spaces
                if car_spaces is not None
                else soa.get("regular_car_spaces")
            ),

            "total_car_spaces": (
                car_spaces
                if car_spaces is not None
                else soa.get("total_car_spaces")
            ),

            # 汽車剩餘車位

            "available_spaces": available_spaces,

            "availability_type": (
                "TDX_SpaceType_1_AvailableSpaces"
            ),

            "data_status": data_status,

            "tdx_carpark_id": carpark_id,

            # ----------------------------------
            # TDX 即時資料時間
            # ----------------------------------

            "data_collect_time": collect_time,

            "source_update_time": (
                live_data.get("UpdateTime")
                if live_data else None
            ),

            "source_update_interval": (
                live_data.get("UpdateInterval")
                if live_data else None
            ),

            # ----------------------------------
            # SOA 基本資料時間
            # ----------------------------------

            "basic_data_fetched_at": (
                basic_data_fetched_at
            ),

            "basic_data_normalized_at": (
                basic_data_normalized_at
            ),

            # 舊欄位，暫時保留相容性
            "basic_data_updated_at": (
                soa.get("updated_at")
            ),

            # ----------------------------------
            # 其他基本資訊
            # ----------------------------------

            "charge_fee_raw": soa.get(
                "charge_fee_raw"
            ),

            "charge_time": soa.get(
                "charge_time"
            ),

            "distance_to_ncku_m": confirmed.get(
                "distance_to_ncku_m"
            ),

            "source": {
                "basic_data": "SOA",
                "availability": "TDX"
            }
        }

        parking_lots.append(parking)

    # --------------------------------------
    # 6. 依照距離排序
    # --------------------------------------

    parking_lots.sort(
        key=lambda item: (
            item["distance_to_ncku_m"]
            if item["distance_to_ncku_m"] is not None
            else float("inf")
        )
    )

    # --------------------------------------
    # 7. 建立最終 JSON
    # --------------------------------------

    output_data = {

        "schema_version": "1.0",

        # 整份資料產生時間
        "generated_at": get_current_time(),

        # 本次 TDX 即時資料取得時間
        "availability_fetched_at": (
            availability_fetched_at
        ),

        # TDX 即時 API 取得狀態
        "availability_status": "success",

        # TDX API 回傳的整體更新時間
        "availability_source_update_time": (
            tdx_response.get("UpdateTime")
        ),

        # TDX API 回傳的整體更新間隔
        "availability_source_update_interval": (
            tdx_response.get("UpdateInterval")
        ),

        "area": {

            "name": "成大周邊停車區域",

            "center_latitude": 22.9998,

            "center_longitude": 120.2220,

            "search_radius_m": 1500,
        },

        "parking_count": len(parking_lots),

        "data_sources": [
            "SOA",
            "TDX"
        ],

        "parking_lots": parking_lots,
    }

    # --------------------------------------
    # 8. 原子方式輸出 parking_live.json
    # --------------------------------------

    save_json_atomic(
        OUTPUT_FILE,
        output_data
    )

    # --------------------------------------
    # 9. 顯示結果
    # --------------------------------------

    print("\n========== 停車資料整合完成 ==========")

    print(
        "成大周邊配對停車場：",
        len(parking_lots)
    )

    print(
        "即時資料取得時間：",
        availability_fetched_at
    )

    print(
        "整份資料產生時間：",
        output_data["generated_at"]
    )

    print(
        "即時資料狀態：",
        output_data["availability_status"]
    )

    for item in parking_lots:

        print(
            f"\n停車場：{item['parking_name']}"
            f"\n座標：{item['latitude']}, {item['longitude']}"
            f"\n汽車總車位：{item['regular_car_spaces']}"
            f"\n汽車剩餘車位：{item['available_spaces']}"
            f"\n資料狀態：{item['data_status']}"
            f"\nTDX 蒐集時間：{item['data_collect_time']}"
            f"\nTDX 更新時間：{item['source_update_time']}"
            f"\nSOA 下載時間：{item['basic_data_fetched_at']}"
            f"\nSOA 正規化時間：{item['basic_data_normalized_at']}"
            f"\n費率資訊：{item['charge_fee_raw']}"
            f"\n距離成大：{item['distance_to_ncku_m']} 公尺"
        )

    for warning in warnings:

        print("\n警告：", warning)

    print("\nJSON 已輸出：")
    print(OUTPUT_FILE)

    return output_data


# ==========================================
# 主程式
# ==========================================

def main():

    try:

        build_parking_data()

    except Exception as e:

        print("\n停車資料更新失敗：", str(e))

        raise


if __name__ == "__main__":
    main()
