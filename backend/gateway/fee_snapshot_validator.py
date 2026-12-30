
import json
from datetime import datetime
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SCHEMA_DIR = PROJECT_ROOT / "schemas"

RECORD_SCHEMA_PATH = SCHEMA_DIR / "FeeData_Record_Schema.json"
SNAPSHOT_SCHEMA_PATH = SCHEMA_DIR / "FeeData_Snapshot_Schema.json"

SENTINEL_VALUES = {
    "null",
    "undefined",
    "unknown",
    "n/a",
    "none",
}

RECOGNIZED_MODES = {
    "hourly",
    "tiered",
    "per_entry",
    "monthly",
    "free",
}


def load_schema(path):
    """讀取並檢查 JSON Schema。"""

    with path.open("r", encoding="utf-8") as f:
        schema = json.load(f)

    Draft202012Validator.check_schema(schema)

    return schema


def is_valid_text(value):
    """檢查必須有效的文字欄位。"""

    if not isinstance(value, str):
        return False

    cleaned = value.strip()

    if not cleaned:
        return False

    if cleaned.casefold() in SENTINEL_VALUES:
        return False

    return True


def add_error(errors, path, message):
    errors.append(f"{path}: {message}")


def validate_record_rules(record, index, errors):
    """檢查單筆紀錄的應用層規則。"""

    prefix = f"fees[{index}]"

    # 1. 必要文字欄位
    if not is_valid_text(record.get("parking_uid")):
        add_error(errors, f"{prefix}.parking_uid", "必須是有效的非空文字")

    source = record.get("source")

    if isinstance(source, dict):
        if not is_valid_text(source.get("name")):
            add_error(errors, f"{prefix}.source.name", "必須是有效的非空文字")

    revision = record.get("revision")

    if revision is not None and not is_valid_text(revision):
        add_error(errors, f"{prefix}.revision", "必須是有效文字或 null")

    # 2. 費率規則
    rules = record.get("fee_rules")

    if not isinstance(rules, dict):
        return

    mode = rules.get("mode")
    plan = record.get("plan")

    first = rules.get("first")
    subsequent = rules.get("subsequent")

    entry_amount = rules.get("entry_amount_twd")
    monthly_amount = rules.get("monthly_amount_twd")

    # 3. 收費方案與模式相容性
    if plan == "temporary" and mode == "monthly":
        add_error(
            errors,
            f"{prefix}.fee_rules.mode",
            "temporary 不可使用 monthly 模式"
        )

    if plan == "monthly" and mode not in {"monthly", "unknown"}:
        add_error(
            errors,
            f"{prefix}.fee_rules.mode",
            "monthly 方案只能使用 monthly 或 unknown 模式"
        )

    # 4. 級距只適用於 hourly / tiered
    if mode not in {"hourly", "tiered"}:
        if first is not None:
            add_error(
                errors,
                f"{prefix}.fee_rules.first",
                "只有 hourly / tiered 模式可以設定 first"
            )

        if subsequent is not None:
            add_error(
                errors,
                f"{prefix}.fee_rules.subsequent",
                "只有 hourly / tiered 模式可以設定 subsequent"
            )

    # 5. hourly 的級距單位固定為 60 分鐘
    if mode == "hourly":
        for field_name, segment in [
            ("first", first),
            ("subsequent", subsequent),
        ]:
            if isinstance(segment, dict):
                if segment.get("unit_minutes") != 60:
                    add_error(
                        errors,
                        f"{prefix}.fee_rules.{field_name}.unit_minutes",
                        "hourly 模式的級距必須為 60 分鐘"
                    )

    # 6. 按次金額只適用於 per_entry
    if mode != "per_entry" and entry_amount is not None:
        add_error(
            errors,
            f"{prefix}.fee_rules.entry_amount_twd",
            "只有 per_entry 模式可以設定按次金額"
        )

    # 7. 月租金額只適用於 monthly
    if mode != "monthly" and monthly_amount is not None:
        add_error(
            errors,
            f"{prefix}.fee_rules.monthly_amount_twd",
            "只有 monthly 模式可以設定月租金額"
        )

    # 8. Recognizable mode 必須有原始費率文字與 evidence
    if mode in RECOGNIZED_MODES:
        raw_fee = record.get("charge_fee_raw")
        evidence = record.get("evidence")

        if not isinstance(raw_fee, str) or not raw_fee.strip():
            add_error(
                errors,
                f"{prefix}.charge_fee_raw",
                "可辨識費率必須保留非空的原始費率文字"
            )

        if not isinstance(evidence, list) or len(evidence) == 0:
            add_error(
                errors,
                f"{prefix}.evidence",
                "可辨識費率必須至少有一筆 evidence"
            )

    # 9. unknown mode 只能搭配 unknown / conflict
    if mode == "unknown":
        if record.get("fee_status") not in {"unknown", "conflict"}:
            add_error(
                errors,
                f"{prefix}.fee_status",
                "unknown 模式只能搭配 unknown 或 conflict"
            )

    # 10. confirmed 必須有明確車種且沒有 unresolved
    if record.get("fee_status") == "confirmed":
        if record.get("vehicle_type") == "unknown":
            add_error(
                errors,
                f"{prefix}.vehicle_type",
                "confirmed 不允許 unknown 車種"
            )

        unresolved = record.get("unresolved")

        if unresolved != []:
            add_error(
                errors,
                f"{prefix}.unresolved",
                "confirmed 的 unresolved 必須是空陣列"
            )

    # 11. 每日上限與 cap_status
    cap_status = rules.get("cap_status")
    daily_cap = rules.get("daily_cap_twd")

    if cap_status == "limited" and daily_cap is None:
        add_error(
            errors,
            f"{prefix}.fee_rules.daily_cap_twd",
            "limited 必須提供每日上限金額"
        )

    if cap_status != "limited" and daily_cap is not None:
        add_error(
            errors,
            f"{prefix}.fee_rules.daily_cap_twd",
            "非 limited 狀態不可設定每日上限金額"
        )

    # 12. free / monthly 不適用每日上限與跨日政策
    if mode in {"free", "monthly"}:
        if cap_status != "not_applicable":
            add_error(
                errors,
                f"{prefix}.fee_rules.cap_status",
                "free / monthly 模式必須為 not_applicable"
            )

        if daily_cap is not None:
            add_error(
                errors,
                f"{prefix}.fee_rules.daily_cap_twd",
                "free / monthly 模式不可設定每日上限"
            )

        if rules.get("midnight_policy") != "not_applicable":
            add_error(
                errors,
                f"{prefix}.fee_rules.midnight_policy",
                "free / monthly 模式必須為 not_applicable"
            )

    # 13. 有效期間起訖檢查
    effective_from = record.get("effective_from")
    effective_until = record.get("effective_until")

    if effective_from is not None and effective_until is not None:
        try:
            start = datetime.fromisoformat(
                effective_from.replace("Z", "+00:00")
            )
            end = datetime.fromisoformat(
                effective_until.replace("Z", "+00:00")
            )

            if start >= end:
                add_error(
                    errors,
                    f"{prefix}.effective_until",
                    "有效期間結束時間必須晚於開始時間"
                )

        except (ValueError, TypeError):
            pass

    # 14. 校訂資料必須對應原始紀錄
    corrections = record.get("corrections")

    if isinstance(corrections, list):
        identity_fields = [
            "parking_uid",
            "vehicle_type",
            "plan",
            "charge_fee_raw",
            "charge_time_raw",
        ]

        for correction_index, correction in enumerate(corrections):
            correction_prefix = (
                f"{prefix}.corrections[{correction_index}]"
            )

            if not isinstance(correction, dict):
                continue

            for field in identity_fields:
                if correction.get(field) != record.get(field):
                    add_error(
                        errors,
                        f"{correction_prefix}.{field}",
                        "校訂資料必須與原始紀錄一致"
                    )

            if not is_valid_text(correction.get("source")):
                add_error(
                    errors,
                    f"{correction_prefix}.source",
                    "校訂來源必須是有效文字"
                )

            if not is_valid_text(correction.get("revision")):
                add_error(
                    errors,
                    f"{correction_prefix}.revision",
                    "校訂 revision 必須是有效文字"
                )


def validate_fee_snapshot(snapshot):
    """
    完整驗證 FeeData Snapshot。

    包含：
    1. Snapshot JSON Schema
    2. Record JSON Schema
    3. 應用層規則
    4. UID + vehicle_type + plan 唯一性

    驗證失敗時拋出 ValueError。
    """

    record_schema = load_schema(RECORD_SCHEMA_PATH)
    snapshot_schema = load_schema(SNAPSHOT_SCHEMA_PATH)

    format_checker = FormatChecker()

    errors = []

    # 1. Snapshot Schema
    snapshot_validator = Draft202012Validator(
        snapshot_schema,
        format_checker=format_checker
    )

    for error in snapshot_validator.iter_errors(snapshot):
        path = "$"

        for part in error.absolute_path:
            path += (
                f"[{part}]"
                if isinstance(part, int)
                else f".{part}"
            )

        add_error(errors, path, error.message)

    if not isinstance(snapshot, dict):
        raise ValueError("FeeData Snapshot 必須是 JSON object")

    fees = snapshot.get("fees")

    if not isinstance(fees, list):
        raise ValueError("FeeData Snapshot 的 fees 必須是陣列")

    # 2. Record Schema + 應用層規則
    record_validator = Draft202012Validator(
        record_schema,
        format_checker=format_checker
    )

    seen = set()

    for index, record in enumerate(fees):
        if not isinstance(record, dict):
            continue

        for error in record_validator.iter_errors(record):
            path = f"fees[{index}]"

            for part in error.absolute_path:
                path += (
                    f"[{part}]"
                    if isinstance(part, int)
                    else f".{part}"
                )

            add_error(errors, path, error.message)

        validate_record_rules(record, index, errors)

        # 3. 唯一性檢查
        uid = record.get("parking_uid")
        vehicle_type = record.get("vehicle_type")
        plan = record.get("plan")

        if (
            isinstance(uid, str)
            and isinstance(vehicle_type, str)
            and isinstance(plan, str)
        ):
            identity = (uid, vehicle_type, plan)

            if identity in seen:
                add_error(
                    errors,
                    f"fees[{index}]",
                    f"重複的紀錄識別組合：{identity}"
                )

            seen.add(identity)

    # 4. 整批驗證結果
    if errors:
        message = (
            f"FeeData Snapshot 驗證失敗，共 {len(errors)} 個錯誤：\n"
            + "\n".join(
                f"{index}. {error}"
                for index, error in enumerate(errors, 1)
            )
        )

        raise ValueError(message)

    return True
