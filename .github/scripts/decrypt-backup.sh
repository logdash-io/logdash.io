#!/bin/bash

set -euo pipefail

# Number of PBKDF2 iterations used to derive the encryption/HMAC keys.
# Keep this in sync with encrypt-backup.sh (PBKDF2_ITERATIONS).
PBKDF2_ITERATIONS=600000

if [ $# -ne 2 ]; then
    echo "Usage: ENCRYPTION_KEY=... $0 <encrypted_file> <output_file>"
    exit 1
fi

ENCRYPTED_FILE="$1"
OUTPUT_FILE="$2"

if [ ! -f "$ENCRYPTED_FILE" ]; then
    echo "❌ Encrypted file '$ENCRYPTED_FILE' not found"
    exit 1
fi

if [ -z "${ENCRYPTION_KEY:-}" ]; then
    echo "❌ The ENCRYPTION_KEY environment variable is empty"
    exit 1
fi
export ENCRYPTION_KEY

echo "🔓 Decrypting backup file..."
echo "📁 Input: $ENCRYPTED_FILE"
echo "📁 Output: $OUTPUT_FILE"

# Check if file is encrypted (has our format)
FILE_SIZE=$(stat -c%s "$ENCRYPTED_FILE" 2>/dev/null || stat -f%z "$ENCRYPTED_FILE")
if [ "$FILE_SIZE" -lt 160 ]; then
    echo "❌ File too small to be encrypted with our format"
    exit 1
fi

# Create temp directory for intermediate files
TEMP_DIR=$(mktemp -d)
trap 'rm -rf "$TEMP_DIR"' EXIT

# Extract salt, IV, and HMAC from the beginning of the file (first 160 bytes are text header)
SALT=$(head -c 64 "$ENCRYPTED_FILE")
IV=$(head -c 96 "$ENCRYPTED_FILE" | tail -c 32)
HMAC=$(head -c 160 "$ENCRYPTED_FILE" | tail -c 64)

# Validate salt, IV, and HMAC format (should be hex).
# There is deliberately NO plaintext passthrough here: a file that does not carry a
# valid header is rejected rather than copied through unauthenticated.
if ! echo "$SALT" | grep -qE '^[0-9a-fA-F]{64}$'; then
    echo "❌ Invalid salt format - file is not a valid encrypted backup"
    exit 1
fi

if ! echo "$IV" | grep -qE '^[0-9a-fA-F]{32}$'; then
    echo "❌ Invalid IV format in encrypted file"
    exit 1
fi

if ! echo "$HMAC" | grep -qE '^[0-9a-fA-F]{64}$'; then
    echo "❌ Invalid HMAC format in encrypted file"
    exit 1
fi

echo "🔍 Extracted salt: ${SALT:0:16}..."
echo "🔍 Extracted IV: ${IV:0:16}..."
echo "🔍 Extracted HMAC: ${HMAC:0:16}..."

# Extract encrypted data to temp file (skip first 160 bytes which contain salt, IV, and HMAC)
ENCRYPTED_TEMP="$TEMP_DIR/encrypted.bin"
tail -c +161 "$ENCRYPTED_FILE" > "$ENCRYPTED_TEMP"

# The HMAC covers IV || ciphertext so that the IV in the plaintext header
# is authenticated too. Keep this in sync with encrypt-backup.sh.
IV_TEMP="$TEMP_DIR/iv.bin"
printf '%s' "$IV" | xxd -r -p > "$IV_TEMP"

# PBKDF2-HMAC-SHA256, 64 bytes split into AES key + HMAC key.
# 'openssl kdf' only takes the passphrase as an argument, which other processes can see.
KEY_MATERIAL=$(python3 -I -c '
import hashlib, os, sys
salt, iterations = bytes.fromhex(sys.argv[1]), int(sys.argv[2])
print(hashlib.pbkdf2_hmac("sha256", os.environb[b"ENCRYPTION_KEY"], salt, iterations, 64).hex())
' "$SALT" "$PBKDF2_ITERATIONS")
DERIVED_KEY="${KEY_MATERIAL:0:64}"
HMAC_KEY="${KEY_MATERIAL:64:64}"

CALCULATED_HMAC=$(cat "$IV_TEMP" "$ENCRYPTED_TEMP" |
    openssl dgst -sha256 -mac HMAC -macopt "hexkey:$HMAC_KEY" -binary | xxd -p -c 64)

if [ "$HMAC" != "$CALCULATED_HMAC" ]; then
    echo "❌ HMAC verification failed - wrong key, or file is corrupted or tampered with"
    exit 1
fi
echo "✅ HMAC verification passed"

# Decrypt the data (stream from file to file)
if ! openssl enc -aes-256-cbc -d -K "$DERIVED_KEY" -iv "$IV" -in "$ENCRYPTED_TEMP" -out "$OUTPUT_FILE"; then
    echo "❌ Decryption failed"
    exit 1
fi

if [ -f "$OUTPUT_FILE" ]; then
    echo "✅ Backup decrypted successfully"
    echo "📊 Encrypted size: $(stat -c%s "$ENCRYPTED_FILE" 2>/dev/null || stat -f%z "$ENCRYPTED_FILE") bytes"
    echo "📊 Decrypted size: $(stat -c%s "$OUTPUT_FILE" 2>/dev/null || stat -f%z "$OUTPUT_FILE") bytes"
else
    echo "❌ Decryption failed - output file not created"
    exit 1
fi
