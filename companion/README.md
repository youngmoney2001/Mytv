# Compagnon Yazzy TV — tunnel WireGuard « États-Unis » via Wireproxy

Le navigateur ne peut pas lancer un binaire, écrire un fichier système, détenir une clé
privée WireGuard ni choisir un proxy depuis JavaScript. Ce petit service local (Node ≥ 20,
**aucune dépendance npm**) comble ce manque :

- il génère et valide la configuration de [Wireproxy](https://github.com/windtf/wireproxy) ;
- il démarre / arrête `wireproxy` (proxy HTTP + SOCKS5 sur la boucle locale) ;
- il expose un **relais** que Yazzy TV utilise pour faire sortir ses flux (playlists,
  API Xtream, segments HLS) par une IP **américaine** ;
- il vérifie le pays de sortie (`US`) et prévient l'interface sinon.

```text
Yazzy TV (React)  ──/companion/*──►  compagnon (127.0.0.1:8787)
                                        │  wireproxy -c ~/.config/yazzy-wireproxy/wireproxy.conf
                                        ▼
                                     Wireproxy  [http] 127.0.0.1:25345 · [Socks5] 127.0.0.1:25344
                                        ▼
                                     pair WireGuard américain (Endpoint du .conf)
```

## 1. Installer Wireproxy (une fois)

```bash
# Option A — via Go
go install github.com/windtf/wireproxy/cmd/wireproxy@v1.1.3

# Option B — binaire (releases v1.1.3, vérifier checksums.txt)
#   https://github.com/windtf/wireproxy/releases/tag/v1.1.3

# Option C — depuis les sources
git clone https://github.com/windtf/wireproxy.git && cd wireproxy && make
```

Le compagnon cherche `wireproxy` dans le `PATH` ; sinon indique son chemin :

```bash
YAZZY_WIREPROXY_BIN=/chemin/vers/wireproxy node companion/server.mjs
```

## 2. Fournir une configuration WireGuard américaine

Colle dans **Paramètres → Tunnel États-Unis** le fichier `.conf` (`wg-quick`) de ton
serveur WireGuard situé aux États-Unis, ou importe-le. Le compagnon l'écrit en `0600`
dans `~/.config/yazzy-wireproxy/wg.conf`, puis génère `wireproxy.conf` :

```ini
WGConfig = wg.conf

[http]
BindAddress = 127.0.0.1:25345

[Socks5]
BindAddress = 127.0.0.1:25344

[Resolve]
ResolveStrategy = auto
```

Avec `AllowedIPs = 0.0.0.0/0` (mode « Tout le trafic »), **chaque** flux relayé sort par le
pair américain. Le mode sélectif ajoute `TunnelDomains = ^(.*\.)?domaine$` (une expression
RE2 par ligne) pour ne tunneliser que certains domaines.

## 3. Lancer le compagnon

```bash
npm run companion          # http://127.0.0.1:8787
npm run companion:demo     # démo sans Wireproxy (proxies directs, sans tunnel)
npm run companion:test     # 13 vérifications de bout en bout
```

Au démarrage, le compagnon :

1. détecte `wireproxy -v` ;
2. valide la configuration avec `wireproxy -n -c` (`Config OK`) ;
3. lance `wireproxy -c <conf> -i 127.0.0.1:9080 -s` et attend que les ports répondent ;
4. interroge `/readyz`, `/metrics`, puis `https://ipinfo.io/json` **à travers le tunnel**
   pour confirmer le pays de sortie.

## 4. API (loopback uniquement)

| Méthode | Route | Description |
| --- | --- | --- |
| `GET` | `/companion/status` | binaire, version, processus, ports, config, dernière sortie |
| `POST` | `/companion/config` | `{ wgQuick, httpPort, socks5Port, healthPort, fullTunnel, tunnelDomains, username, password }` → écrit + `-n` |
| `POST` | `/companion/start` | valide puis démarre (corps facultatif, mêmes champs) |
| `POST` | `/companion/stop` | `SIGTERM` sur Wireproxy |
| `GET` | `/companion/health` | `/readyz`, résumé `/metrics`, sortie |
| `GET` | `/companion/exit` | `{ ip, country, countryName, us }` via le tunnel |
| `GET` | `/companion/proxy?url=…` | relais HTTP(S) via SOCKS5, `Range` conservé, redirections suivies |

Variables d'environnement :

| Variable | Défaut | Sens |
| --- | --- | --- |
| `YAZZY_COMPANION_PORT` | `8787` | port d'écoute (boucle locale) |
| `YAZZY_COMPANION_HOME` | `~/.config/yazzy-wireproxy` | config, `wg.conf`, `settings.json` |
| `YAZZY_WIREPROXY_BIN` | `wireproxy` | binaire utilisé |
| `YAZZY_COMPANION_ALLOWED_ORIGINS` | — | origines supplémentaires (`https://mon-app`, `*.exemple`) |
| `YAZZY_EXIT_ENDPOINTS` | ipinfo.io, ipapi.co | services de géolocalisation de sortie |
| `YAZZY_COMPANION_VERBOSE` | — | logs détaillés |

## 5. Sécurité

- écoute **127.0.0.1** uniquement ; les origines distantes sont refusées (`403`) ;
- les `POST` exigent l'en-tête `x-yazzy-companion: 1` (protection CSRF) ;
- `wg.conf`, `wireproxy.conf` et `settings.json` sont écrits en `0600` ; le répertoire en `0700` ;
- la clé privée n'est **jamais** renvoyée par l'API, jamais stockée dans `localStorage`,
  jamais dans une variable `VITE_*` (elle finirait dans le bundle public) ;
- après démarrage, Wireproxy verrouille l'accès fichiers (Landlock) : la config n'est plus relue ;
- mot de passe proxy sans espace, `Password` masqué dans les messages d'erreur.

## 6. Limites connues

- Les **iframes** (lecteur Fluxora) ne peuvent pas être redirigées par JavaScript : il faut
  configurer le proxy HTTP du navigateur (`127.0.0.1:25345`) pour les tunneliser aussi.
- Le proxy `[http]` de Wireproxy n'accepte que `GET` et `CONNECT` ; le compagnon utilise donc
  **SOCKS5** pour relayer (toutes méthodes, DNS résolu par le pair).
- UDP/QUIC n'est pas relayé : les flux HLS/DASH restent en TCP.
- Un flux `<video src>` progressif passe par le relais (avec `Range`), mais pas les
  sous-titres externes chargés par `<track>` hors HLS.
- `npm run companion:demo` **ne chiffre rien** : c'est uniquement pour tester l'interface.
