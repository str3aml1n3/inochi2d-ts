#!/usr/bin/env bash
# Builds the factory's native bridge (inochi-bridge) against the pinned official
# Inochi2D SDK. Native build dependencies: git, curl, tar/xz, a C toolchain
# linker (cc), and LDC + dub (installed by --install-ldc on Linux x86_64).
#
# Produces two binaries in $WORK/bin:
#   inochi-bridge-pristine  official SDK exactly at the pinned commit
#   inochi-bridge-patched   the same, with factory/native/patches/*.patch applied
#                           (local defect fixes, see docs/decisions/0006 and 0007)
#
# Usage:  factory/native/build.sh [--install-ldc]
#   --install-ldc   download the pinned LDC release (sha256-verified) into $WORK/ldc-<version>
#                   instead of using ldc2/dub from PATH.
#
# Environment:
#   INOCHI_NATIVE_WORK  work directory (default: factory/native/.work)
#
# Only GitHub/GitLab git fetches are used; code.dlang.org is never contacted.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="${INOCHI_NATIVE_WORK:-$HERE/.work}"
# shellcheck source=pins.env
source "$HERE/pins.env"

mkdir -p "$WORK/src" "$WORK/bin"

if [[ "${1:-}" == "--install-ldc" ]]; then
  if [[ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]]; then
    echo "--install-ldc only supports Linux x86_64; install LDC $LDC_VERSION yourself." >&2
    exit 1
  fi
  if [[ ! -x "$WORK/ldc-$LDC_VERSION/bin/ldc2" ]]; then
    tarball="$WORK/ldc.tar.xz"
    curl -fsSL -o "$tarball" \
      "https://github.com/ldc-developers/ldc/releases/download/v$LDC_VERSION/ldc2-$LDC_VERSION-linux-x86_64.tar.xz"
    echo "$LDC_SHA256_LINUX_X86_64  $tarball" | sha256sum -c -
    mkdir -p "$WORK/ldc-$LDC_VERSION"
    tar -xf "$tarball" -C "$WORK/ldc-$LDC_VERSION" --strip-components=1
    rm -f "$tarball"
  fi
  export PATH="$WORK/ldc-$LDC_VERSION/bin:$PATH"
fi

command -v ldc2 >/dev/null || { echo "ldc2 not found (try --install-ldc)" >&2; exit 1; }
command -v dub >/dev/null || { echo "dub not found (try --install-ldc)" >&2; exit 1; }

fetch_pinned() { # name url commit
  local name="$1" url="$2" commit="$3" dir="$WORK/src/$1"
  if [[ -d "$dir/.git" ]] && [[ "$(git -C "$dir" rev-parse HEAD)" == "$commit" ]]; then
    return
  fi
  rm -rf "$dir"
  git init -q "$dir"
  git -C "$dir" remote add origin "$url"
  GIT_LFS_SKIP_SMUDGE=1 git -C "$dir" fetch -q --depth 1 origin "$commit"
  git -C "$dir" -c advice.detachedHead=false checkout -q FETCH_HEAD
  [[ "$(git -C "$dir" rev-parse HEAD)" == "$commit" ]] || { echo "pin mismatch for $name" >&2; exit 1; }
}

IFS='|' read -r sdk_name sdk_url sdk_commit <<<"$INOCHI2D_SDK"
fetch_pinned "$sdk_name" "$sdk_url" "$sdk_commit"
IFS='|' read -r samples_name samples_url samples_commit <<<"$SAMPLES"
fetch_pinned "$samples_name" "$samples_url" "$samples_commit"
while IFS='|' read -r name url commit; do
  [[ -z "$name" ]] && continue
  fetch_pinned "$name" "$url" "$commit"
done <<<"$DEPS"

# Patched copy of the SDK.
rm -rf "$WORK/sdk-patched"
cp -r "$WORK/src/inochi2d" "$WORK/sdk-patched"
for p in "$HERE"/patches/*.patch; do
  git -C "$WORK/sdk-patched" apply "$p"
done

# Register the pinned checkouts in a private dub home, so dub resolves only
# these exact sources and never reads or writes the user's ~/.dub.
export DUB_HOME="$WORK/dub-home"
rm -rf "$DUB_HOME"
mkdir -p "$DUB_HOME"
# Patched copies of dependencies (patches/deps/<name>/*.patch, ADR-0008).
# Both variants use them: they are toolchain fixes, not SDK changes.
rm -rf "$WORK/deps-patched"
for d in "$HERE"/patches/deps/*/; do
  [[ -d "$d" ]] || continue
  name="$(basename "$d")"
  mkdir -p "$WORK/deps-patched"
  cp -r "$WORK/src/$name" "$WORK/deps-patched/$name"
  for p in "$d"*.patch; do
    git -C "$WORK/deps-patched/$name" apply "$p"
  done
done

for nv in $DEP_VERSIONS; do
  name="${nv%%=*}"
  src="$WORK/src/$name"
  [[ -d "$WORK/deps-patched/$name" ]] && src="$WORK/deps-patched/$name"
  dub add-local "$src" "${nv#*=}" >/dev/null
done

build_variant() { # variant sdk_dir
  local variant="$1" sdk="$2" dir="$WORK/build-$1"
  rm -rf "$dir"
  mkdir -p "$dir"
  cp -r "$HERE/source" "$dir/source"
  cat >"$dir/dub.sdl" <<EOF
name "inochi-bridge"
targetType "executable"
targetPath "$WORK/bin"
targetName "inochi-bridge-$variant"
dependency "inochi2d" path="$sdk"
subConfiguration "inochi2d" "static"
# The pinned SDK defaults nurt (its replacement D runtime) to enabled, which
# removes Phobos. The bridge is a normal druntime program, so disable it.
dependency "nurt" version="*"
subConfiguration "nurt" "nurt-disabled"
EOF
  (cd "$dir" && dub build -q --compiler=ldc2 --skip-registry=all)
}

build_variant pristine "$WORK/src/inochi2d"
build_variant patched "$WORK/sdk-patched"

echo "built: $WORK/bin/inochi-bridge-pristine $WORK/bin/inochi-bridge-patched"
