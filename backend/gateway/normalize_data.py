
import json
import csv
import hashlib

from pathlib import Path
from datetime import datetime, timezone


# ==================================================
# 1. 專案路徑
# ==================================================

BASE_DIR = Path(__file__).resolve().parents[1]

RAW_DIR = BASE_DIR / "data" / "raw"
PROCESSED_DIR = BASE_DIR / "data" / "processed"

PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

METADATA_FILE = RAW_DIR / "soa_download_metadata.json"


# ==================================================
# 2. 資料來源設定
# ==================================================

SOURCES = [
    {
        "file": "tainan_public_free.json",
        "source": "public_free",
        "metadata_key": "公有免費停車場",
        "mapping": {
            "id": "停車場代碼",
            "name": "停車場名稱",
            "type": "停車場型態",
            "address": "停車場地址",
            "phone": "停車場電話",
            "available": "即時車位",
            "car": "一般小型車數量",
            "disabled_car": "身障者小型車數量",
            "family_car": "婦幼者小型車數量",
            "green_car": "綠能小型車數量",
            "large": "一般大型車數量",
            "motorcycle": "一般機車數量",
            "disabled_motorcycle": "身障者機車數量",
            "fee": "收費費率",
            "charge_time": "收費時間",
            "coordinate": "經緯度",
        },
    },
    {
        "file": "tainan_public_paid.json",
        "source": "public_paid",
        "metadata_key": "公有收費停車場",
        "mapping": {
            "id": "停車場代碼",
            "name": "停車場名稱",
            "type": "停車場型態",
            "address": "停車場地址",
            "phone": "停車場電話",
            "available": "即時車位",
            "car": "一般小型車數量",
            "disabled_car": "身障者小型車數量",
            "family_car": "婦幼者小型車數量",
            "green_car": "綠能小型車數量",
            "large": "一般大型車數量",
            "motorcycle": "一般機車數量",
            "disabled_motorcycle": "身障者機車數量",
            "fee": "收費費率",
            "charge_time": "收費時間",
            "coordinate": "經緯度",
        },
    },
    {
        "file": "tainan_parking.json",
        "source": "private",
        "metadata_key": "民營停車場",
        "mapping": {
            "id": "code",
            "name": "name",
            "type": "typeName",
            "address": "address",
            "phone": "tel",
            "available": "remaincar",
            "car": "carvalue",
            "disabled_car": "carDisvalue",
            "family_car": "carWomanvalue",
            "green_car": "carGreenvalue",
            "large": "largeCarvalue",
            "motorcycle": "motovalue",
            "disabled_motorcycle": "motoDisvalue",
            "fee": "chargeFee",
            "charge_time": "chargeTime",
            "coordinate": "lnglat",
        },
    },
]


# ==================================================
# 3. 時間管理
# ==================================================

def get_current_time():
    """取得目前帶有時區的時間"""

    return datetime.now(timezone.utc).astimezone().isoformat(
        timespec="seconds"
    )


def load_metadata():
    """讀取 SOA 原始資料下載紀錄"""

    if not METADATA_FILE.exists():
        print("警告：找不到 SOA 更新紀錄檔")
        return {}

    try:
        with open(METADATA_FILE, "r", encoding="utf-8") as file:
            data = json.load(file)

        return data if isinstance(data, dict) else {}

    except (OSError, json.JSONDecodeError):
        print("警告：SOA 更新紀錄檔讀取失敗")
        return {}


# ==================================================
# 4. 數值轉換
# ==================================================

def to_number(value):
    """將資料轉成數字，無效值回傳 None。"""

    if value is None or value == "":
        return None

    try:
        number = float(value)

        if number.is_integer():
            return int(number)

        return number

    except (ValueError, TypeError):
        return None


def sum_fields(record, field_names):
    """加總指定欄位，忽略缺失或無效值。"""

    values = []

    for field in field_names:
        value = to_number(record.get(field))

        if value is not None and value >= 0:
            values.append(value)

    if not values:
        return None

    return sum(values)


# ==================================================
# 5. 座標解析
# ==================================================

def parse_coordinate(value):
    """
    原始座標格式：
    緯度，經度

    同時支援中文逗號與英文逗號。
    """

    if not value:
        return None, None

    try:
        coordinate = str(value).replace("，", ",")
        parts = coordinate.split(",")

        if len(parts) != 2:
            return None, None

        latitude = float(parts[0].strip())
        longitude = float(parts[1].strip())

        if not (-90 <= latitude <= 90):
            return None, None

        if not (-180 <= longitude <= 180):
            return None, None

        return latitude, longitude

    except (ValueError, TypeError):
        return None, None


# ==================================================
# 6. 建立唯一識別碼
# ==================================================

def create_uid(source, original_id, name, address):

    raw = f"{source}_{original_id}_{name}_{address}"

    digest = hashlib.sha1(
        raw.encode("utf-8")
    ).hexdigest()[:10]

    return f"{source}_{digest}"


# ==================================================
# 7. 讀取 JSON
# ==================================================

def load_json(file_path):

    with open(file_path, "r", encoding="utf-8") as file:
        data = json.load(file)

    if isinstance(data, dict):
        return data.get("data", [])

    if isinstance(data, list):
        return data

    return []


# ==================================================
# 8. 正規化單筆資料
# ==================================================

def normalize_record(
    record,
    source_config,
    normalized_at,
    source_metadata
):

    mapping = source_config["mapping"]
    source = source_config["source"]

    original_id = record.get(mapping["id"])
    name = record.get(mapping["name"])
    parking_type = record.get(mapping["type"])
    address = record.get(mapping["address"])
    phone = record.get(mapping["phone"])

    latitude, longitude = parse_coordinate(
        record.get(mapping["coordinate"])
    )

    # --------------------------------------------------
    # 即時空位：-1 代表未知，不代表 0
    # --------------------------------------------------

    available_spaces = to_number(
        record.get(mapping["available"])
    )

    if available_spaces is not None and available_spaces < 0:
        available_spaces = None

    # --------------------------------------------------
    # 車位數量
    # --------------------------------------------------

    regular_car_spaces = to_number(
        record.get(mapping["car"])
    )

    disabled_car_spaces = to_number(
        record.get(mapping["disabled_car"])
    )

    family_car_spaces = to_number(
        record.get(mapping["family_car"])
    )

    green_car_spaces = to_number(
        record.get(mapping["green_car"])
    )

    total_car_spaces = sum_fields(
        record,
        [
            mapping["car"],
            mapping["disabled_car"],
            mapping["family_car"],
            mapping["green_car"],
        ],
    )

    large_spaces = sum_fields(
        record,
        [mapping["large"]],
    )

    motorcycle_spaces = sum_fields(
        record,
        [
            mapping["motorcycle"],
            mapping["disabled_motorcycle"],
        ],
    )

    # --------------------------------------------------
    # 唯一識別碼
    # --------------------------------------------------

    parking_uid = create_uid(
        source,
        original_id,
        name,
        address,
    )

    # --------------------------------------------------
    # 來源時間資訊
    # --------------------------------------------------

    fetched_at = source_metadata.get("fetched_at")

    # SOA 目前沒有確認可用的官方來源更新時間
    source_update_time = source_metadata.get(
        "source_update_time"
    )

    # --------------------------------------------------
    # 輸出正規化資料
    # --------------------------------------------------

    return {
        "parking_uid": parking_uid,
        "original_id": original_id,
        "parking_name": name,
        "parking_type": parking_type,
        "address": address,
        "phone": phone,

        "latitude": latitude,
        "longitude": longitude,
        "coordinate_valid": (
            latitude is not None and longitude is not None
        ),

        "total_car_spaces": total_car_spaces,
        "regular_car_spaces": regular_car_spaces,
        "disabled_car_spaces": disabled_car_spaces,
        "family_car_spaces": family_car_spaces,
        "green_car_spaces": green_car_spaces,

        "large_spaces": large_spaces,
        "motorcycle_spaces": motorcycle_spaces,

        "available_spaces": available_spaces,

        "charge_fee_raw": record.get(mapping["fee"]),
        "charge_time": record.get(mapping["charge_time"]),

        # 資料來源
        "source": source,

        # 時間管理
        "fetched_at": fetched_at,
        "source_update_time": source_update_time,
        "normalized_at": normalized_at,

        # 舊欄位相容：暫時保留
        "updated_at": normalized_at,
    }


# ==================================================
# 9. 安全寫入 JSON
# ==================================================

def save_json_atomic(output_path, data):

    temp_path = output_path.with_suffix(
        output_path.suffix + ".tmp"
    )

    with open(temp_path, "w", encoding="utf-8") as file:
        json.dump(
            data,
            file,
            ensure_ascii=False,
            indent=4,
        )

    temp_path.replace(output_path)


# ==================================================
# 10. 執行正規化
# ==================================================

def main():

    all_records = []

    print("=" * 50)
    print("Smart Parking - Data Normalization")
    print("=" * 50)

    # 本次正規化共用同一個時間
    normalized_at = get_current_time()

    # 讀取 SOA 下載紀錄
    metadata = load_metadata()

    for source_config in SOURCES:

        file_path = RAW_DIR / source_config["file"]

        if not file_path.exists():
            print(f"找不到檔案：{file_path}")
            continue

        raw_records = load_json(file_path)

        # 取得該來源的下載紀錄
        source_metadata = metadata.get(
            source_config["metadata_key"],
            {}
        )

        if not isinstance(source_metadata, dict):
            source_metadata = {}

        normalized_records = []

        for record in raw_records:

            if not isinstance(record, dict):
                continue

            normalized = normalize_record(
                record,
                source_config,
                normalized_at,
                source_metadata,
            )

            normalized_records.append(normalized)

        all_records.extend(normalized_records)

        print(
            f"{source_config['source']}: "
            f"{len(normalized_records)} 筆"
        )

        print(
            f"  原始資料取得時間："
            f"{source_metadata.get('fetched_at')}"
        )

    # ==================================================
    # 11. 資料品質統計
    # ==================================================

    total_count = len(all_records)

    valid_coordinates = sum(
        1 for r in all_records
        if r["coordinate_valid"]
    )

    invalid_coordinates = (
        total_count - valid_coordinates
    )

    unknown_available = sum(
        1 for r in all_records
        if r["available_spaces"] is None
    )

    uid_list = [
        r["parking_uid"] for r in all_records
    ]

    duplicate_uid = (
        len(uid_list) - len(set(uid_list))
    )

    # ==================================================
    # 12. 輸出 JSON
    # ==================================================

    json_path = (
        PROCESSED_DIR / "parking_normalized.json"
    )

    save_json_atomic(
        json_path,
        all_records
    )

    # ==================================================
    # 13. 輸出 CSV
    # ==================================================

    csv_path = (
        PROCESSED_DIR / "parking_normalized.csv"
    )

    if all_records:

        fieldnames = list(all_records[0].keys())

        temp_csv_path = csv_path.with_suffix(
            csv_path.suffix + ".tmp"
        )

        with open(
            temp_csv_path,
            "w",
            encoding="utf-8-sig",
            newline="",
        ) as file:

            writer = csv.DictWriter(
                file,
                fieldnames=fieldnames,
            )

            writer.writeheader()
            writer.writerows(all_records)

        temp_csv_path.replace(csv_path)

    # ==================================================
    # 14. 顯示結果
    # ==================================================

    print("\n" + "=" * 50)
    print("資料正規化結果")
    print("=" * 50)

    print(f"正規化時間：{normalized_at}")
    print(f"總資料筆數：{total_count}")
    print(f"有效座標：{valid_coordinates}")
    print(f"無效座標：{invalid_coordinates}")
    print(f"未知即時空位：{unknown_available}")
    print(f"重複 UID：{duplicate_uid}")

    print("\n輸出檔案：")
    print(json_path)
    print(csv_path)

    print("\n正規化完成！")

    return {
        "success": True,
        "record_count": total_count,
        "normalized_at": normalized_at,
    }


if __name__ == "__main__":
    main()
