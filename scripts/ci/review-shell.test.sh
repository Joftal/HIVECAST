#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/detach-dmg.sh

calls=0
succeed=3
hdiutil() {
  [[ "$1" == detach && "$2" == "/test volume" ]] || return 1
  calls=$((calls + 1))
  (( calls == succeed ))
}
sleep() { :; }
detach_dmg "/test volume"
[[ "$calls" == 3 ]]
calls=0
succeed=0
if detach_dmg "/test volume"; then exit 1; fi
[[ "$calls" == 4 ]]

# Record the gate's actual invocations without network, installs, or builds.
repo_name=${PWD##*/}
trace=$(mktemp)
trap 'rm -f "$trace"' EXIT
pnpm() { :; }
cargo() { printf '%s|%s\n' "${PWD##*/}" "$*" >> "$trace"; }
cargo-upgrade() { :; }
(source scripts/check-deps.sh --audit --outdated >/dev/null)
for dir in src-tauri src-tauri/ipc-types src-tauri/installer-win; do
  name=${dir##*/}
  grep -Fqx "$repo_name|fmt --manifest-path $dir/Cargo.toml --check" "$trace"
  grep -Fqx "$repo_name|clippy --manifest-path $dir/Cargo.toml --all-targets --locked -- -D warnings" "$trace"
  grep -Fqx "$repo_name|test --manifest-path $dir/Cargo.toml --locked" "$trace"
  for os in macos windows; do grep -Fqx "$name|audit --target-os $os" "$trace"; done
  grep -Fqx "$name|upgrade --dry-run --ignore-rust-version -vv" "$trace"
done
printf '%s\n' "DMG retry and three-crate gate regression passed"
