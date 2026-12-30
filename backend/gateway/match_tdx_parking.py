
import json
import csv
import math
import re
from pathlib import Path
from difflib import SequenceMatcher


# ============================================================
# 路徑設定
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[1]

SOA_FILE = BASE_DIR / "data" / "processed" / "parking_normalized.json"
MAPPING_FILE = BASE_DIR / "data" / "processed" / "parking_mapping.json"

TDX_INFO_FILE = BASE_DIR / "data" / "raw" / "tdx_parking_info.json"
TDX_AVAIL_FILE = BASE_DIR / "data" / "raw" / "tdx_parking_availability.json"

# 候選分析結果
OUTPUT_FILE = BASE_DIR / "data" / "processed" / "tdx_matching_candidates.csv"

# 正式確認配對結果
CONFIRMED_JSON_FILE = BASE_DIR / "data" / "processed" / "tdx_confirmed_matches.json"
CONFIRMED_CSV_FILE = BASE_DIR / "data" / "processed" / "tdx_confirmed_matches.csv"

NCKU_LAT = 22.9998
NCKU_LON = 120.2220

SEARCH_RADIUS = 1500
MATCH_RADIUS = 500


# ============================================================
# 共用工具
# ============================================================

def load_json(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_json_atomic(path, data):
    """使用暫存檔原子寫入 JSON。"""

    path.parent.mkdir(parents=True, exist_ok=True)

    temp_path = path.with_suffix(path.suffix + ".tmp")

    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(
            data,
            f,
            ensure_ascii=False,
            indent=4
        )

    temp_path.replace(path)


def save_csv_atomic(path, data, fields):
    """使用暫存檔原子寫入 CSV。"""

    path.parent.mkdir(parents=True, exist_ok=True)

    temp_path = path.with_suffix(path.suffix + ".tmp")

    with open(
        temp_path,
        "w",
        encoding="utf-8-sig",
        newline=""
    ) as f:

        writer = csv.DictWriter(
            f,
            fieldnames=fields
        )

        writer.writeheader()
        writer.writerows(data)

    temp_path.replace(path)


def normalize_id(value):
    if value is None:
        return None

    return str(value).strip()


def normalize_name(name):
    if not isinstance(name, str):
        return ""

    name = name.replace("臺", "台")
    name = re.sub(r"\s+", "", name)
    name = re.sub(r"[()（）_\-－、，,。]", "", name)

    remove_words = [
        "台灣國際開發事業有限公司營運",
        "股份有限公司",
        "有限公司",
    ]

    for word in remove_words:
        name = name.replace(word, "")

    return name


def similarity(name1, name2):
    a = normalize_name(name1)
    b = normalize_name(name2)

    if not a or not b:
        return 0

    return SequenceMatcher(None, a, b).ratio()


def haversine(lat1, lon1, lat2, lon2):
    earth_radius = 6371000

    lat1 = math.radians(lat1)
    lon1 = math.radians(lon1)
    lat2 = math.radians(lat2)
    lon2 = math.radians(lon2)

    dlat = lat2 - lat1
    dlon = lon2 - lon1

    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1)
        * math.cos(lat2)
        * math.sin(dlon / 2) ** 2
    )

    return earth_radius * 2 * math.asin(math.sqrt(a))


def get_name(item):
    name = item.get("CarParkName", {})

    if isinstance(name, dict):
        return name.get("Zh_tw", "")

    return name if isinstance(name, str) else ""


# ============================================================
# SOA 資料整理
# ============================================================

def get_soa_list(soa_data):

    if isinstance(soa_data, list):
        return soa_data

    if isinstance(soa_data, dict):
        return next(
            (v for v in soa_data.values() if isinstance(v, list)),
            []
        )

    raise ValueError("SOA 正規化資料格式錯誤")


# ============================================================
# TDX 基本資料整理
# ============================================================

def get_tdx_basic_list(tdx_info):

    # 目前下載器儲存的是 list
    if isinstance(tdx_info, list):
        return tdx_info

    # 同時相容原始 API 的 dict 格式
    if isinstance(tdx_info, dict):
        return tdx_info.get("CarParks", [])

    raise ValueError("TDX 基本資料格式錯誤")


def build_tdx_list(tdx_basic_list, availability_list=None):
    """
    整理 TDX 基本資料。

    availability_list 有提供時，合併即時車位資料。
    沒有提供時，只使用基本資料。
    """

    availability_list = availability_list or []

    availability_index = {
        normalize_id(item.get("CarParkID")): item
        for item in availability_list
        if item.get("CarParkID") is not None
    }

    tdx_list = []

    for item in tdx_basic_list:

        if not isinstance(item, dict):
            continue

        position = item.get("CarParkPosition") or {}

        lat = position.get("PositionLat")
        lon = position.get("PositionLon")

        if lat is None or lon is None:
            continue

        try:
            lat = float(lat)
            lon = float(lon)
        except (TypeError, ValueError):
            continue

        carpark_id = normalize_id(item.get("CarParkID"))

        if carpark_id is None:
            continue

        availability = availability_index.get(carpark_id)

        tdx_list.append({
            "id": carpark_id,
            "name": get_name(item),
            "address": item.get("Address", ""),
            "lat": lat,
            "lon": lon,

            "available": (
                availability.get("AvailableSpaces")
                if availability else None
            ),

            "collect_time": (
                availability.get("DataCollectTime")
                if availability else None
            ),
        })

    return tdx_list


# ============================================================
# 正式配對邏輯
# ============================================================

def build_confirmed_matches(mapping_list, soa_list, tdx_list):
    """依照人工確認的 UID 與 CarParkID 建立正式配對。"""

    soa_index = {
        item.get("parking_uid"): item
        for item in soa_list
        if item.get("parking_uid")
    }

    tdx_index = {
        normalize_id(item.get("id")): item
        for item in tdx_list
        if item.get("id") is not None
    }

    results = []
    warnings = []

    for mapping in mapping_list:

        soa_uid = mapping.get("soa_parking_uid")
        tdx_id = normalize_id(mapping.get("tdx_carpark_id"))

        soa = soa_index.get(soa_uid)
        tdx = tdx_index.get(tdx_id)

        if soa is None:
            warnings.append(f"找不到 SOA UID：{soa_uid}")
            continue

        if tdx is None:
            warnings.append(f"找不到 TDX CarParkID：{tdx_id}")
            continue

        soa_lat = soa.get("latitude")
        soa_lon = soa.get("longitude")

        distance = None
        distance_ncku = None

        if (
            soa_lat is not None
            and soa_lon is not None
        ):
            try:
                soa_lat = float(soa_lat)
                soa_lon = float(soa_lon)

                distance = round(
                    haversine(
                        soa_lat,
                        soa_lon,
                        tdx["lat"],
                        tdx["lon"]
                    ),
                    1
                )

                distance_ncku = round(
                    haversine(
                        NCKU_LAT,
                        NCKU_LON,
                        soa_lat,
                        soa_lon
                    ),
                    1
                )

            except (TypeError, ValueError):
                warnings.append(
                    f"SOA 座標格式錯誤：{soa_uid}"
                )

        results.append({
            "soa_parking_uid": soa_uid,
            "soa_parking_name": soa.get("parking_name", ""),
            "soa_address": soa.get("address", ""),
            "soa_regular_car_spaces": soa.get("regular_car_spaces"),

            "tdx_carpark_id": tdx_id,
            "tdx_parking_name": tdx["name"],
            "tdx_address": tdx["address"],

            # 正式配對只使用基本資料，不依賴即時車位
            "tdx_available_spaces": tdx["available"],
            "tdx_collect_time": tdx["collect_time"],

            "distance_between_sources_m": distance,
            "distance_to_ncku_m": distance_ncku,

            "match_status": "confirmed",
            "method": mapping.get("method", "manual_mapping"),
        })

    return results, warnings


# ============================================================
# 自動排程使用：更新正式配對
# ============================================================

def refresh_confirmed_matches():
    """
    只使用以下資料更新正式配對：

    1. SOA 正規化資料
    2. 人工確認的 parking_mapping.json
    3. TDX 基本資料

    不讀取 TDX 即時車位資料。
    不修改 parking_mapping.json。
    """

    print("\n========== 更新正式配對資料 ==========")

    soa_data = load_json(SOA_FILE)
    mapping_list = load_json(MAPPING_FILE)
    tdx_info = load_json(TDX_INFO_FILE)

    soa_list = get_soa_list(soa_data)
    tdx_basic_list = get_tdx_basic_list(tdx_info)

    if not isinstance(soa_list, list) or not soa_list:
        raise ValueError("SOA 正規化資料不存在或為空")

    if not isinstance(mapping_list, list) or not mapping_list:
        raise ValueError("人工配對資料不存在或為空")

    if not isinstance(tdx_basic_list, list) or not tdx_basic_list:
        raise ValueError("TDX 基本資料不存在或為空")

    # 只使用 TDX 基本資料
    tdx_list = build_tdx_list(tdx_basic_list)

    if not tdx_list:
        raise ValueError("TDX 沒有有效座標的停車場資料")

    confirmed_results, warnings = build_confirmed_matches(
        mapping_list,
        soa_list,
        tdx_list
    )

    # 防止異常資料造成正式配對結果被清空
    if not confirmed_results:
        raise ValueError(
            "正式配對結果為空，保留上一版配對資料"
        )

    # 寫入正式配對 JSON
    save_json_atomic(
        CONFIRMED_JSON_FILE,
        confirmed_results
    )

    # 寫入正式配對 CSV
    fields = list(confirmed_results[0].keys())

    save_csv_atomic(
        CONFIRMED_CSV_FILE,
        confirmed_results,
        fields
    )

    print("SOA 資料：", len(soa_list))
    print("人工配對資料：", len(mapping_list))
    print("TDX 基本資料：", len(tdx_basic_list))
    print("TDX 有效座標資料：", len(tdx_list))
    print("成功配對：", len(confirmed_results))
    print("配對警告：", len(warnings))

    for warning in warnings:
        print("配對警告：", warning)

    print("\n正式配對 JSON：")
    print(CONFIRMED_JSON_FILE)

    print("\n正式配對 CSV：")
    print(CONFIRMED_CSV_FILE)

    return {
        "success": True,
        "match_count": len(confirmed_results),
        "warning_count": len(warnings),
    }


# ============================================================
# 手動執行：候選配對分析
# ============================================================

def main():

    print("正在讀取資料...")

    # 先更新正式配對
    confirmed_result = refresh_confirmed_matches()

    print("\n正式配對更新完成：", confirmed_result)

    # 讀取候選分析所需資料
    soa_data = load_json(SOA_FILE)
    tdx_info = load_json(TDX_INFO_FILE)
    tdx_avail = load_json(TDX_AVAIL_FILE)

    soa_list = get_soa_list(soa_data)
    tdx_basic_list = get_tdx_basic_list(tdx_info)

    if not isinstance(tdx_avail, dict):
        raise ValueError("TDX 即時車位資料格式錯誤")

    tdx_avail_list = tdx_avail.get(
        "ParkingAvailabilities",
        []
    )

    print("SOA 資料：", len(soa_list))
    print("TDX 基本資料：", len(tdx_basic_list))
    print("TDX 即時資料：", len(tdx_avail_list))

    # 整理 TDX 基本資料與即時車位資料
    tdx_list = build_tdx_list(
        tdx_basic_list,
        tdx_avail_list
    )

    # ==================================================
    # 候選分析：搜尋成大周邊 SOA 停車場
    # ==================================================

    soa_candidates = []

    for item in soa_list:

        spaces = item.get("regular_car_spaces")
        lat = item.get("latitude")
        lon = item.get("longitude")

        if not isinstance(spaces, (int, float)) or spaces <= 0:
            continue

        if lat is None or lon is None:
            continue

        try:
            lat = float(lat)
            lon = float(lon)
        except (TypeError, ValueError):
            continue

        distance = haversine(
            NCKU_LAT,
            NCKU_LON,
            lat,
            lon
        )

        if distance <= SEARCH_RADIUS:
            soa_candidates.append({
                "name": item.get("parking_name", ""),
                "address": item.get("address", ""),
                "lat": lat,
                "lon": lon,
                "spaces": spaces,
                "distance_ncku": distance,
            })

    # ==================================================
    # 候選分析：計算 SOA 與 TDX 距離及名稱相似度
    # ==================================================

    results = []

    for soa in soa_candidates:

        for tdx in tdx_list:

            distance = haversine(
                soa["lat"],
                soa["lon"],
                tdx["lat"],
                tdx["lon"]
            )

            if distance > MATCH_RADIUS:
                continue

            score = similarity(
                soa["name"],
                tdx["name"]
            )

            results.append({
                "SOA名稱": soa["name"],
                "SOA地址": soa["address"],
                "TDX名稱": tdx["name"],
                "TDX地址": tdx["address"],
                "名稱相似度": round(score, 3),
                "座標距離_公尺": round(distance, 1),
                "距成大_公尺": round(soa["distance_ncku"], 1),
                "SOA一般車位": soa["spaces"],
                "TDX剩餘車位": tdx["available"],
                "TDX更新時間": tdx["collect_time"],
                "TDX_CarParkID": tdx["id"],
            })

    results.sort(
        key=lambda x: (
            x["SOA名稱"],
            x["座標距離_公尺"],
            -x["名稱相似度"]
        )
    )

    fields = [
        "SOA名稱",
        "SOA地址",
        "TDX名稱",
        "TDX地址",
        "名稱相似度",
        "座標距離_公尺",
        "距成大_公尺",
        "SOA一般車位",
        "TDX剩餘車位",
        "TDX更新時間",
        "TDX_CarParkID",
    ]

    save_csv_atomic(
        OUTPUT_FILE,
        results,
        fields
    )

    print("\n========== 候選分析結果 ==========")
    print("成大 1.5 公里內 SOA 停車場：", len(soa_candidates))
    print("TDX 有效座標基本資料：", len(tdx_list))
    print("500 公尺內候選配對組數：", len(results))

    print("\n候選清單已儲存：")
    print(OUTPUT_FILE)


if __name__ == "__main__":
    main()
