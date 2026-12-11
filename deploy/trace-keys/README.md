# Private trace keyring

Place deployment-owned keyring JSON here; JSON files are ignored by Git. Never commit actual keys.

Set RUN_TRACE_KEYRING_FILE=/opt/assistant/trace-keys/keyring.json to select the mounted file.
The file shape is {"activeKeyId":"version-id","keys":{"version-id":"64 hexadecimal characters"}}.
Use independently generated 32-byte keys. Keep every referenced key during rotation and retain backup keys under the backup policy.
No key value is accepted or returned through the management API. This task does not create or alter live keys.

## 目录结构

```text
trace-keys/
└── README.md  # 模块使用与职责说明
```

目录树为当前源码导航，省略依赖、构建产物、本地配置与运行数据。

**功能总结：** 私有密钥挂载目录：README 说明 keyring 配置与轮换要求；实际密钥由部署方提供且不纳入版本管理。
