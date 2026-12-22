#!/bin/bash

# Writes the named environment variables as NAME=value lines for `docker --env-file`.

set -euo pipefail

if [ $# -lt 2 ]; then
    echo "Usage: $0 <output_file> <name>..."
    exit 1
fi

OUTPUT_FILE="$1"
shift

umask 077
rm -f "$OUTPUT_FILE"

for NAME in "$@"; do
    VALUE="${!NAME}"
    if [[ "$VALUE" == *$'\n'* ]]; then
        echo "::error::$NAME contains a line break, which docker --env-file cannot hold"
        rm -f "$OUTPUT_FILE"
        exit 1
    fi
    printf '%s=%s\n' "$NAME" "$VALUE" >> "$OUTPUT_FILE"
done
