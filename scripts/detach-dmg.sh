# Finder and Spotlight can briefly hold files open after staging completes.
detach_dmg() {
  local attempt
  for attempt in 1 2 3 4; do
    if hdiutil detach "$1" >/dev/null; then return 0; fi
    if [[ "$attempt" != 4 ]]; then sleep 1; fi
  done
  return 1
}
