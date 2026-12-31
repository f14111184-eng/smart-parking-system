"""Bootstrap disposable oneM2M resources. The CLI only writes to loopback."""

import argparse
from urllib.parse import urlsplit
from uuid import uuid4

import requests

from config import MN_CSE_BASE_URL, ONEM2M_NOTIFICATION_URL, ONEM2M_ORIGIN


def resource_plan(base, callback):
    ae = base + "/SmartParking"
    yield base, 2, "m2m:ae", {
        "rn": "SmartParking", "api": "NSmartParking", "rr": False, "srv": ["3"]
    }
    for name in ("ParkingData", "FeeData"):
        yield ae, 3, "m2m:cnt", {"rn": name}
        yield ae + "/" + name, 23, "m2m:sub", {
            "rn": name + "Updates",
            "enc": {"net": [3]},
            "nu": [callback],
            "nct": 1,
        }


def bootstrap(session, base, callback, origin):
    for parent, kind, key, fields in resource_plan(base, callback):
        path = parent + "/" + fields["rn"]
        headers = {"X-M2M-Origin": origin, "X-M2M-RI": uuid4().hex,
                   "X-M2M-RVI": "3", "Accept": "application/json"}
        response = session.get(path, headers=headers, timeout=10, allow_redirects=False)
        if response.status_code == 404:
            posted = session.post(
                parent, headers={**headers, "X-M2M-RI": uuid4().hex,
                                 "Content-Type": f"application/json;ty={kind}"},
                json={key: fields}, timeout=10, allow_redirects=False,
            )
            if posted.status_code != 201:
                raise RuntimeError(f"{fields['rn']}: creation returned HTTP {posted.status_code}")
            if posted.headers.get("X-M2M-RSC", "2001") != "2001":
                raise RuntimeError(f"{fields['rn']}: incompatible oneM2M creation status")
            yield fields["rn"], "created"
            continue
        if response.status_code != 200:
            raise RuntimeError(f"{fields['rn']}: read returned HTTP {response.status_code}")
        current = response.json().get(key)
        if not isinstance(current, dict) or current.get("ty") != kind or current.get("rn") != fields["rn"]:
            raise RuntimeError(f"{fields['rn']}: existing resource type or name conflicts")
        if kind == 23 and (
            current.get("nu") != fields["nu"]
            or (current.get("enc") or {}).get("net") != fields["enc"]["net"]
            or current.get("nct") != fields["nct"]
        ):
            raise RuntimeError(f"{fields['rn']}: existing subscription settings conflict")
        yield fields["rn"], "reused"


def validate_urls(base, callback):
    for label, value, allowed_hosts in (
        ("MN-CSE", base, {"127.0.0.1"}),
        ("callback", callback, {"127.0.0.1", "host.docker.internal"}),
    ):
        parsed = urlsplit(value)
        if (parsed.scheme != "http" or parsed.hostname not in allowed_hosts
                or not parsed.port or parsed.username is not None or parsed.query
                or parsed.fragment or not parsed.path.strip("/") or "\\" in value
                or any(part in {".", ".."} for part in parsed.path.split("/"))):
            raise ValueError(f"{label} must be an explicit isolated HTTP address with a resource path")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default=MN_CSE_BASE_URL)
    parser.add_argument("--callback", default=ONEM2M_NOTIFICATION_URL)
    parser.add_argument("--apply-isolated", action="store_true")
    args = parser.parse_args()
    try:
        base = args.base.rstrip("/")
        validate_urls(base, args.callback)
        if not args.apply_isolated:
            for _, kind, _, fields in resource_plan(base, args.callback):
                print(f"Plan: ty={kind} {fields['rn']}")
            return
        if not ONEM2M_ORIGIN:
            raise ValueError("ONEM2M_ORIGIN must be configured for isolated apply")
        with requests.Session() as session:
            session.trust_env = False
            for resource, result in bootstrap(session, base, args.callback, ONEM2M_ORIGIN):
                print(f"{resource}: {result}")
    except (ValueError, RuntimeError, requests.RequestException) as error:
        parser.exit(1, f"Bootstrap stopped ({type(error).__name__}): "
                    f"{error if isinstance(error, RuntimeError) else 'check isolated settings or connectivity'}\n")


if __name__ == "__main__":
    main()
