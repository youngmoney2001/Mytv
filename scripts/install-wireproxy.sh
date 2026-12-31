#!/usr/bin/env bash
# Installe Wireproxy (client WireGuard en espace utilisateur) puis lance le
# compagnon Yazzy TV. Utilisable en local, en CI et comme start command Render.
#
#   ./scripts/install-wireproxy.sh                # installe puis lance le compagnon
#   ./scripts/install-wireproxy.sh --install-only # installe seulement
#   WIREPROXY_VERSION=v1.1.3 ./scripts/install-wireproxy.sh
#
# Ordre des stratégies :
#   1. binaire déjà présent et fonctionnel (aucune action) ;
#   2. `go install github.com/windtf/wireproxy/cmd/wireproxy@<version>` ;
#   3. téléchargement de l'archive de release GitHub (linux/darwin, amd64/arm64).
set -euo pipefail

VERSION="${WIREPROXY_VERSION:-v1.1.3}"
PREFIX="${YAZZY_PREFIX:-$PWD/.local}"
BIN_DIR="$PREFIX/bin"
INSTALL_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --install-only) INSTALL_ONLY=1 ;;
    -h|--help)
      sed -n '2,14p' "$0"
      exit 0
      ;;
    *) echo "Option inconnue : $arg" >&2; exit 2 ;;
  esac
done

log() { printf '\033[1;34m[wireproxy]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[wireproxy]\033[0m %s\n' "$*" >&2; }
fail() { printf '\033[1;31m[wireproxy]\033[0m %s\n' "$*" >&2; exit 1; }

need() {
  command -v "$1" >/dev/null 2>&1 || fail "Commande requise absente : $1"
}

works() {
  "$1" -v >/dev/null 2>&1
}

target_bin="$BIN_DIR/wireproxy"
mkdir -p "$BIN_DIR"

# 1. Binaire déjà disponible ?
if command -v wireproxy >/dev/null 2>&1 && works "$(command -v wireproxy)"; then
  found="$(command -v wireproxy)"
  log "Wireproxy déjà installé : $found ($("$found" -v 2>&1 | head -n1))"
  export YAZZY_WIREPROXY_BIN="${YAZZY_WIREPROXY_BIN:-$found}"
elif [ -x "$target_bin" ] && works "$target_bin"; then
  log "Wireproxy déjà installé : $target_bin"
  export YAZZY_WIREPROXY_BIN="${YAZZY_WIREPROXY_BIN:-$target_bin}"
else
  installed=0

  # 2. `go install` (le module n'est pas un paquet npm : Go reste la voie officielle).
  if command -v go >/dev/null 2>&1; then
    log "Compilation via go install github.com/windtf/wireproxy/cmd/wireproxy@$VERSION"
    if GOBIN="$BIN_DIR" GOFLAGS="${GOFLAGS:-}" go install "github.com/windtf/wireproxy/cmd/wireproxy@$VERSION"; then
      if works "$target_bin"; then
        installed=1
        export YAZZY_WIREPROXY_BIN="${YAZZY_WIREPROXY_BIN:-$target_bin}"
        log "Wireproxy compilé : $target_bin ($("$target_bin" -v 2>&1 | head -n1))"
      fi
    else
      warn "go install a échoué (réseau proxy.golang.org ?) : tentative par archive de release."
    fi
  else
    warn "Go n'est pas installé : téléchargement de l'archive de release."
  fi

  # 3. Archive de release GitHub.
  if [ "$installed" -eq 0 ]; then
    need curl
    need tar
    os="$(uname -s | tr '[:upper:]' '[:lower:]')"   # linux | darwin
    arch="$(uname -m)"
    case "$arch" in
      x86_64|amd64) arch="amd64" ;;
      aarch64|arm64) arch="arm64" ;;
      armv7l|armv6l) arch="arm" ;;
      *) fail "Architecture non prise en charge : $arch" ;;
    esac
    case "$os" in
      linux|darwin) ;;
      *) fail "Système non pris en charge par ce script : $os (utilise Docker ou l'archive Windows)." ;;
    esac

    asset="wireproxy_${os}_${arch}.tar.gz"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    log "Téléchargement de $asset ($VERSION)"
    curl -fsSL "https://github.com/windtf/wireproxy/releases/download/$VERSION/$asset" -o "$tmp/$asset" \
      || fail "Téléchargement impossible : $asset ($VERSION)"
    if curl -fsSL "https://github.com/windtf/wireproxy/releases/download/$VERSION/checksums.txt" -o "$tmp/checksums.txt" 2>/dev/null; then
      expected="$(grep " ${asset}\$" "$tmp/checksums.txt" | awk '{print $1}' | head -n1 || true)"
      if [ -n "$expected" ]; then
        if command -v sha256sum >/dev/null 2>&1; then
          actual="$(sha256sum "$tmp/$asset" | awk '{print $1}')"
        else
          actual="$(shasum -a 256 "$tmp/$asset" | awk '{print $1}')"
        fi
        [ "$expected" = "$actual" ] || fail "Checksum invalide pour $asset"
        log "Checksum vérifié."
      fi
    else
      warn "checksums.txt indisponible : vérification ignorée."
    fi
    tar -xzf "$tmp/$asset" -C "$tmp"
    found="$(find "$tmp" -type f -name wireproxy -perm -u+x | head -n1)"
    [ -n "$found" ] || fail "Binaire wireproxy introuvable dans l'archive."
    install -m 0755 "$found" "$target_bin"
    works "$target_bin" || fail "Le binaire téléchargé ne démarre pas."
    export YAZZY_WIREPROXY_BIN="${YAZZY_WIREPROXY_BIN:-$target_bin}"
    log "Wireproxy installé : $target_bin ($("$target_bin" -v 2>&1 | head -n1))"
  fi
fi

export PATH="$BIN_DIR:$PATH"

if [ "$INSTALL_ONLY" -eq 1 ]; then
  log "Installation terminée (mode --install-only)."
  exit 0
fi

# 4. Lancement du compagnon, qui pilote Wireproxy pour Yazzy TV.
need node
log "Démarrage du compagnon Yazzy TV sur ${YAZZY_COMPANION_HOST:-127.0.0.1}:${PORT:-${YAZZY_COMPANION_PORT:-8787}}"
exec npm run companion
