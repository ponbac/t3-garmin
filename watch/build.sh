#!/usr/bin/env bash
# Build the personal app in a private directory. Neither the key nor the debug files belong in the checkout.
set -euo pipefail
umask 077
if [[ $# != 4 ]]; then
    echo "Usage: watch/build.sh signing-key.der bridge-url watch-key-file output.prg" >&2
    exit 2
fi
root=$(dirname "$(realpath "$0")")
signing=$(realpath "$1")
url=${2%/}
key=$(<"$3")
out=$(realpath -m "$4")
[[ "$url" =~ ^https?://[a-z0-9.:-]+$ ]] || { echo "Expected the bridge's address, such as https://host:8443" >&2; exit 1; }
[[ "$key" =~ ^[0-9a-f]{64}$ ]] || { echo "Expected a 32-byte hex watch key" >&2; exit 1; }
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cp -R "$root"/{manifest.xml,monkey.jungle,resources,source} "$scratch/"
mkdir "$scratch/local"
cat > "$scratch/local/Config.mc" <<END
(:glance)
const BRIDGE_URL = "$url";
(:glance)
const BRIDGE_KEY = "$key";
END
(
    cd "$scratch"
    monkeyc -f monkey.jungle -d fr57042mm -y "$signing" -o t3.prg -r -w
)
install -D -m 600 "$scratch/t3.prg" "$out"
