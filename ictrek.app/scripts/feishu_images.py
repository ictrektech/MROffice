"""Read and publish MROffice image references in the VOS release spreadsheet."""
import argparse
import json
import os
import re
from pathlib import Path
from urllib.request import Request, urlopen

TOKEN = "Htotsn3oahO1zxt73YMcaB1zn8e"
BASE = "https://open.feishu.cn/open-apis"
COMPONENTS = ("mroffice", "mroffice-writing")
REGISTRY = "swr.cn-southwest-2.myhuaweicloud.com/ictrek"
SHEETS = {"amd": "AMD_with_cuda", "arm": "ARM_without_cuda"}
V2 = f"/sheets/v2/spreadsheets/{TOKEN}"


def request(path, token=None, method="GET", data=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body = json.dumps(data).encode() if data is not None else None
    with urlopen(Request(BASE + path, data=body, headers=headers, method=method), timeout=30) as response:
        result = json.load(response)
    if result.get("code") != 0:
        raise RuntimeError(f"Feishu {method} {path}: code {result.get('code')}")
    return result


def authenticate(write):
    names = (".feishu.json",) if write else (".feishu.components.json", ".feishu.json")
    override = os.environ.get("FEISHU_CONFIG_FILE")
    paths = [Path(override)] if override else [Path.home() / name for name in names]
    for path in paths:
        if path.is_file():
            config = json.loads(path.read_text())
            try:
                credentials = {key: config[f"feishu_{key}"] for key in ("app_id", "app_secret")}
                return request("/auth/v3/tenant_access_token/internal", method="POST",
                               data=credentials)["tenant_access_token"]
            except (KeyError, OSError, RuntimeError):
                continue
    raise RuntimeError(f"Cannot authenticate using {' or '.join(names)}")


def cell(value):
    if isinstance(value, dict):
        return cell(value.get("text") or value.get("link"))
    if isinstance(value, list):
        return "".join(map(cell, value))
    return "" if value is None else str(value).strip()


def column(index):
    name = ""
    while index:
        index, digit = divmod(index - 1, 26)
        name = chr(65 + digit) + name
    return name


class ReleaseSheet:
    def __init__(self, profile, write=False):
        self.token = authenticate(write)
        result = self.call(f"/sheets/v3/spreadsheets/{TOKEN}/sheets/query")
        sheet = next((item for item in result["data"]["sheets"] if item["title"] == SHEETS[profile]), None)
        if not sheet:
            raise RuntimeError(f"Missing sheet {SHEETS[profile]}")
        self.sheet = sheet["sheet_id"]
        self.cols = sheet["grid_properties"]["column_count"]
        self.rows = sheet["grid_properties"]["row_count"]
        self.headers = self.read(f"A1:{column(self.cols)}1")[0]

    def call(self, path, method="GET", data=None):
        return request(path, self.token, method, data)

    def read(self, span):
        result = self.call(f"{V2}/values/{self.sheet}!{span}")
        return [[cell(value) for value in row]
                for row in result["data"]["valueRange"].get("values", [])]

    def image(self, component, tag):
        repository = f"{REGISTRY}/{component}"
        if self.headers.count(component) != 1:
            raise RuntimeError(f"{component} must have exactly one column")
        col = column(self.headers.index(component) + 1)
        values = self.read(f"{col}2:{col}{self.rows}")
        if not values or values[0] != [repository] or not any(row == [tag] for row in values[2:]):
            raise RuntimeError(f"{component}: missing registry image for {tag}")
        return f"{repository}:{tag}"

    def publish(self, date, tag):
        dates = self.read(f"A4:A{self.rows}")
        row = next((index for index, values in enumerate(dates, 4) if values == [date]), None)
        if row is None:
            self.call(f"{V2}/insert_dimension_range", "POST", {
                "dimension": {"sheetId": self.sheet, "majorDimension": "ROWS", "startIndex": 3, "endIndex": 4},
                "inheritStyle": "AFTER",
            })
            row = 4
        updates = [(f"A{row}:A{row}", [[date]])]
        for component in COMPONENTS:
            repository = f"{REGISTRY}/{component}"
            if self.headers.count(component) > 1:
                raise RuntimeError(f"{component} has duplicate columns")
            if component in self.headers:
                col = column(self.headers.index(component) + 1)
                if self.read(f"{col}2:{col}2") != [[repository]]:
                    raise RuntimeError(f"{component}: repository mismatch")
            else:
                self.call(f"{V2}/dimension_range", "POST", {
                    "dimension": {"sheetId": self.sheet, "majorDimension": "COLUMNS", "length": 1},
                })
                self.cols += 1
                col = column(self.cols)
            updates.extend([(f"{col}1:{col}2", [[component], [repository]]),
                            (f"{col}{row}:{col}{row}", [[tag]])])
        self.call(f"{V2}/values_batch_update", "POST", {
            "valueRanges": [{"range": f"{self.sheet}!{span}", "values": values} for span, values in updates],
        })
        for span, values in updates:
            if self.read(span) != values:
                raise RuntimeError(f"Feishu verification failed for {span}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=SHEETS)
    parser.add_argument("version")
    parser.add_argument("--publish", metavar="YYYYMMDD")
    args = parser.parse_args()
    if not re.fullmatch(r"\d+\.\d+\.\d+-vos\.(0[1-9]|[1-9]\d)", args.version):
        parser.error("expected VOS version x.y.z-vos.01 through x.y.z-vos.99")
    if args.publish and not re.fullmatch(r"\d{8}", args.publish):
        parser.error("expected date YYYYMMDD")
    tag = f"{args.profile}_{args.version}"
    sheet = ReleaseSheet(args.profile, write=bool(args.publish))
    if args.publish:
        sheet.publish(args.publish, tag)
    else:
        for component in COMPONENTS:
            key = component.upper().replace("-", "_")
            print(f"{key}_{args.profile.upper()}_IMAGE={sheet.image(component, tag)}")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, KeyError, ValueError, OSError) as exc:
        raise SystemExit(f"Image release table: {exc}") from None
