# 仅为受信 Runner 提供 Docker CLI。制品在独立执行容器内运行。
FROM docker:28-cli AS docker-cli
FROM node:22-bookworm-slim

WORKDIR /opt/assistant/integration-runner
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY ops/integration-runner.mjs ops/check-integration-runner.mjs ./

CMD ["node", "integration-runner.mjs"]
