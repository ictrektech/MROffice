#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
[[ -z "$(git status --porcelain)" ]] || { echo "Commit all changes before releasing." >&2; exit 1; }
branch="$(git symbolic-ref --short HEAD)"
upstream="$(cat ictrek.app/UPSTREAM_VERSION)"
previous="$(cat ictrek.app/VERSION 2>/dev/null || true)"
[[ "$upstream" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
sequence=1
if [[ "$previous" == "$upstream"-vos.* ]]; then
  suffix="${previous##*.}"
  [[ "$suffix" =~ ^(0[1-9]|[1-9][0-9])$ ]]
  sequence=$((10#$suffix + 1))
fi
(( sequence <= 99 )) || { echo "VOS revision 99 is the maximum for $upstream." >&2; exit 1; }
printf -v version '%s-vos.%02d' "$upstream" "$sequence"
if [[ "${1:-}" == --next && $# == 1 ]]; then
  printf '%s\n' "$version"
  exit
fi
case "$#" in
  1) image_version="$version" ;;
  3)
    [[ "$2" == --reuse-images ]] || exit 2
    image_version="$3"
    [[ "$image_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-vos\.(0[1-9]|[1-9][0-9])$ ]]
    [[ "${image_version%-vos.*}" == "$upstream" && "$image_version" < "$version" ]]
    ;;
  *) echo "Usage: $0 --next | $version [--reuse-images IMAGE_VERSION]" >&2; exit 2 ;;
esac
[[ "$1" == "$version" ]] || { echo "Expected next version: $version" >&2; exit 2; }
trigger="vos-mroffice-v$version"
public="v$version"
for tag in "$trigger" "$public"; do
  if git show-ref --verify --quiet "refs/tags/$tag"; then
    echo "Local tag already exists: $tag" >&2
    exit 1
  fi
done
remote_tags="$(git ls-remote --tags origin "refs/tags/$trigger" "refs/tags/$public")"
[[ -z "$remote_tags" ]] || { echo "Release tag already exists on origin." >&2; exit 1; }
python3 ictrek.app/scripts/feishu_images.py amd "$image_version"
python3 ictrek.app/scripts/feishu_images.py arm "$image_version"
printf '%s\n' "$version" > ictrek.app/VERSION
printf '%s\n' "$image_version" > ictrek.app/IMAGE_VERSION
git add -- ictrek.app/VERSION ictrek.app/IMAGE_VERSION
git commit -m "Release VOS MROffice $version" -- ictrek.app/VERSION ictrek.app/IMAGE_VERSION
git tag "$trigger"
git push --atomic origin "HEAD:refs/heads/$branch" "refs/tags/$trigger"
