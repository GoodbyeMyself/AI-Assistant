# High Quality Datasets MCP：只读 Python 服务镜像。
# 构建上下文为 deploy/，依赖 deploy/out/high-quality-datasets 发行目录（pack:hqd 生成）。
FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /bin/uv

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1

# 先只同步第三方依赖，利用镜像层缓存；项目本身随后安装。
COPY out/high-quality-datasets/pyproject.toml out/high-quality-datasets/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache

COPY out/high-quality-datasets/src ./src
COPY out/high-quality-datasets/tools ./tools
COPY out/high-quality-datasets/skills ./skills
RUN uv sync --frozen --no-dev --no-cache

ENV HQD_ENV=production \
    HQD_MCP_HOST=0.0.0.0 \
    HQD_MCP_PORT=3102 \
    HQD_MCP_TOOLS_DIR=/app/tools \
    HQD_MCP_SKILLS_DIR=/app/skills

RUN useradd -u 10001 -m appuser \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 3102

HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=12 \
    CMD python -c "import urllib.request,sys;sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:3102/health',timeout=3).status==200 else 1)"

CMD ["uv", "run", "--no-sync", "python", "-m", "hqd_mcp", "--transport", "http"]
