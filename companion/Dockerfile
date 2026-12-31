# Compagnon Yazzy TV + Wireproxy — image de déploiement (Render, Fly.io, Docker local)
#
# Construction :
#   docker build -f companion/Dockerfile -t yazzy-companion .
# Exécution locale :
#   docker run --rm -p 8787:8787 -e YAZZY_COMPANION_TOKEN=secret yazzy-companion

# --- 1. Compilation de Wireproxy (client WireGuard en espace utilisateur) ---
FROM golang:1.26-bookworm AS wireproxy

ARG WIREPROXY_VERSION=v1.1.3
ENV CGO_ENABLED=0
RUN GOBIN=/out go install github.com/windtf/wireproxy/cmd/wireproxy@${WIREPROXY_VERSION}

# --- 2. Exécution du compagnon ---
FROM node:22-bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=wireproxy /out/wireproxy /usr/local/bin/wireproxy

WORKDIR /app
COPY companion/ ./companion/

# Variables d'environnement du dépôt privé (voir docs/production.md) : le
# compagnon les charge au démarrage si Render n'en fournit pas (ou fournit une
# valeur vide). Sans ces fichiers, il faut définir YAZZY_* dans le service.
COPY .env .env.production /app/
RUN chmod 600 /app/.env /app/.env.production

# Tests du compagnon exécutés à la construction de l'image (sans réseau externe :
# ils utilisent le faux Wireproxy de companion/bin et des ports éphémères).
# Un échec bloque le déploiement Render.
RUN node companion/tests/smoke.mjs \
    && node companion/tests/streams-probe.mjs \
    && echo 'tests du compagnon OK'

ENV NODE_ENV=production \
    YAZZY_COMPANION_HOST=0.0.0.0 \
    YAZZY_COMPANION_HOME=/data \
    YAZZY_WIREPROXY_BIN=/usr/local/bin/wireproxy \
    PORT=10000

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 10000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const t=process.env.YAZZY_COMPANION_TOKEN||'';fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/companion/ping',{headers:t?{'x-yazzy-token':t}:{}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "companion/server.mjs"]
