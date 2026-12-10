# Multi-stage: build the static bundle, then serve it with nginx —
# same shape as your other Vite-based VJ frontends.
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
ARG VITE_API_BASE_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ARG VITE_AUTH_URL
ENV VITE_AUTH_URL=$VITE_AUTH_URL
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
RUN chown -R node:node /app
USER node
RUN npm run build

# alpine-slim, not alpine: the full image installs nginx-module-* packages that
# require nginx~<minor>, and pins exact versions in /etc/apk/world. Together
# those make nginx itself unupgradable, so a published Alpine fix can't be
# applied without a new base image. Slim ships no modules, and this config uses
# none (gzip and proxying are built in).
FROM nginx:alpine-slim
# `apk add --upgrade nginx` drops the exact-version pin and takes Alpine's
# patched build; the plain upgrade covers openssl, zlib, busybox and the rest.
# Build with `docker build --pull` so the base layer is current too.
RUN apk --no-cache upgrade && apk add --no-cache --upgrade nginx
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
