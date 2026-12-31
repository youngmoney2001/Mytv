# Application Yazzy TV (build statique Vite servi par nginx).
#
# Utilisée par docker-compose.yml (service `app`) et par tout hébergeur Docker.
#   docker build -t yazzy-tv --build-arg VITE_COMPANION_TOKEN=secret .
#   docker run --rm -p 8080:80 yazzy-tv
#
# nginx sert le SPA et relaie /companion vers le service `companion` : le
# navigateur n'appelle donc jamais 127.0.0.1 et aucun CORS n'est nécessaire.

### 1. Build
FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# VITE_COMPANION_URL reste vide : l'application appelle /companion, relayé par nginx.
ARG VITE_COMPANION_URL=""
ARG VITE_COMPANION_TOKEN=""
ARG VITE_TMDB_TOKEN=""
ENV VITE_COMPANION_URL=$VITE_COMPANION_URL \
    VITE_COMPANION_TOKEN=$VITE_COMPANION_TOKEN \
    VITE_TMDB_TOKEN=$VITE_TMDB_TOKEN

RUN npm run build

### 2. Service
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
