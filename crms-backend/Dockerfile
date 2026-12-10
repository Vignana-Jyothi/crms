FROM node:24-bookworm-slim AS prisma-build

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY package*.json ./
RUN npm install
COPY prisma ./prisma
RUN npx prisma generate

FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

# `upgrade` patches packages that ship preinstalled in the base image, which
# `install` alone never touches — that is where image scanners find fixed
# HIGH/CRITICAL CVEs. Build with `docker build --pull` to get a current base.
RUN apt-get update -y && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends \
    openssl ca-certificates \
    python3 python3-pip python3-venv \
    tesseract-ocr tesseract-ocr-eng \
    libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN pip install --no-cache-dir opencv-python-headless pytesseract numpy openpyxl pdfplumber pypdfium2

COPY package*.json ./
RUN npm install --omit=dev
COPY --from=prisma-build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=prisma-build /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY prisma ./prisma
COPY src ./src
COPY ecosystem.config.js ./ecosystem.config.js

EXPOSE 4000

CMD ["npx", "pm2-runtime", "ecosystem.config.js"]
