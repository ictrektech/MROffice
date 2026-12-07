#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [[ $# != 6 || $1 != --target || $3 != --sheet || $5 != --version ]]; then
  echo 'Usage: ./build_image.sh --target amd|arm --sheet SHEET --version x.y.z-vos.NN' >&2
  exit 2
fi
target="$2"
sheet="$4"
version="$6"
case "$target:$(uname -m):$sheet" in
  amd:x86_64:AMD_with_cuda|arm:aarch64:ARM_without_cuda) ;;
  *) echo "The target, native architecture and release sheet do not match." >&2; exit 2 ;;
esac
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-vos\.(0[1-9]|[1-9][0-9])$ ]]
[[ "${version%-vos.*}" == "$(cat ictrek.app/UPSTREAM_VERSION)" ]]
date="$(TZ=Asia/Shanghai date +%Y%m%d)"
reuse_writing_version="${MROFFICE_REUSE_WRITING_VERSION:-}"
if [[ -n "$reuse_writing_version" ]]; then
  [[ "$reuse_writing_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-vos\.(0[1-9]|[1-9][0-9])$ ]]
  [[ "${reuse_writing_version%-vos.*}" == "${version%-vos.*}" && "$reuse_writing_version" < "$version" ]]
fi
image_exists() {
  docker buildx imagetools inspect --raw "$1" >/dev/null
}
for component in mroffice mroffice-writing; do
  image="swr.cn-southwest-2.myhuaweicloud.com/ictrek/${component}:${target}_${version}"
  if image_exists "$image" 2>/dev/null; then
    echo "Image already published: $image" >&2
    echo "Verify the existing image and register it separately if resuming a failed release." >&2
    exit 1
  fi
  dockerfile=Dockerfile
  if [[ "$component" == mroffice-writing ]]; then dockerfile=writing/Dockerfile; fi
  if [[ "$component" == mroffice-writing && -n "$reuse_writing_version" ]]; then
    prior_image="${image%:*}:${target}_${reuse_writing_version}"
    docker pull "$prior_image"
    docker tag "$prior_image" "$image"
  else
    docker buildx build --load --provenance=false --sbom=false -f "$dockerfile" -t "$image" .
  fi
  docker push "$image"
  image_exists "$image"
done

if [[ "${MROFFICE_REGISTER_LOCAL:-0}" == 1 ]]; then
  echo "Image publication verified. Register the references using feishu_images.py."
else
  python3 ictrek.app/scripts/feishu_images.py "$target" "$version" --publish "$date"
fi
