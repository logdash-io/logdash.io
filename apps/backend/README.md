# logdash-backend

## Roll back to a version without ingest key encryption

A version without `src/api-key/encryption/` finds an ingest key only by its plain `value`, so without these steps it answers 401 to all ingest.

1. While the new version still runs, restore the plain values: `docker exec <container> node dist/api-key/encryption/restore-plain-ingest-keys.js`.
   It also stops the hourly conversion for 24 hours.
   Run it again until it prints `restored: 0`; a `failed` count above 0 means keys that `PERSONAL_API_KEY_HMAC_SECRET` cannot decrypt.
2. Deploy the old version within these 24 hours.
3. Run the script once more from the new image, for the keys that the new version created before the switch: `docker run --rm --env-file <env file> <network and volume options of the backend> <new image> node dist/api-key/encryption/restore-plain-ingest-keys.js`.
   Use this form in step 1 too when no container of the new version runs.
