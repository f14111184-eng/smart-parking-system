
import json
import uuid
from pathlib import Path

import requests

from config import (
    MN_CSE_BASE_URL,
    ONEM2M_ORIGIN
)

from gateway.fee_snapshot_compare import (
    compare_fee_snapshots,
)

from gateway.fee_snapshot_validator import (
    validate_fee_snapshot,
)


# ==========================================
# 專案與 MN-CSE 設定
# ==========================================

PROJECT_ROOT = Path(__file__).resolve().parent.parent

DATA_FILE = (
    PROJECT_ROOT
    / "data"
    / "processed"
    / "fee_snapshot.json"
)

CONTAINER_URL = (
    f"{MN_CSE_BASE_URL.rstrip('/')}/SmartParking/FeeData"
    if MN_CSE_BASE_URL else None
)

LATEST_URL = (
    f"{CONTAINER_URL}/la"
    if CONTAINER_URL else None
)

REQUEST_TIMEOUT = 15

# FeeData Container 的總容量設定為 1 MB
# 此處限制單筆 CIN 不超過 1 MB
MAX_CONTENT_SIZE = 1_000_000


# ==========================================
# HTTP Headers
# ==========================================

def get_headers():

    if not ONEM2M_ORIGIN:
        raise ValueError("ONEM2M_ORIGIN 尚未設定")

    return {
        "X-M2M-Origin": ONEM2M_ORIGIN,
        "X-M2M-RI": f"fee-{uuid.uuid4().hex[:12]}",
        "Accept": "application/json",
    }


# ==========================================
# 檢查 MN-CSE 設定
# ==========================================

def validate_mn_cse_config():

    if not MN_CSE_BASE_URL:
        raise ValueError(
            "MN_CSE_BASE_URL 尚未設定，請檢查 .env"
        )

    if not ONEM2M_ORIGIN:
        raise ValueError(
            "ONEM2M_ORIGIN 尚未設定，請檢查 .env"
        )

    if not CONTAINER_URL or not LATEST_URL:
        raise ValueError(
            "MN-CSE FeeData URL 設定錯誤"
        )


# ==========================================
# 讀取本地 FeeData
# ==========================================

def load_fee_snapshot():

    if not DATA_FILE.exists():
        raise FileNotFoundError(
            f"找不到 FeeData 檔案：{DATA_FILE}"
        )

    with open(DATA_FILE, "r", encoding="utf-8") as f:
        fee_snapshot = json.load(f)

    validate_fee_snapshot(fee_snapshot)

    print("本機 FeeData 完整驗證通過")

    return fee_snapshot


# ==========================================
# 讀取 MN-CSE 最新 FeeData CIN
# ==========================================

def read_latest_fee_snapshot():

    validate_mn_cse_config()

    print("\n正在讀取 MN-CSE 最新 FeeData...")

    try:

        response = requests.get(
            LATEST_URL,
            headers=get_headers(),
            timeout=REQUEST_TIMEOUT,
        )

    except requests.exceptions.RequestException as exc:

        raise RuntimeError(
            f"連線 MN-CSE 讀取 FeeData 失敗：{exc}"
        ) from exc

    if response.status_code == 404:

        print("MN-CSE 尚無 FeeData CIN")

        return None

    if not response.ok:

        raise RuntimeError(
            f"讀取 MN-CSE FeeData 失敗："
            f"HTTP {response.status_code}，{response.text}"
        )

    try:

        result = response.json()

    except ValueError as exc:

        raise RuntimeError(
            "MN-CSE FeeData 回應不是有效 JSON"
        ) from exc

    cin = result.get("m2m:cin")

    if not isinstance(cin, dict):
        raise RuntimeError(
            "MN-CSE 回應缺少有效的 m2m:cin"
        )

    content = cin.get("con")

    if isinstance(content, str):

        try:

            snapshot = json.loads(content)

        except json.JSONDecodeError as exc:

            raise RuntimeError(
                "FeeData CIN 內容不是有效 JSON"
            ) from exc

    elif isinstance(content, dict):

        snapshot = content

    else:

        raise RuntimeError(
            "FeeData CIN con 格式不正確"
        )

    validate_fee_snapshot(snapshot)

    print("MN-CSE FeeData 完整驗證通過")
    print("CIN Resource Name：", cin.get("rn"))
    print("CIN Resource ID：", cin.get("ri"))

    return snapshot


# ==========================================
# 發布 FeeData CIN 至 MN-CSE
# ==========================================

def post_fee_snapshot(fee_snapshot):

    validate_mn_cse_config()

    validate_fee_snapshot(fee_snapshot)

    content = json.dumps(
        fee_snapshot,
        ensure_ascii=False,
        separators=(",", ":"),
    )

    content_size = len(content.encode("utf-8"))

    if content_size > MAX_CONTENT_SIZE:

        raise ValueError(
            f"FeeData 大小 {content_size} bytes，"
            f"超過單筆內容上限 {MAX_CONTENT_SIZE} bytes"
        )

    payload = {
        "m2m:cin": {
            "con": content
        }
    }

    headers = get_headers()

    headers["Content-Type"] = "application/json;ty=4"

    print("\n========== MN-CSE FeeData 上傳 ==========")

    print(f"目標 Container：{CONTAINER_URL}")

    print(f"資料筆數：{len(fee_snapshot['fees'])}")

    print(f"資料大小：{content_size} bytes")

    print("正在上傳...")

    try:

        response = requests.post(
            CONTAINER_URL,
            headers=headers,
            json=payload,
            timeout=REQUEST_TIMEOUT,
        )

    except requests.exceptions.RequestException as exc:

        raise RuntimeError(
            f"MN-CSE FeeData 上傳通訊失敗：{exc}"
        ) from exc

    print(f"HTTP Status：{response.status_code}")

    rsc = response.headers.get("X-M2M-RSC")

    print(f"oneM2M RSC：{rsc}")

    try:

        result = response.json()

    except ValueError:

        result = {}

    if response.status_code == 201 and rsc == "2001":

        cin = result.get("m2m:cin")

        if not isinstance(cin, dict):

            raise RuntimeError(
                "MN-CSE 回應成功，但缺少 m2m:cin"
            )

        print("\nMN-CSE FeeData 上傳成功！")

        print(f"CIN Resource Name：{cin.get('rn')}")

        print(f"CIN Resource ID：{cin.get('ri')}")

        print(f"Content Size：{cin.get('cs')} bytes")

        return cin

    print("\nMN-CSE FeeData 上傳失敗！")

    print(response.text)

    response.raise_for_status()

    raise RuntimeError(
        "MN-CSE FeeData oneM2M 上傳失敗"
    )


# ==========================================
# 比較並決定是否發布
# ==========================================

def upload_fee_data(fee_snapshot=None):

    validate_mn_cse_config()

    if fee_snapshot is None:

        fee_snapshot = load_fee_snapshot()

    validate_fee_snapshot(fee_snapshot)

    print("\n========== MN-CSE FeeData 快照比較 ==========")

    old_snapshot = read_latest_fee_snapshot()

    comparison = compare_fee_snapshots(
        old_snapshot,
        fee_snapshot,
    )

    print("是否需要發布：", comparison["changed"])

    print("判斷原因：", comparison["reason"])

    print("新增筆數：", len(comparison["added"]))

    print("刪除筆數：", len(comparison["removed"]))

    print("修改筆數：", len(comparison["modified"]))

    if not comparison["changed"]:

        print("FeeData 沒有實質變更，跳過上傳。")

        return {
            "published": False,
            "reason": comparison["reason"],
            "comparison": comparison,
            "cin": None,
        }

    cin = post_fee_snapshot(fee_snapshot)

    return {
        "published": True,
        "reason": comparison["reason"],
        "comparison": comparison,
        "cin": cin,
    }


# ==========================================
# 執行測試
# ==========================================

if __name__ == "__main__":

    result = upload_fee_data()

    print("\n========== 執行結果 ==========")

    print("是否成功發布：", result["published"])

    print("判斷原因：", result["reason"])
