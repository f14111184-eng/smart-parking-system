
import os
from pathlib import Path
from dotenv import load_dotenv

# ==========================================
# 專案路徑
# ==========================================

PROJECT_ROOT = Path(__file__).resolve().parent

load_dotenv(PROJECT_ROOT / ".env")


# ==========================================
# FastAPI Server 設定
# ==========================================

API_HOST = os.getenv("API_HOST", "127.0.0.1")
API_PORT = int(os.getenv("API_PORT", "8000"))
PARKING_READ_ONLY = os.getenv("PARKING_READ_ONLY", "1") != "0"

API_CALLBACK_HOST = os.getenv(
    "API_CALLBACK_HOST",
    "127.0.0.1"
)

API_LAN_HOST = os.getenv(
    "API_LAN_HOST",
    "127.0.0.1"
)

ONEM2M_NOTIFICATION_URL = (
    os.getenv("ONEM2M_NOTIFICATION_URL")
    or f"http://{API_CALLBACK_HOST}:{API_PORT}/api/notifications"
)


# ==========================================
# oneM2M 設定
# ==========================================

# IN-CSE：FastAPI 的跨 CSE 存取入口
ONEM2M_BASE_URL = os.getenv(
    "ONEM2M_BASE_URL",
    ""
)

# MN-CSE：正式資料儲存節點
MN_CSE_BASE_URL = os.getenv(
    "MN_CSE_BASE_URL",
    ""
)

ONEM2M_ORIGIN = os.getenv(
    "ONEM2M_ORIGIN",
    ""
)
ONEM2M_CROSS_CSE_PATH = os.getenv(
    "ONEM2M_CROSS_CSE_PATH", "/~/mn-cse/mn-name/SmartParking"
)


# ==========================================
# 自動刷新設定
# ==========================================

REFRESH_INTERVAL = int(
    os.getenv("REFRESH_INTERVAL", "300")
)


# ==========================================
# 設定檢查
# ==========================================

def show_config():

    print("\n========== SmartParking 設定 ==========")

    print(f"API Host：{API_HOST}")
    print(f"API Port：{API_PORT}")

    print(f"Windows VMnet8 IP：{API_CALLBACK_HOST}")
    print(f"Windows LAN IP：{API_LAN_HOST}")

    print(f"IN-CSE URL：{ONEM2M_BASE_URL}")
    print(f"MN-CSE URL：{MN_CSE_BASE_URL}")

    print(f"Notification URL：{ONEM2M_NOTIFICATION_URL}")

    print(f"自動刷新間隔：{REFRESH_INTERVAL} 秒")

    print("=======================================\n")


if __name__ == "__main__":
    show_config()
