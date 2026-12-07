#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
version="${PACKAGE_VERSION:-$(cat "$root/VERSION")}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-vos\.(0[1-9]|[1-9][0-9])$ ]]
[[ "$version" == "$(cat "$root/VERSION")" && "${version%-vos.*}" == "$(cat "$root/UPSTREAM_VERSION")" ]]
image_version="$(cat "$root/IMAGE_VERSION")"
echo "Image version: $image_version"
amd_images="$(python3 "$root/scripts/feishu_images.py" amd "$image_version")"
arm_images="$(python3 "$root/scripts/feishu_images.py" arm "$image_version")"
images="$amd_images"$'\n'"$arm_images"
scheduler_release="$(gh api repos/ictrektech/V-Scheduler/releases/latest --jq .tag_name)"
scheduler_version="${scheduler_release#v}"
[[ "$scheduler_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][a-zA-Z0-9.-]+)?$ ]]
echo "V-Scheduler dependency: $scheduler_version"
dist="${VOS_PACKAGE_DIST:-$root/dist}"
mkdir -p "$dist"
staging="$(mktemp -d "$dist/.mroffice.XXXXXXXX")"
trap 'rm -rf "$staging"' EXIT
mkdir "$staging/payload"
cp "$root/../apps/playground/public/mroffice.png" "$staging/payload/icon.png"
printf '%s\n' "$images" > "$staging/payload/.env"
for file in manifest.yml docker-compose.yml configs.yml routers.yml README.en.md README.zh-CN.md; do
  sed -e "s|__APP_VERSION__|$version|g" \
      -e "s|__SCHEDULER_VERSION__|$scheduler_version|g" \
      "$root/src/$file" > "$staging/payload/$file"
done
python3 - "$staging/payload" <<'PY'
from pathlib import Path
import re
import sys
import yaml

root = Path(sys.argv[1])
required = {".env", "manifest.yml", "docker-compose.yml", "configs.yml", "routers.yml", "README.en.md", "README.zh-CN.md", "icon.png"}
assert {path.name for path in root.iterdir()} == required
env = dict(line.split("=", 1) for line in (root / ".env").read_text().splitlines())
assert set(env) == {"MROFFICE_AMD_IMAGE", "MROFFICE_ARM_IMAGE", "MROFFICE_WRITING_AMD_IMAGE", "MROFFICE_WRITING_ARM_IMAGE"}
compose_file = root / "docker-compose.yml"
compose_file.write_text(re.sub(r"\$\{(\w+_IMAGE)\}", lambda match: env[match[1]], compose_file.read_text()))
for name in required - {"icon.png"}:
    assert not re.search(r"__(APP_VERSION|SCHEDULER_VERSION)__|\$\{\w+_IMAGE\}", (root / name).read_text()), name
manifest = yaml.safe_load((root / "manifest.yml").read_text())
assert manifest["icon"] == "icon.png"
assert (root / manifest["icon"]).read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
profiles = {profile["name"] for profile in manifest["profiles"]}
assert profiles == {"amd-cpu", "arm-cpu"}
for profile in manifest["profiles"]:
    for field in ("title", "description"):
        assert all(profile[field][locale].strip() for locale in ("zh-CN", "en")), (profile["name"], field)
compose = yaml.safe_load((root / "docker-compose.yml").read_text())
assert compose["networks"]["vos_default"]["external"] is True
assert {profile for service in compose["services"].values() for profile in service["profiles"]} == profiles
for service in compose["services"].values():
    assert re.fullmatch(r"[\w.-]+\.[\w.-]+/[\w./-]+:[\w.-]+", service["image"])
    if "writing" in service["image"].split(":")[0]:
        assert set(service["networks"]) == {"writing_private"}
        assert "mroffice-writing" in service["networks"]["writing_private"]["aliases"]
    else:
        assert "mroffice" in service["networks"]["vos_default"]["aliases"]
assert compose["networks"]["writing_private"]["internal"] is True
route, = yaml.safe_load((root / "routers.yml").read_text())["routers"]
assert route["kind"] == "page" and route["entry-point"] and route["embed"]
assert route["iframe-src"].startswith("/app/com.ictrek.mroffice/")
PY
tar -C "$staging/payload" -czf "$staging/app.tar.gz" .env manifest.yml docker-compose.yml configs.yml routers.yml README.en.md README.zh-CN.md icon.png
tar -C "$staging" -cf "$staging/package.tar" app.tar.gz
test "$(tar -tf "$staging/package.tar")" = app.tar.gz
mv "$staging/package.tar" "$dist/mroffice_${version}_pull.tar"
