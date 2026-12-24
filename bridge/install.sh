#!/usr/bin/env bash
# Install or update the bridge as a user service on this machine. It runs from its own copy, not from the checkout.
set -euo pipefail
here=$(dirname "$(realpath "$0")")
settings=$(realpath -m "${1:-$HOME/.config/t3-garmin/bridge.json}")
[[ -f $settings ]] || { echo "First write $settings (chmod 600), after settings.example.json" >&2; exit 1; }
mkdir -p ~/.local/share/t3-garmin ~/.config/systemd/user
(cd "$here" && bun install --frozen-lockfile && bun build src/main.ts --target=bun --outfile ~/.local/share/t3-garmin/bridge.js)
sed "s|@SETTINGS@|$settings|; s|@BUN@|$(command -v bun)|" "$here/t3-garmin-bridge.service" \
    > ~/.config/systemd/user/t3-garmin-bridge.service
systemctl --user daemon-reload
systemctl --user enable t3-garmin-bridge
systemctl --user restart t3-garmin-bridge
