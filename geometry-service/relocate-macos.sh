#!/usr/bin/env bash
# Makes a folder of Mach-O files (sparrow-geometry and its libraries) load each
# other from that folder, wherever it is moved. Run by `cmake --install`.
set -euo pipefail
cd "$1"

for f in sparrow-geometry *.dylib; do
  [ -L "$f" ] && continue
  chmod u+w "$f"
  args=()
  if [[ "$f" == *.dylib ]]; then args+=(-id "@loader_path/$f"); fi
  while read -r dep; do
    case "$dep" in
      /usr/lib/* | /System/*) continue ;;
    esac
    name=$(basename "$dep")
    if [ ! -e "$name" ]; then
      echo "error: $f needs $dep, which is not in $1" >&2
      exit 1
    fi
    args+=(-change "$dep" "@loader_path/$name")
  done < <(otool -L "$f" | tail -n +2 | awk '{print $1}')
  if [ ${#args[@]} -gt 0 ]; then install_name_tool "${args[@]}" "$f"; fi
  # Editing a file breaks its signature, and Apple silicon won't load it then.
  codesign --force --sign - "$f"
done
