#!/usr/bin/env bash
# Préflight de déploiement : tout ce qui doit passer avant de publier Yazzy TV.
#
#   ./scripts/deploy-check.sh              # vérifications + build
#   ./scripts/deploy-check.sh --install    # + npm ci
#   ./scripts/deploy-check.sh --skip-tests # typecheck + build seulement
#
# Utilisé en local et par Render (buildCommand), donc sans dépendance externe :
# les tests utilisent le faux Wireproxy de `companion/bin/`, aucun réseau requis.
set -euo pipefail

cd "$(dirname "$0")/.."

INSTALL=0
SKIP_TESTS=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    --skip-tests) SKIP_TESTS=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Option inconnue : $arg" >&2; exit 2 ;;
  esac
done

step() { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m  ✓ %s\033[0m\n' "$*"; }
ko() { printf '\033[1;31m  ✗ %s\033[0m\n' "$*" >&2; exit 1; }

step "Environnement"
command -v node >/dev/null || ko "Node.js est requis"
node_version="$(node -p 'process.versions.node')"
node_major="${node_version%%.*}"
[ "$node_major" -ge 20 ] || ko "Node.js 20+ requis (détecté : $node_version)"
ok "Node.js $node_version"
command -v npm >/dev/null || ko "npm est requis"
ok "npm $(npm -v)"

if [ "$INSTALL" -eq 1 ]; then
  step "Installation des dépendances"
  npm ci --no-audit --no-fund
  ok "npm ci terminé"
fi

[ -d node_modules ] || ko "node_modules absent : lance « npm ci » (ou --install)"

step "TypeScript"
npm run --silent typecheck
ok "types valides"

if [ "$SKIP_TESTS" -eq 0 ]; then
  step "Tests du tunnel et du HLS"
  node companion/tests/smoke.mjs 2>&1 | tail -n 2
  node companion/tests/hls-relay.mjs 2>&1 | tail -n 2
  node companion/tests/streams-probe.mjs 2>&1 | tail -n 2
  ok "compagnon, HLS et sondage validés"

  step "Tests du catalogue films/séries"
  node scripts/build-media-lib.mjs >/dev/null
  node companion/tests/media-catalog.mjs 2>&1 | tail -n 2
  node companion/tests/render-env.mjs 2>&1 | tail -n 2
  ok "catalogue Fluxora/TMDB et injection des variables Render validés"
fi

step "Build de production"
npm run --silent build
[ -f dist/index.html ] || ko "dist/index.html manquant après le build"
ok "dist/ généré ($(du -sh dist | cut -f1))"

step "Fuite de secrets"
node scripts/check-bundle-secrets.mjs || ko "un secret du .env apparaît dans le bundle"
ok "aucun secret serveur dans le bundle"

step "Contrôles de configuration"
# Les valeurs vivent dans les fichiers versionnés, pas dans l'environnement du shell.
for env_file in .env .env.production; do
  if [ -f "$env_file" ]; then
    set -a
    # shellcheck disable=SC1090
    . "./$env_file"
    set +a
    ok "$env_file chargé"
  fi
done
if printf '%s' "${VITE_COMPANION_TOKEN:-}" | grep -q .; then
  ok "VITE_COMPANION_TOKEN défini (compilé dans le bundle)"
else
  printf '\033[1;33m  ! VITE_COMPANION_TOKEN absent : le compagnon hébergé refusera les requêtes (401).\033[0m\n'
fi
if printf '%s' "${VITE_COMPANION_URL:-}" | grep -q .; then
  ok "VITE_COMPANION_URL = $VITE_COMPANION_URL"
else
  printf '\033[1;33m  ! VITE_COMPANION_URL absent : l’application appellera /companion en relatif (Vite/nginx).\033[0m\n'
fi
if printf '%s' "${VITE_TMDB_TOKEN:-}" | grep -q .; then
  ok "VITE_TMDB_TOKEN défini (fiches et catalogue TMDB)"
else
  printf '\033[1;33m  ! VITE_TMDB_TOKEN vide : films/séries limités au catalogue Fluxora, sans fiches TMDB ni liste d’épisodes complète.\033[0m\n'
fi
if printf '%s' "${YAZZY_PROFILE_US_B64:-}" | grep -q .; then
  ok "YAZZY_PROFILE_US_B64 défini (profil WireGuard envoyé au compagnon)"
else
  printf '\033[1;33m  ! YAZZY_PROFILE_US_B64 vide : le compagnon n’aura aucun profil au premier démarrage.\033[0m\n'
fi
if command -v wireproxy >/dev/null 2>&1; then
  ok "Wireproxy disponible : $(wireproxy -v 2>&1 | head -n1)"
elif [ -x .local/bin/wireproxy ]; then
  ok "Wireproxy local : .local/bin/wireproxy"
else
  printf '\033[1;33m  ! Wireproxy absent sur cette machine (sans objet pour un site statique Render).\033[0m\n'
fi
if command -v docker >/dev/null 2>&1; then
  docker compose config >/dev/null 2>&1 && ok "docker-compose.yml valide" || printf '\033[1;33m  ! docker compose config a échoué\033[0m\n'
else
  printf '\033[1;33m  ! docker absent : vérification de docker-compose.yml ignorée.\033[0m\n'
fi

printf '\n\033[1;32mPrêt pour le déploiement.\033[0m Après publication : npm run verify:render -- --site <url> --companion <url> --token <jeton>\n'
