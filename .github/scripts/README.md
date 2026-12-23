# Workflow Scripts

This directory contains the scripts that encrypt the ClickHouse and MongoDB backups and keep them in a private Cloudflare R2 bucket.
`write-env-file.sh` is separate: the deploy actions use it to build the env file of a container.

## Overview

The backup workflows encrypt every database dump on the runner and upload only the encrypted file to R2.
Nothing goes to GitHub Actions artifacts, because the repository is public and so are its artifacts.

| Workflow | Schedule | Object key |
| --- | --- | --- |
| `backend-prod-clickhouse-backup.yml` | every 6 hours | `clickhouse/<UTC timestamp>-<run id>.tar.gz.enc` |
| `backend-prod-mongo-backup.yml` | every hour | `mongo/<UTC timestamp>-<run id>.tar.gz.enc` |

A lifecycle rule on the bucket deletes each object after 14 days.
The rule is set in Cloudflare, not in this repository.

## Security Features

- **AES-256-CBC encryption** with HMAC-SHA256 authentication for strong security
- **Unique salt and IV** for each backup to prevent rainbow table attacks
- **Key derivation** using PBKDF2-HMAC-SHA256 with 600,000 iterations
- **HMAC verification** to detect tampering or corruption - decryption always fails closed

## Scripts

### `encrypt-backup.sh`

Encrypts a backup file using AES-256-CBC encryption with HMAC authentication.

**Usage:**

```bash
ENCRYPTION_KEY=... ./encrypt-backup.sh <input_file> <output_file>
```

**Example:**

```bash
read -rs ENCRYPTION_KEY && export ENCRYPTION_KEY
./encrypt-backup.sh backup.tar.gz backup.tar.gz.enc
```

### `decrypt-backup.sh`

Decrypts an encrypted backup file with HMAC verification. Fails closed: a file without a
valid header, with a bad HMAC, or with the wrong key is rejected and no output is written.

**Usage:**

```bash
ENCRYPTION_KEY=... ./decrypt-backup.sh <encrypted_file> <output_file>
```

**Example:**

```bash
read -rs ENCRYPTION_KEY && export ENCRYPTION_KEY
./decrypt-backup.sh backup.tar.gz.enc backup.tar.gz
```

### `backup-storage.sh`

Uploads and downloads the encrypted files with the `aws` CLI.
It reads the four `BACKEND_BACKUP_R2_*` values below from the environment and stops when one is missing.
After an upload it compares the size of the object with the local file.
It tries an upload up to 3 times, and fails when no attempt gives an object of the same size.

**Usage:**

```bash
./backup-storage.sh check
./backup-storage.sh upload <file> <object_key>
./backup-storage.sh download <object_key> <file>
```

## GitHub Secrets and Variables

| Name | Kind | Value |
| --- | --- | --- |
| `BACKEND_BACKUP_ARTIFACT_KEY` | secret | The key for all encryption and decryption. The workflows pass it to the scripts as `ENCRYPTION_KEY` |
| `BACKEND_BACKUP_R2_ACCESS_KEY_ID` | secret | Access key ID of an R2 API token |
| `BACKEND_BACKUP_R2_SECRET_ACCESS_KEY` | secret | Secret access key of the same token |
| `BACKEND_BACKUP_R2_ENDPOINT` | variable | `https://<account id>.r2.cloudflarestorage.com`, without the bucket name |
| `BACKEND_BACKUP_R2_BUCKET` | variable | Name of the bucket |

The token needs the permission **Object Read & Write**, for this one bucket only.

## Restore ClickHouse

The restore workflow creates every table, so it needs a database that does not have them yet.

1. Find the object key in the log of the backup run or in the R2 dashboard.
2. Run the workflow **Clickhouse restore (prod)** from `main` with that key, and type `RESTORE_CONFIRMED`.
3. An admin approves the run, because the job uses the environment `production-restore`.
4. The workflow downloads the file, verifies its HMAC, decrypts it and restores the tables.

## Restore MongoDB

There is no workflow for it.
You need the `aws` CLI, and `mongorestore` from the MongoDB Database Tools.
GitHub never shows a secret again, so take the values from where you keep them.
For the download, an R2 token with **Object Read only** is enough.

Run this in the root of the repository:

```bash
read -rs BACKEND_BACKUP_R2_ACCESS_KEY_ID && export BACKEND_BACKUP_R2_ACCESS_KEY_ID
read -rs BACKEND_BACKUP_R2_SECRET_ACCESS_KEY && export BACKEND_BACKUP_R2_SECRET_ACCESS_KEY
read -rs ENCRYPTION_KEY && export ENCRYPTION_KEY
read -rs MONGO_URL
export BACKEND_BACKUP_R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
export BACKEND_BACKUP_R2_BUCKET=<bucket>

umask 077
RESTORE=$(mktemp -d)
.github/scripts/backup-storage.sh download mongo/<timestamp>-<run id>.tar.gz.enc "$RESTORE/backup.tar.gz.enc"
.github/scripts/decrypt-backup.sh "$RESTORE/backup.tar.gz.enc" "$RESTORE/backup.tar.gz"
tar -xzf "$RESTORE/backup.tar.gz" -C "$RESTORE"

printf 'uri: "%s"\n' "$MONGO_URL" > "$RESTORE/mongorestore.yml"
mongorestore --config="$RESTORE/mongorestore.yml" --db=test --drop "$RESTORE/backup/mongodb_dump/test"
rm -rf "$RESTORE"
```

`test` is the production database.
`--drop` replaces every collection that is in the backup, so all changes since the backup are lost.
Restore into another server first when you only need some of the data.

## Key Management

**Important:** The encryption key should be:

- A 64-character hexadecimal string (256-bit key)
- Generated using a cryptographically secure random number generator
- Stored in GitHub Secrets and in a password manager, never in code or logs. Without the second copy nobody can decrypt a backup outside GitHub Actions
- Rotated periodically for security best practices

**Key Generation Example:**

```bash
openssl rand -hex 32
```

## File Format

Encrypted files use a custom format:

```
[64 ASCII hex chars: salt][32 ASCII hex chars: IV][64 ASCII hex chars: HMAC][raw AES-256-CBC ciphertext]
```

- Salt: 64 hex characters (32 bytes) - PBKDF2 salt
- IV: 32 hex characters (16 bytes) - initialization vector for AES-CBC
- HMAC: 64 hex characters (32 bytes) - HMAC-SHA256 over the IV followed by the ciphertext
- Encrypted data: raw AES-256-CBC ciphertext (not base64 encoded)

## Security Details

- **Encryption**: AES-256-CBC
- **Authentication**: HMAC-SHA256 over `IV || ciphertext` (encrypt-then-MAC), verified before decryption.
  The IV is inside the MAC because it is carried in the plaintext header; leaving it out would let anyone
  who can rewrite the object alter the first plaintext block without failing verification
- **Key Derivation**: PBKDF2-HMAC-SHA256, 600,000 iterations, 64 bytes of output split into
  a 32-byte AES key and a 32-byte HMAC key
- **IV Generation**: Cryptographically secure random bytes

The scripts need `python3`, `openssl` and `xxd`.
Python derives the keys, because `openssl kdf` only takes the passphrase as an argument, which other processes can see.
`openssl` still gets the derived AES and HMAC keys as arguments.
They come from the salt of one file, so they open only that file.
