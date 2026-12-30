
import json

from pathlib import Path


BASE_DIR = Path(__file__).resolve().parents[1]
RAW_DIR = BASE_DIR / "data" / "raw"

FILES = {
    "公有免費停車場": "tainan_public_free.json",
    "公有收費停車場": "tainan_public_paid.json",
    "民營停車場": "tainan_parking.json"
}

TIME_KEYWORDS = [
    "time",
    "date",
    "update",
    "modify",
    "modified",
    "updated",
    "refresh",
    "collect",
    "publish"
]


def find_time_fields(data, prefix=""):
    """遞迴尋找名稱可能與時間有關的欄位"""

    results = []

    if isinstance(data, dict):

        for key, value in data.items():

            current_path = f"{prefix}.{key}" if prefix else key

            if any(
                keyword in key.lower()
                for keyword in TIME_KEYWORDS
            ):
                results.append((current_path, value))

            results.extend(
                find_time_fields(value, current_path)
            )

    elif isinstance(data, list) and data:

        results.extend(
            find_time_fields(data[0], f"{prefix}[0]")
        )

    return results


def inspect_file(name, filename):

    path = RAW_DIR / filename

    print("\n" + "=" * 60)
    print(name)
    print("=" * 60)

    if not path.exists():
        print(f"找不到檔案：{path}")
        return

    with open(path, "r", encoding="utf-8") as file:
        data = json.load(file)

    print("最外層資料型態：", type(data).__name__)

    if isinstance(data, list):
        print("資料筆數：", len(data))

        if not data:
            print("資料為空")
            return

        sample = data[0]

    elif isinstance(data, dict):
        print("最外層欄位：", list(data.keys()))
        sample = data

    else:
        print("非預期資料格式")
        return

    print("\n第一筆資料欄位：")

    if isinstance(sample, dict):
        print(list(sample.keys()))

    print("\n可能的時間相關欄位：")

    time_fields = find_time_fields(sample)

    if time_fields:
        for key, value in time_fields:
            print(f"{key}: {value}")
    else:
        print("第一筆資料中沒有找到時間相關欄位")


def main():

    for name, filename in FILES.items():
        inspect_file(name, filename)


if __name__ == "__main__":
    main()
