#!/bin/bash

# Keeps the encrypted backups in a private Cloudflare R2 bucket, through its S3 API.

set -euo pipefail

usage() {
    echo "Usage: $0 check"
    echo "       $0 upload <file> <object_key>"
    echo "       $0 download <object_key> <file>"
    exit 1
}

MISSING=0
for NAME in BACKEND_BACKUP_R2_ACCESS_KEY_ID BACKEND_BACKUP_R2_SECRET_ACCESS_KEY \
    BACKEND_BACKUP_R2_ENDPOINT BACKEND_BACKUP_R2_BUCKET; do
    if [ -z "${!NAME:-}" ]; then
        echo "::error::$NAME is empty. Set it in Settings > Secrets and variables > Actions: the two keys as secrets, the endpoint and the bucket as variables."
        MISSING=1
    fi
done
if [ "$MISSING" -ne 0 ]; then
    exit 1
fi

# The Cloudflare dashboard shows the endpoint with the bucket name behind it. That path would end up in every object key.
if [[ ! "$BACKEND_BACKUP_R2_ENDPOINT" =~ ^https://[^/[:space:]]+/?$ ]]; then
    echo "::error::BACKEND_BACKUP_R2_ENDPOINT must be https://<account id>.r2.cloudflarestorage.com, without the bucket name"
    exit 1
fi

export AWS_ACCESS_KEY_ID="$BACKEND_BACKUP_R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$BACKEND_BACKUP_R2_SECRET_ACCESS_KEY"
export AWS_ENDPOINT_URL_S3="$BACKEND_BACKUP_R2_ENDPOINT"
export AWS_REGION=auto
# By default the CLI adds checksums to every request, and R2 supports only some of them.
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

BUCKET="$BACKEND_BACKUP_R2_BUCKET"

case "${1:-}" in
check)
    [ $# -eq 1 ] || usage
    echo "✅ Backup storage settings are present"
    ;;
upload)
    [ $# -eq 3 ] || usage
    LOCAL_SIZE=$(($(wc -c < "$2")))

    # R2 sometimes loses a part of a large upload and then refuses to complete it (InvalidPart). The
    # CLI aborts that upload but does not repeat it, so the loop below does. Parts of 64 MB, 4 at a
    # time, instead of the default 8 MB and 10, leave R2 fewer parts to lose.
    AWS_CONFIG_FILE=$(mktemp)
    export AWS_CONFIG_FILE
    trap 'rm -f "$AWS_CONFIG_FILE"' EXIT
    printf '[default]\ns3 =\n  multipart_chunksize = 64MB\n  max_concurrent_requests = 4\n' > "$AWS_CONFIG_FILE"

    for ATTEMPT in 1 2 3; do
        sleep $(((ATTEMPT - 1) * 30))
        if aws s3 cp --only-show-errors "$2" "s3://$BUCKET/$3" &&
            REMOTE_SIZE=$(aws s3api head-object --bucket "$BUCKET" --key "$3" --query ContentLength --output text); then
            if [ "$REMOTE_SIZE" = "$LOCAL_SIZE" ]; then
                echo "✅ Uploaded $3 ($REMOTE_SIZE bytes, the same as the local file)"
                exit 0
            fi
            echo "$3 has $REMOTE_SIZE bytes in the bucket, but the local file has $LOCAL_SIZE bytes"
        fi
        echo "::warning::Upload attempt $ATTEMPT of 3 failed"
    done
    echo "::error::The upload of $3 failed 3 times"
    exit 1
    ;;
download)
    [ $# -eq 3 ] || usage
    aws s3 cp --only-show-errors "s3://$BUCKET/$2" "$3"
    echo "✅ Downloaded $2"
    ;;
*)
    usage
    ;;
esac
