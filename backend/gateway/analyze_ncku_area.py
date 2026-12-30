
import json
import math
import re
from pathlib import Path


# ==================================================
# 路徑設定
# ==================================================

BASE_DIR = Path(__file__).resolve().parents[1]

NORMALIZED_FILE = (
    BASE_DIR / "data" / "processed" / "parking_normalized.json"
)

TDX_FILE = (
    BASE_DIR / "data" / "raw" / "tdx_parking_availability.json"
)


# ==================================================
# 成大光復校區中心座標
# ==================================================

NCKU_LAT = 22.9998
NCKU_LON = 120.2220

RADIUS_LIST = [1000, 1500]


# ==================================================
# 工具函式
# ==================================================

def load_json(file_path):
    with open(file_path, "r", encoding="utf-8") as file:
        return json.load(file)


def extract_list(data, possible_keys):
    if isinstance(data, list):
        return data

    if isinstance(data, dict):
        for key in possible_keys:
            if isinstance(data.get(key), list):
                return data[key]

    raise ValueError("無法從 JSON 找到預期的資料列表")


def haversine(lat1, lon1, lat2, lon2):
    """計算兩個座標之間的直線距離，單位：公尺。"""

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


def normalize_name(name):
    """簡化名稱，供 SOA 與 TDX 初步比對。"""

    if not isinstance(name, str):
        return ""

    name = name.strip()
    name = name.replace("臺", "台")
    name = re.sub(r"\s+", "", name)
    name = re.sub(r"[()（）_\-－、，,。]", "", name)

    return name


def get_tdx_name(item):
    name = item.get("CarParkName", {})

    if isinstance(name, dict):
        return name.get("Zh_tw", "")

    if isinstance(name, str):
        return name

    return ""


def has_regular_spaces(item):
    """判斷是否有一般小型車位。"""

    spaces = item.get("regular_spaces")

    return (
        isinstance(spaces, (int, float))
        and not isinstance(spaces, bool)
        and spaces > 0
    )


# ==================================================
# 主程式
# ==================================================

def main():

    print("正在讀取停車場資料...")

    if not NORMALIZED_FILE.exists():
        raise FileNotFoundError(
            f"找不到 SOA 資料：{NORMALIZED_FILE}"
        )

    if not TDX_FILE.exists():
        raise FileNotFoundError(
            f"找不到 TDX 資料：{TDX_FILE}"
        )

    normalized_data = load_json(NORMALIZED_FILE)
    tdx_data = load_json(TDX_FILE)

    parking_list = extract_list(
        normalized_data,
        ["data", "parking", "ParkingLots"]
    )

    tdx_list = extract_list(
        tdx_data,
        ["ParkingAvailabilities"]
    )

    print("SOA 正規化資料：", len(parking_list), "筆")
    print("TDX 即時資料：", len(tdx_list), "筆")

    # --------------------------------------------------
    # 建立 TDX 名稱索引
    # --------------------------------------------------

    tdx_name_index = {}

    for item in tdx_list:

        name = normalize_name(get_tdx_name(item))

        if name:
            tdx_name_index.setdefault(name, []).append(item)

    # --------------------------------------------------
    # 篩選有有效座標的 SOA 資料
    # --------------------------------------------------

    candidates = []

    for item in parking_list:

        lat = item.get("latitude")
        lon = item.get("longitude")

        if lat is None or lon is None:
            continue

        try:
            lat = float(lat)
            lon = float(lon)
        except (TypeError, ValueError):
            continue

        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue

        distance = haversine(
            NCKU_LAT,
            NCKU_LON,
            lat,
            lon
        )

        name = item.get("parking_name", "")
        normalized_name = normalize_name(name)

        matched_tdx = tdx_name_index.get(
            normalized_name, []
        )

        # 僅將唯一名稱匹配視為候選配對
        tdx_item = (
            matched_tdx[0]
            if len(matched_tdx) == 1
            else None
        )

        candidates.append({
            "name": name,
            "distance": distance,
            "type": item.get("parking_type"),
            "regular_spaces": item.get("regular_car_spaces"),
            "total_spaces": item.get("total_car_spaces"),
            "available": (
                tdx_item.get("AvailableSpaces")
                if tdx_item else None
            ),
            "tdx_name": (
                get_tdx_name(tdx_item)
                if tdx_item else None
            ),
            "match_count": len(matched_tdx),
        })

    candidates.sort(key=lambda x: x["distance"])

    # --------------------------------------------------
    # 各搜尋半徑統計
    # --------------------------------------------------

    print("\n========== 成大周邊停車場統計 ==========")

    for radius in RADIUS_LIST:

        nearby = [
            item for item in candidates
            if item["distance"] <= radius
        ]

        car_parking = [
            item for item in nearby
            if has_regular_spaces(item)
        ]

        matched = [
            item for item in car_parking
            if item["match_count"] == 1
        ]

        unknown = [
            item for item in matched
            if not isinstance(item["available"], (int, float))
            or isinstance(item["available"], bool)
            or item["available"] < 0
        ]

        print(f"\n搜尋半徑：{radius} 公尺")
        print("停車場總數：", len(nearby))
        print("具有一般小型車位：", len(car_parking))
        print("小型車停車場 TDX 配對成功：", len(matched))
        print("配對後空位未知：", len(unknown))

    # --------------------------------------------------
    # 1.5 公里內詳細清單
    # --------------------------------------------------

    print("\n========== 1.5 公里內小型車停車場清單 ==========")

    nearby = [
        item for item in candidates
        if item["distance"] <= 1500
    ]

    car_parking = [
        item for item in nearby
        if has_regular_spaces(item)
    ]

    print("具有一般小型車位的停車場：", len(car_parking))

    for item in car_parking:

        if item["match_count"] == 1:
            tdx_status = f"TDX 空位：{item['available']}"
        elif item["match_count"] > 1:
            tdx_status = "TDX 名稱比對不唯一"
        else:
            tdx_status = "沒有名稱配對"

        print(
            f"{item['name']} | "
            f"距離：{item['distance']:.0f} 公尺 | "
            f"一般小型車位：{item['regular_spaces']} | "
            f"類型：{item['type']} | "
            f"{tdx_status}"
        )

    print("\n分析完成！")


if __name__ == "__main__":
    main()
