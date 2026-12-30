
import requests
from pathlib import Path
from dotenv import load_dotenv
import os

# 取得專案根目錄
BASE_DIR = Path(__file__).resolve().parents[1]

# 載入 .env
load_dotenv(BASE_DIR / ".env")

CLIENT_ID = os.getenv("TDX_CLIENT_ID")
CLIENT_SECRET = os.getenv("TDX_CLIENT_SECRET")

TOKEN_URL = (
    "https://tdx.transportdata.tw/auth/realms/"
    "TDXConnect/protocol/openid-connect/token"
)


def get_access_token():

    if not CLIENT_ID or not CLIENT_SECRET:
        raise ValueError(
            "找不到 TDX Client ID 或 Client Secret，請檢查 .env"
        )

    response = requests.post(
        TOKEN_URL,
        headers={
            "Content-Type": "application/x-www-form-urlencoded"
        },
        data={
            "grant_type": "client_credentials",
            "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET,
        },
        timeout=30,
    )

    response.raise_for_status()

    result = response.json()

    return result["access_token"]


if __name__ == "__main__":

    try:
        token = get_access_token()

        print("TDX 認證成功！")
        print("Access Token 已取得。")
        print("Token 長度：", len(token))

    except Exception as error:
        print("TDX 認證失敗：", error)
