# Python OCR 附件解析第一阶段（ADR-090）

状态：编码与统一自动化门禁完成，2026-11-03 已开发部署；真实双端和模型验收待完成。部署检查见 [部署记录](acceptance/evolution/python-ocr-deployment-2026-11-03.md)。

用户确认 pnpm typecheck、pnpm lint、pnpm build、pnpm test:attachments、pnpm test:document-parser、pnpm test:attachments:postgres、pnpm test 全部通过；按用户真实执行反馈记录，Codex 未自行运行 pnpm。未收到本轮详细测试计数或跳过明细，不推断中文字体项或其他条件用例全部实际执行。开发与自动化门禁通过，发行打包、正式部署、真实业务样本、双端和模型问答验收仍待完成。

## 边界

通用平台附件处理，不是业务 MCP。保留现有 TXT/MD/CSV/DOCX；开启 OCR 后 PDF/PNG/JPG/JPEG 由内部 Python 服务处理。不开启时白名单保持原样，PDF 遇到空文字页明确失败，不再跳过该页后报告完整成功。

Python 依赖锁定 Pillow 11.3.0、pypdfium2 4.30.0，调用系统 Tesseract 的 chi_sim+eng 模型。依照 [PDFium 官方 API](https://pypdfium2.readthedocs.io/en/v4/python_api.html) 与 [Tesseract 官方 CLI](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html) 实施。模型和系统 Tesseract 随 Debian 镜像安装，系统包未做逐包版本锁定；上线供应链固化仍需记录镜像摘要和系统版本。没有外部 OCR API、GPU 或模型 Key 依赖。

PDF 文字页直接提取；无文字或包含嵌入图片的页面全页 OCR（包括同页文字与图片的混合情况）。不提供复杂表格语义、手写识别或图形理解保证；带图片的文字页会付出 OCR 耗时与精度代价。

首版整份失败，不交付部分成功：空白页、未识别页面、平均词置信度低于 0.5、超限或超时均失败，清理原文件和结果。空白页无法与漏识别可靠区分，故用户须移除空白页/拆分重传。0.5 是工程阈值，并非真实样本校准的准确率。即使高于阈值仍可能错漏，UI 明示 OCR 风险，不把置信度当作事实核验。

## 协议与安全

TS 在已有用户/租户/会话鉴权后，只向固定 http://document-parser:8090 或本机 http://127.0.0.1:8090 发送文件字节，不传业务 Token、原文件名、用户参数、任意路径或 URL。配置只能由部署管理；拒绝重定向，响应上限 4 MiB，验证页码连续和字符预算。DNS/内部网络可信是部署前提，不能将该主机名解析到不可信服务。远程或跨主机 OCR 不在此阶段支持范围。

独立 DOCUMENT_PARSER_TOKEN 至少 32 个无空白可见 ASCII 字符，双方配置一致；不要提交实际值。容器只加入专用 internal 网络，无端口发布，非 root、只读根文件系统、受限临时目录、内存/CPU/PID 上限、最多 2 个并发解析，子进程超时 100 秒并终止进程组。TS 默认 OCR 示例超时 110 秒；TS 请求断开后按最多约 250 ms 的轮询间隔检测并终止解析进程组，释放槽位和请求临时目录。该内部接口不支持客户端发送完请求后半关闭写端并继续等待响应；现有 TS fetch 不使用这种传输方式。子进程不继承服务认证密钥，临时目录限定到请求目录，解析进程超时后由父服务清理全部请求文件；容器硬终止时由临时卷生命周期清理；每个 Linux 解析子进程另限制 768 MiB 地址空间、90 秒 CPU 与 32 MiB 单文件输出，Tesseract TSV 读取前检查 16 MiB 上限。HTTP 同时最多 8 个读取连接，上传总预算 15 秒，分块使用 read1 返回已有字节并重新核对剩余时间。不挂载全部附件卷。不等同于病毒扫描或完整 OS 沙箱。

POST /parse?extension=pdf&maxPages=100&maxCharacters=100000，Content-Length 必须提供，Body 是原始字节，Authorization 是服务凭证。只支持固定格式；图片上限 2000 万像素，PDF 按 144 DPI 渲染前检查像素上限，原文件上限 50 MiB。GET /health 无凭证，仅反映启动时引擎依赖及语言包检查成功，不代表真实样本质量通过。

输出 sections 包含 location/text/pageNumber/method/confidence（最后一项仅 OCR）。当前提供页级定位，不提供框选坐标。documents-ocr-v1 与旧 documents-v1 并存，不重新解析历史附件。原文摘要、解析摘要、Run 版本绑定、敏感检查和来源再次鉴权复用原流程；不修改 Context 或业务 Evidence 授权。

## 部署与验证

新增可选 deploy/docker-compose.ocr.yml，叠加在现有部署所需 compose 文件之后；保持原账号、数据库等覆盖文件。它挂载 attachments.ocr.example.json 启用图片和 OCR，构建上下文指向 out/document-parser。用户执行 pack:deploy/pack:local 时按白名单复制 Dockerfile、.dockerignore、requirements.txt、engine.py、server.py，release.json 记录可选服务，不复制本地环境和测试字体。新服务与原平台独立镜像，完全离线部署仍须预先导出/导入镜像，当前不新增离线镜像导出工具。Windows local-compose.ps1 支持 -Ocr；其他部署在现有文件列表最后追加 OCR overlay，保留账号/数据库等原配置。未启用此 overlay 不新增服务或开启图片白名单。

在私有部署环境设置 DOCUMENT_PARSER_TOKEN，勿写进示例文件或聊天日志。健康检查与配置一致性仍必需，开发部署按 ADR-079 不创建备份。本次未执行部署。

仅由用户执行：

```sh
pnpm typecheck
pnpm lint
pnpm build
pnpm test:attachments
pnpm test:attachments:postgres
pnpm test:document-parser
```

Python 测试（需要 requirements.txt 中依赖）：

```sh
python3 -m unittest discover -s tests/document-parser -p 'test_*.py'
```

TS transport 测试模拟服务占用本机 8090，请在未启动本机 OCR 服务时运行。新增验证涵盖启动配置、网络限制、重定向拒绝、响应格式/大小/页码/置信度、超时、真实 AttachmentService 的 OCR 版本/归属/敏感检查与失败文件清理；这些 TS 用例尚未执行。

`test:document-parser` 由独立 Node 脚本编排 Docker，不间接调用 pnpm；用户可通过 pnpm 脚本统一执行。默认包含英文真实识别，中文字体不随服务发布。设置 OCR_TEST_CHINESE_FONT 为本地中文字体后，测试器只读挂载它到临时容器，中文用例未配置时明确 skip。Docker Desktop 需要允许访问该字体所在目录，字体不上传外部服务。

本轮真实执行：发行输入白名单测试 1 项通过；Python 引擎/HTTP/进程边界测试 9 项通过（OCR 词文本部分为明确 Mock）；独立容器真实 OCR 7 项通过，包含中文、英文、透明 PNG、文本 PDF、混合 PDF、同页文字与图片、空白/格式/页数限制拒绝。合成样本以 Pillow 与 PDFium 临时生成，未使用真实用户资料或模型 Key。真实中文测试使用本机中文字体的只读临时挂载，字体未进入源码或镜像。另外验证 HTTP 连接断开后的真实进程终止、临时文件删除，以及解码器损坏输出映射为解析失败；不把内部输出损坏归为用户请求错误。镜像构建通过，标准 Compose 与 macOS Compose 叠加配置核验通过：保留平台 default/integration 网络、私有 OCR 网络、正确替换附件配置、解析端口不发布。未更改运行中的平台容器。

真实部署验收仍需：业务样本中文/英文图片、扫描/混合 PDF、模糊页、超时、超像素/页数/字符、跨用户和跨会话拒绝、双端上传、历史恢复与来源查看。真实模型问答仍待用户验收，合成 OCR 成功不代表业务识别准确率或平台门禁通过。
