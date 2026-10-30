# Private trace keyring

Place deployment-owned keyring JSON here; JSON files are ignored by Git. Never commit actual keys.

Set RUN_TRACE_KEYRING_FILE=/opt/assistant/trace-keys/keyring.json to select the mounted file.
The file shape is {"activeKeyId":"version-id","keys":{"version-id":"64 hexadecimal characters"}}.
Use independently generated 32-byte keys. Keep every referenced key during rotation and retain backup keys under the backup policy.
No key value is accepted or returned through the management API. This task does not create or alter live keys.
