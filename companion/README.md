# Compagnon Yazzy TV — tunnel WireGuard « États-Unis » via Wireproxy

Le navigateur ne peut pas lancer un binaire, écrire un fichier système, détenir une clé
privée WireGuard ni choisir un proxy depuis JavaScript. Ce petit service local (Node ≥ 20,
**aucune dépendance npm**) comble ce manque :

- il gère plusieurs **profils WireGuard** (États-Unis, Royaume-Uni…) et la bascule d'un pays à l'autre ;
- il génère et valide la configuration de [Wireproxy](https://github.com/windtf/wireproxy) ;
- il démarre / arrête `wireproxy` (proxy HTTP + SOCKS5 sur la boucle locale) ;
- il expose un **relais** que Yazzy TV utilise pour faire sortir ses flux (playlists,
  API Xtream, segments HLS) par une IP **américaine** ;
- il vérifie le pays de sortie (`US` / `GB`) et prévient l'interface sinon ;
- il démarre le tunnel tout seul au boot du serveur (actif par défaut, `YAZZY_AUTOSTART=0` pour le désactiver), utile sur Render.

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

## 2. Fournir des configurations WireGuard (profils US / UK)

Dans **Paramètres → Tunnel multi-serveurs**, ajoute autant de profils que nécessaire : nom,
pays (🇺🇸 États-Unis, 🇬🇧 Royaume-Uni…), puis colle ou importe le fichier `.conf` (`wg-quick`)
du serveur correspondant. Chaque profil est écrit en `0600` dans
`~/.config/yazzy-wireproxy/profiles/<id>.conf` ; l'interface n'en reçoit jamais la clé privée.
Le profil actif est ensuite référencé dans `wireproxy.conf` :

```ini
WGConfig = /home/<user>/.config/yazzy-wireproxy/profiles/serveur-us.conf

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
npm run test:tunnel        # 16 + 9 + 4 vérifications (compagnon, HLS via tunnel, sondage)
```

Le script `scripts/install-wireproxy.sh` fait tout d'un coup (installation + lancement) :

```bash
./scripts/install-wireproxy.sh                # go install (ou archive de release) puis npm run companion
./scripts/install-wireproxy.sh --install-only # installation seule
WIREPROXY_VERSION=v1.1.3 ./scripts/install-wireproxy.sh
```

Au démarrage, le compagnon :

1. amorce les profils éventuellement fournis par `YAZZY_PROFILE_US_B64` / `YAZZY_PROFILE_GB_B64` ;
2. détecte `wireproxy -v` ;
3. valide la configuration avec `wireproxy -n -c` (`Config OK`) ;
4. lance `wireproxy -c <conf> -i 127.0.0.1:9080 -s` et attend que les ports répondent ;
5. interroge `/readyz`, `/metrics`, puis `https://ipinfo.io/json` **à travers le tunnel**
   pour confirmer le pays de sortie ;
6. démarre le tunnel immédiatement (trois tentatives espacées de 5 s), sauf `YAZZY_AUTOSTART=0` ou mode démonstration.

## 4. API (loopback uniquement)

| Méthode | Route | Description |
| --- | --- | --- |
| `GET` | `/companion/ping` | sonde publique sans jeton (health check Render) |
| `GET` | `/companion/status` | binaire, version, processus, ports, profils, dernière sortie |
| `GET` | `/companion/profiles` | profils (id, nom, pays, endpoint) et profil actif — jamais de clé |
| `POST` | `/companion/profiles` | `{ name, country, wgQuick, activate }` → nouveau profil + `-n` |
| `POST` | `/companion/profiles/activate` | `{ id }` → bascule US ↔ UK (redémarre le tunnel s'il tourne) |
| `POST` | `/companion/profiles/delete` | `{ id }` → supprime un profil |
| `POST` | `/companion/config` | `{ httpPort, socks5Port, healthPort, fullTunnel, tunnelDomains, username, password }` → écrit + `-n` |
| `POST` | `/companion/start` | valide puis démarre (corps facultatif, mêmes champs) |
| `POST` | `/companion/stop` | `SIGTERM` sur Wireproxy |
| `GET` | `/companion/health` | `/readyz`, résumé `/metrics`, sortie |
| `GET` | `/companion/exit` | `{ ip, country, countryName, us }` via le tunnel |
| `GET` | `/companion/proxy?url=…` | relais HTTP(S) via SOCKS5, `Range` conservé, redirections suivies |

Variables d'environnement :

| Variable | Défaut | Sens |
| --- | --- | --- |
| `PORT` / `YAZZY_COMPANION_PORT` | `8787` | port d'écoute (Render impose `PORT`) |
| `YAZZY_COMPANION_HOST` | `127.0.0.1` | `0.0.0.0` en conteneur/hébergement |
| `YAZZY_COMPANION_TOKEN` | — | jeton exigé (`x-yazzy-token`, `Bearer` ou `?token=` sur `/proxy`) |
| `YAZZY_AUTOSTART` | `1` | `0` : n'auto-démarre pas le tunnel (défaut : activé) |
| `YAZZY_ENV_FILE` | `.env` du dépôt | chemin d'un autre fichier ; `none` pour ignorer complètement `.env` (tests hermétiques) |
| `YAZZY_PROFILE_US_B64`, `YAZZY_PROFILE_GB_B64` | — | profils amorcés depuis l'environnement (base64 du `.conf`) |
| `YAZZY_PROFILE_US`, `YAZZY_PROFILE_GB` | — | idem, avec `\n` littéraux |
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

## 6. Déploiement Render (ou tout PaaS Docker)

Le fichier [`render.yaml`](../render.yaml) décrit deux services : l'application statique
(`npm run build` → `dist`) et le compagnon en Docker (`companion/Dockerfile`, qui compile
Wireproxy `v1.1.3` puis exécute `node companion/server.mjs`).

```bash
# équivalent local de l'image Render
docker build -f companion/Dockerfile -t yazzy-companion .
docker run --rm -p 8787:8787 -e YAZZY_COMPANION_TOKEN=secret yazzy-companion
```

Variables à renseigner côté Render (voir les commentaires de `render.yaml`) :

| Service | Variable | Valeur |
| --- | --- | --- |
| compagnon | `YAZZY_COMPANION_TOKEN` | secret long (identique à `VITE_COMPANION_TOKEN`) |
| compagnon | `YAZZY_COMPANION_ALLOWED_ORIGINS` | `https://<site>.onrender.com` |
| compagnon | `YAZZY_AUTOSTART` | `1` |
| site | `VITE_COMPANION_URL` | `https://<compagnon>.onrender.com/companion` |
| site | `VITE_COMPANION_TOKEN` | même secret |

⚠️ **Un compagnon public est un relais** : sans jeton, n'importe qui pourrait démarrer le
tunnel et sortir par ton IP WireGuard. Le jeton est compilé dans le bundle JavaScript du site
donc lisible par un utilisateur déterminé ; pour une exposition publique large, ajoute une
authentification devant le service (Render Private Service, Cloudflare Access, ou un vrai
back-end avec comptes). En local, garde `YAZZY_COMPANION_HOST=127.0.0.1`.

## 7. Pile Docker complète (application + compagnon)

Le `docker-compose.yml` à la racine démarre les deux services en une commande :

```bash
cp .env.docker.example .env      # COMPANION_TOKEN obligatoire
docker compose up --build        # application sur http://localhost:8080
```

| Service | Image | Rôle |
| --- | --- | --- |
| `app` | `Dockerfile` (build Vite + nginx) | sert le SPA et relaie `/companion/*` vers `companion:8787` |
| `companion` | `companion/Dockerfile` (Go + Node) | profils WireGuard, tunnel et relais des flux, volume `companion-data:/data` |

Variables lues depuis `.env` : `COMPANION_TOKEN` (obligatoire), `COMPANION_ALLOWED_ORIGINS`
(défaut `http://localhost:8080`), `YAZZY_AUTOSTART`, `YAZZY_PROFILE_US_B64`,
`YAZZY_PROFILE_GB_B64`, `VITE_TMDB_TOKEN`. L’application est compilée avec
`VITE_COMPANION_TOKEN` (même valeur) et une URL relative, donc aucun CORS n’est nécessaire.
Le port `127.0.0.1:8787` reste publié pour configurer le proxy du navigateur ou déboguer.

## 8. Limites connues

- Les **iframes** (lecteur Fluxora) ne peuvent pas être redirigées par JavaScript : il faut
  configurer le proxy HTTP du navigateur (`127.0.0.1:25345`) pour les tunneliser aussi.
- Le proxy `[http]` de Wireproxy n'accepte que `GET` et `CONNECT` ; le compagnon utilise donc
  **SOCKS5** pour relayer (toutes méthodes, DNS résolu par le pair).
- UDP/QUIC n'est pas relayé : les flux HLS/DASH restent en TCP.
- Un flux `<video src>` progressif passe par le relais (avec `Range`), mais pas les
  sous-titres externes chargés par `<track>` hors HLS.
- `npm run companion:demo` **ne chiffre rien** : c'est uniquement pour tester l'interface.
