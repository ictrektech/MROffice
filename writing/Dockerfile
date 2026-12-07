FROM node:22-bookworm-slim AS pi
RUN npm install -g --ignore-scripts --no-fund --no-audit @earendil-works/pi-coding-agent@1.1.0 \
 && test -f /usr/local/lib/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js

FROM python:3.12-slim-bookworm
ARG APT_MIRROR=https://mirrors.huaweicloud.com
RUN sed -i "s|http://deb.debian.org|$APT_MIRROR|g" /etc/apt/sources.list.d/debian.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends chromium libreoffice-writer poppler-utils fonts-noto-cjk iptables curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY writing/vendor/server/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt pymupdf
COPY --from=pi /usr/local/bin/node /usr/local/bin/node
COPY --from=pi /usr/local/lib/node_modules/@earendil-works/pi-coding-agent /opt/pi
RUN printf '#!/bin/sh\nexec /usr/local/bin/node /opt/pi/dist/bundle/cli.js "$@"\n' > /usr/local/bin/pi \
 && chmod +x /usr/local/bin/pi

ARG OFFICECLI_VERSION=1.0.151
RUN set -eu; arch="$(dpkg --print-architecture)"; \
    case "$arch" in amd64) asset=officecli-linux-x64;; arm64) asset=officecli-linux-arm64;; *) exit 1;; esac; \
    base="https://github.com/iOfficeAI/OfficeCLI/releases/download/v${OFFICECLI_VERSION}"; \
    curl -fsSL --retry 2 --max-time 150 "https://gh-proxy.com/$base/$asset" -o /usr/local/bin/officecli \
      || curl -fsSL --retry 2 --max-time 300 "$base/$asset" -o /usr/local/bin/officecli; \
    curl -fsSL --retry 2 --max-time 45 "$base/SHA256SUMS" -o /tmp/SHA256SUMS; \
    expected="$(awk -v a="$asset" '$2 == a || $2 == "*"a {print $1}' /tmp/SHA256SUMS)"; \
    echo "$expected  /usr/local/bin/officecli" | sha256sum -c -; \
    chmod +x /usr/local/bin/officecli; rm /tmp/SHA256SUMS

COPY writing/vendor/vendor/patent-skills/ /opt/patent-skills/
COPY writing/vendor/server/tools/rewrite_skills.py /app/rewrite_skills.py
RUN python /app/rewrite_skills.py --src /opt/patent-skills --dest /opt/patent-skills --root /opt/patent-skills --in-place
COPY writing/vendor/server/*.py ./
COPY writing/vendor/LICENSE.txt /app/V-OFFICE-LICENSE.txt
COPY writing/main.py writing/model_access.py ./
ENV V_OFFICE_AI_HOME=/data \
    V_OFFICE_AI_SKILLS=/opt/patent-skills \
    V_OFFICE_AI_MODEL_SOURCE=scheduler \
    V_OFFICE_AI_BASE_URL=http://127.0.0.1:5000/internal/v1 \
    PATENT_BROWSER_PATH=/usr/bin/chromium \
    OFFICECLI_SKIP_UPDATE=1 \
    OFFICECLI_NO_AUTO_RESIDENT=1
EXPOSE 5000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "5000", "--no-access-log"]
