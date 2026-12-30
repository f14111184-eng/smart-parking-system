
import json
from typing import Any


class FeeSnapshotCompareError(ValueError):
    """FeeData 快照比較錯誤。"""


# 會影響費率內容、資料可信度或適用條件的欄位
MATERIAL_FIELDS = (
    "charge_fee_raw",
    "charge_time_raw",
    "fee_rules",
    "fee_status",
    "source",
    "revision",
    "effective_from",
    "effective_until",
    "evidence",
    "unresolved",
    "warnings",
    "corrections",
)

# 這些陣列的項目順序不影響實際語意
UNORDERED_FIELDS = (
    "evidence",
    "unresolved",
    "warnings",
)


def _record_key(record: dict[str, Any]) -> tuple[str, str, str]:
    """取得 FeeRecord 唯一識別組合。"""

    required = ("parking_uid", "vehicle_type", "plan")

    for field in required:
        value = record.get(field)

        if not isinstance(value, str) or not value.strip():
            raise FeeSnapshotCompareError(
                f"FeeRecord 缺少有效識別欄位：{field}"
            )

    return (
        record["parking_uid"].strip(),
        record["vehicle_type"].strip(),
        record["plan"].strip(),
    )


def _normalize(value: Any) -> Any:
    """正規化 JSON，避免字典欄位順序影響比較。"""

    if isinstance(value, dict):
        return {
            key: _normalize(item)
            for key, item in sorted(value.items())
        }

    if isinstance(value, list):
        return [_normalize(item) for item in value]

    return value


def _normalize_unordered_list(value: Any) -> Any:
    """正規化不具順序意義的字串陣列。"""

    if not isinstance(value, list):
        return _normalize(value)

    normalized = [_normalize(item) for item in value]

    return sorted(
        normalized,
        key=lambda item: json.dumps(
            item,
            ensure_ascii=False,
            sort_keys=True,
        ),
    )


def _build_record_map(
    snapshot: dict[str, Any],
) -> dict[tuple[str, str, str], dict[str, Any]]:
    """將快照轉換成以 UID、車種、方案為索引的資料。"""

    if not isinstance(snapshot, dict):
        raise FeeSnapshotCompareError(
            "快照必須是 JSON object"
        )

    fees = snapshot.get("fees")

    if not isinstance(fees, list):
        raise FeeSnapshotCompareError(
            "fees 必須是 JSON array"
        )

    records = {}

    for index, record in enumerate(fees):
        if not isinstance(record, dict):
            raise FeeSnapshotCompareError(
                f"第 {index + 1} 筆 FeeRecord 必須是 object"
            )

        key = _record_key(record)

        if key in records:
            raise FeeSnapshotCompareError(
                f"發現重複 FeeRecord：{key}"
            )

        records[key] = record

    return records


def _material_content(
    record: dict[str, Any],
) -> dict[str, Any]:
    """擷取會影響發布判斷的欄位。"""

    result = {}

    for field in MATERIAL_FIELDS:
        value = record.get(field)

        if field in UNORDERED_FIELDS:
            result[field] = _normalize_unordered_list(value)
        else:
            result[field] = _normalize(value)

    return result


def compare_fee_snapshots(
    old_snapshot: dict[str, Any] | None,
    new_snapshot: dict[str, Any],
) -> dict[str, Any]:
    """
    比較新舊 FeeData 快照。

    generated_at、fee_updated_at 不參與實質內容比較。

    回傳：
    {
        "changed": bool,
        "added": [...],
        "removed": [...],
        "modified": [...],
        "reason": str
    }
    """

    new_records = _build_record_map(new_snapshot)

    if old_snapshot is None:
        return {
            "changed": True,
            "added": sorted(new_records.keys()),
            "removed": [],
            "modified": [],
            "reason": "首次發布 FeeData 快照",
        }

    old_records = _build_record_map(old_snapshot)

    old_keys = set(old_records)
    new_keys = set(new_records)

    added = sorted(new_keys - old_keys)
    removed = sorted(old_keys - new_keys)

    modified = []

    for key in sorted(old_keys & new_keys):
        old_content = _material_content(old_records[key])
        new_content = _material_content(new_records[key])

        if old_content != new_content:
            modified.append(key)

    changed = bool(added or removed or modified)

    if not changed:
        reason = "費率、來源及校訂內容均無實質變更"
    else:
        reason_parts = []

        if added:
            reason_parts.append(f"新增 {len(added)} 筆")

        if removed:
            reason_parts.append(f"刪除 {len(removed)} 筆")

        if modified:
            reason_parts.append(f"修改 {len(modified)} 筆")

        reason = "；".join(reason_parts)

    return {
        "changed": changed,
        "added": added,
        "removed": removed,
        "modified": modified,
        "reason": reason,
    }


if __name__ == "__main__":
    old_snapshot = {
        "schema_version": "fee-snapshot-0.1-draft",
        "generated_at": "2026-12-25T05:00:00+08:00",
        "fees": [],
    }

    new_snapshot = {
        "schema_version": "fee-snapshot-0.1-draft",
        "generated_at": "2026-12-29T18:00:00+08:00",
        "fees": [],
    }

    result = compare_fee_snapshots(
        old_snapshot,
        new_snapshot,
    )

    print("FeeData 快照比較測試")
    print("是否需要發布：", result["changed"])
    print("判斷原因：", result["reason"])
