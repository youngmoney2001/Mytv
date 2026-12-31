# Intégration de Wireproxy dans Yazzy TV — recherches et procédure

> Document de recherche basé sur le dépôt officiel **[windtf/wireproxy](https://github.com/windtf/wireproxy)** (ancien `octeep/wireproxy`, redirigé), licence ISC, ~6 000 étoiles, dernière release **`v1.1.3`** (16/07/2026), HEAD actif en novembre 2026.
> Ce document décrit **comment** intégrer Wireproxy à notre application React 19 / Vite / TypeScript.
> La **voie 2 (UI complète)** est désormais implémentée : compagnon `companion/`, carte Paramètres
> `src/components/TunnelCard.tsx`, relais `/companion` dans `vite.config.ts`.

---

## 1. Ce qu'est Wireproxy (et ce qu'il n'est pas)

Wireproxy est un **client WireGuard en espace utilisateur** (Go, `wireguard-go` + `netstack`, sans interface réseau `wg0` et sans droits root). Il ouvre sur la machine locale un ou plusieurs points d'accès qui routent le trafic TCP à travers le tunnel WireGuard :

| Section du fichier `.conf` | Rôle | Utilité pour Yazzy TV |
| --- | --- | --- |
| `[Socks5]` | Proxy SOCKS5 local (`BindAddress`, `Username`/`Password`, `TunnelDomains`, `LogDomains`) | Configuration navigateur / extension de conteneurs |
| `[http]` | Proxy HTTP local (CONNECT + GET uniquement, Basic auth, TLS optionnel `CertFile`/`KeyFile`) | Proxy système ou navigateur (le plus simple) |
| `[SNI]` | Proxy TLS transparent basé sur le SNI | Cas avancé / serveur local |
| `[TCPClientTunnel]` / `[TCPServerTunnel]` / `[STDIOTunnel]` / `[UDPProxyTunnel]` | Tunnels statiques vers une cible | Accès à un service interne précis |
| `[Resolve]` | `ResolveStrategy = auto|ipv4|ipv6` | Préférence IPv4/IPv6 du DNS du tunnel |

**Points structurants pour notre architecture :**
- C'est un **binaire autonome** (`cmd/wireproxy`), **pas une bibliothèque JS/TS** et **pas un paquet npm**. Il n'expose **aucune API de contrôle** (démarrage/arrêt/config) : le seul serveur HTTP intégré est celui de santé (`-i`, `/metrics` et `/readyz`).
- Il **faut fournir sa propre configuration WireGuard** (`[Interface]` + `[Peer]`, ou `WGConfig = chemin`) : serveur WireGuard personnel ou fournisseur VPN (le README `UseWithVPN.md` cite ProtonVPN). Wireproxy ne fournit ni contenu ni contournement de géoblocage par lui-même.
- Le navigateur **ne peut pas piloter ni utiliser directement un proxy SOCKS5 depuis le code de la page** : `fetch()`, `hls.js` et `<video>` utilisent la pile réseau du navigateur, qui ignore tout paramètre de proxy JavaScript. L'intégration passe donc nécessairement par le **navigateur/système** ou par un **service compagnon local**.

---

## 2. Procédure d'installation de Wireproxy

### 2.1 Obtenir le binaire

```bash
# Via Go (README : @v1.1.2 ou @latest)
go install github.com/windtf/wireproxy/cmd/wireproxy@v1.1.3

# Ou binaire précompilé (releases v1.1.3) :
# https://github.com/windtf/wireproxy/releases/tag/v1.1.3
# wireproxy_linux_amd64.tar.gz / wireproxy_darwin_arm64.tar.gz / wireproxy_windows_amd64.tar.gz ...
# Vérifier avec checksums.txt

# Ou compilation depuis les sources
git clone https://github.com/windtf/wireproxy.git && cd wireproxy && make
```

Options CLI (`./wireproxy -h`) :

| Option | Effet |
| --- | --- |
| `-c <chemin>` | Fichier de config ; défaut `/etc/wireproxy/wireproxy.conf` puis `$HOME/.config/wireproxy.conf` |
| `-n` / `--configtest` | Valide la config et s'arrête (`Config OK`) — à utiliser avant chaque démarrage |
| `-i <addr:port>` | Expose l'endpoint de santé HTTP (`/metrics`, `/readyz`) |
| `-d` / `--daemon` | Lance en arrière-plan |
| `-s` / `--silent` | Coupe les logs verbeux de WireGuard |

### 2.2 Fichier de configuration type pour Yazzy TV

Objectif : exposer un proxy local **uniquement pour les domaines de nos sources** (split-routing), en gardant le reste du trafic en direct.

`~/.config/yazzy-wireproxy.conf` (mode `0600`) :

```ini
# Option A : importer un fichier WireGuard existant (wg-quick)
# Chemin relatif résolu par rapport au répertoire de ce fichier.
WGConfig = protonvpn.conf

# Option B (alternative à WGConfig) : déclarer directement
# [Interface]
# Address = 10.2.0.2/32
# PrivateKey = $YAZZY_WG_PRIVATE_KEY   # variable d'environnement ($$ pour un '$' littéral)
# DNS = 10.2.0.1
# CheckAlive = 1.1.1.1                 # optionnel, pour /readyz
# CheckAliveInterval = 5
#
# [Peer]
# PublicKey = ...
# Endpoint = ...:51820
# AllowedIPs = 0.0.0.0/0
# PersistentKeepalive = 25

[http]
BindAddress = 127.0.0.1:25345
# Username = yazzy
# Password = <mot de passe sans espaces>

# Uniquement les domaines de fournisseurs à tunneliser (RE2, une ligne par motif,
# insensible à la casse ; tout le reste sort en direct).
# Sans TunnelDomains, 100 % du trafic passe par WireGuard.
TunnelDomains = ^(.*\.)?mon-fournisseur-iptv\.example$
TunnelDomains = ^(.*\.)?mon-domaine-xtream\.example$
# LogDomains = true   # diagnostic : TUNNEL / DIRECT par domaine

[Socks5]
BindAddress = 127.0.0.1:25344
# Username = yazzy
# Password = <mot de passe sans espaces>
# TunnelDomains = ...
```

Règles de configuration vérifiées dans `config.go` :
- `Address` doit être `/32` (IPv4) ou `/128` (IPv6) ; `PrivateKey`, `PublicKey`, `PreSharedKey` sont en base64 (32 octets) ; **au moins un `[Peer]`** est obligatoire.
- `TunnelDomains` : **une expression régulière Go RE2 complète par ligne**, répétable, **jamais séparée par des virgules** ; une regex invalide fait échouer `-n`.
- `Username` + `Password` activent l'authentification (Basic pour `[http]`, user/pass pour `[Socks5]`). Pas d'espaces dans le mot de passe.
- `[http]` ne gère que `CONNECT` (HTTPS) et `GET` (HTTP) ; toute autre méthode renvoie `405`.
- Après le démarrage, le processus verrouille l'accès fichiers via **Landlock** (Linux) / `pledge` (OpenBSD) : le fichier de config n'est plus relu, il peut être supprimé une fois le tunnel actif.

### 2.3 Validation et lancement

```bash
chmod 600 ~/.config/yazzy-wireproxy.conf
wireproxy -n -c ~/.config/yazzy-wireproxy.conf     # doit afficher "Config OK"

# Test manuel du proxy HTTP (doit sortir via le tunnel) :
wireproxy -c ~/.config/yazzy-wireproxy.conf -i 127.0.0.1:9080 -s
curl -x http://127.0.0.1:25345 https://ipinfo.io/json
curl -x socks5://127.0.0.1:25344 https://ipinfo.io/json

# Supervision :
curl http://127.0.0.1:9080/readyz    # 200 si CheckAlive répond, 503 sinon ; {} si non configuré
curl http://127.0.0.1:9080/metrics   # équivalent à "wg show" (clés masquées)
```

Pour un déploiement permanent : le dépôt fournit `systemd/wireproxy.service` (avec `LoadCredential`, `ExecStartPre=... -n -c`, `DynamicUser=yes`, sandbox) et `rc.d/wireproxy`, ainsi qu'un `Dockerfile` (`ENTRYPOINT ["/usr/bin/wireproxy"]`, `VOLUME ["/etc/wireproxy"]`).

---

## 3. Procédure d'intégration dans Yazzy TV

Trois voies possibles, de la plus simple à la plus complète.

### Voie 1 — Recommandée pour démarrer : proxy au niveau du navigateur (0 ligne de code)

Le README `UseWithVPN.md` décrit exactement ce motif :

1. Lancer `wireproxy -c ~/.config/yazzy-wireproxy.conf` avec un port dédié à Yazzy TV (`25344` SOCKS5 ou `25345` HTTP) et une authentification proxy.
2. Configurer le navigateur pour utiliser ce proxy :
   - **Firefox** : extension *Multi-Account Containers* + *Container Proxy* (ou *Sideberry*) associées au conteneur Yazzy TV ; `UseWithVPN.md` recommande un port unique par configuration VPN.
   - **Chrome / Edge / système** : paramètres réseau → proxy HTTP `127.0.0.1:25345` (ou lancement dédié `chromium --proxy-server=http://127.0.0.1:25345 --user-data-dir=...`), ou extension de gestion de proxy.
3. Ouvrir Yazzy TV : `fetch()` (Xtream `player_api.php`, M3U), `hls.js`, `<video>` et les iframes passent automatiquement par le tunnel, **sans aucune modification de `src/`**.

**Avantage** : couvre aussi les iframes Fluxora et tous les sous-domaines HLS, que le code JS ne peut pas rediriger. **Inconvénient** : l'utilisateur configure son navigateur manuellement ; la clé WireGuard reste côté système.

### Voie 2 — Intégration UI complète dans Paramètres (IMPLÉMENTÉE)

C'est la voie retenue : l'application pointe **nativement** ses flux vers les États-Unis dès que
le tunnel est actif, l'utilisateur ne quittant jamais l'écran Paramètres.

```
Yazzy TV (React)                                     Compagnon (Node ≥ 20, sans dépendance)
  Paramètres → carte « Tunnel États-Unis »   ──►   POST /companion/config   → wg.conf + wireproxy.conf (0600) + `wireproxy -n`
  fetchM3U / XtreamClient / loader hls.js    ──►   POST /companion/start    → `wireproxy -c <conf> -i 127.0.0.1:9080 -s`
  <video src> pour les MP4 progressifs       ──►   GET  /companion/proxy?url=… → relais SOCKS5 (Range, redirections)
  badge « Tunnel US » dans le lecteur        ◄──   GET  /companion/exit     → { ip, country, us }
                                                   GET  /companion/health   → /readyz + résumé /metrics
```

**Fichiers livrés**

| Fichier | Rôle |
| --- | --- |
| `companion/server.mjs` | service HTTP : `/status`, `/profiles`, `/profiles/activate`, `/config`, `/start`, `/stop`, `/health`, `/exit`, `/proxy`, `/ping` |
| `companion/lib/profiles.mjs` | profils WireGuard multi-pays (fichiers `0600` + `profiles.json`), bascule US ↔ UK, migration de l'ancien `wg.conf` |
| `companion/Dockerfile` | image de déploiement : compile Wireproxy `v1.1.3` puis exécute le compagnon (Render, Fly.io, Docker) |
| `scripts/install-wireproxy.sh` | `go install …@v1.1.3` (ou archive de release) **puis** `npm run companion` |
| `render.yaml` | blueprint Render : compagnon Docker + site statique, jeton partagé, disque persistant |
| `docker-compose.yml`, `Dockerfile`, `nginx.conf` | pile locale en une commande : application + compagnon, relais `/companion` par nginx |
| `companion/tests/hls-relay.mjs` | « est-ce que ça joue ? » : manifeste → variante → segments → `Range`, parseur hls.js réel, sans Internet |
| `companion/tests/streams-probe.mjs` | auto-test du sondage de flux (verdicts direct / CORS / tunnel) |
| `scripts/check-streams.mjs` | sondage des chaînes réelles : disponibilité, HLS, CORS, via tunnel ou en direct |
| `src/pages/Tunnel.tsx` | page « État du tunnel » : sortie, `/readyz`, handshake, trafic, bascule de profil |
| `src/components/Layout.tsx` | pastille permanente dans la barre de navigation (🇺🇸 / 🇬🇧 / Direct) vers cette page |
| `companion/lib/config.mjs` | validation du `wg-quick`, génération INI (WGConfig, ports, auth, `TunnelDomains`), masquage des secrets |
| `companion/lib/proxy.mjs` | client SOCKS5 (RFC 1928/1929) + agent `http`/`https`, relais avec `Range` et redirections |
| `companion/lib/process.mjs` | détection `wireproxy -v`, validation `-n`, spawn/supervision, attente des ports, `SIGTERM` |
| `companion/bin/wireproxy-demo.mjs` | faux Wireproxy pour tester l'interface sans tunnel réel (proxies directs) |
| `companion/tests/smoke.mjs` | 13 vérifications de bout en bout (config, 0600, démarrage, relais, Range, redirections, sortie US, arrêt) |
| `src/lib/tunnel.ts` | client du compagnon : statut, config, start/stop, `tunnelFetch`, `tunnelUrl`, préférences sans secret |
| `src/lib/tunnelLoader.ts` | `loader` hls.js qui fait passer manifestes/clés/segments par le relais |
| `src/components/TunnelCard.tsx` | carte Paramètres : import `.conf`, ports, auth proxy, mode complet/sélectif, démarrage, vérification US, journal |
| `src/lib/store.tsx` | état du tunnel, activation automatique au démarrage, avertissement si sortie non américaine |
| `src/lib/m3u.ts`, `src/lib/xtream.ts` | appels réseau via `tunnelFetch` (donc par le tunnel quand il est actif) |
| `src/components/PlayerDialog.tsx` | `hlsOptions()` + `tunnelUrl()` pour les MP4 progressifs + badge « Tunnel US » |
| `vite.config.ts` | relais `/companion` → `http://127.0.0.1:8787` (dev et preview) pour éviter tout appel `127.0.0.1` depuis le navigateur |

**Comportement par défaut (sortie américaine)**

1. `fullTunnel = true` → `wireproxy.conf` ne contient **aucun** `TunnelDomains` : tout le trafic relayé
   sort par le pair WireGuard (donc par l'IP américaine du `.conf`).
2. Au démarrage, le compagnon interroge `/readyz`, puis `https://ipinfo.io/json` **à travers le tunnel**.
   `GET /companion/exit` renvoie `country` ; l'application affiche « sortie États-Unis » ou un
   avertissement explicite si le pays n'est pas `US`.
3. L'application active automatiquement le routage quand le compagnon répond et que `wireproxy`
   tourne ; sinon elle reste en direct (aucune régression si le compagnon n'est pas installé).
4. Si le tunnel tombe pendant une requête, `tunnelFetch` repasse en direct et prévient l'utilisateur.

**Sélection du pays (US / UK)** — deux boutons de bascule dans la carte Paramètres :
`POST /companion/profiles/activate` change le `WGConfig` du profil actif, régénère
`wireproxy.conf`, relance `wireproxy` s'il tournait, puis `GET /companion/exit` confirme le pays.
Chaque profil est un `.conf` distinct stocké côté compagnon ; la clé privée ne transite jamais
par le navigateur.

**Auto-démarrage** — deux niveaux complémentaires :
1. côté application (`autoStart` dans les préférences) : au lancement, elle interroge le compagnon
   et appelle `POST /companion/start` si un profil existe et que le tunnel est arrêté ;
2. côté compagnon (`YAZZY_AUTOSTART`, actif par défaut) : le tunnel est établi dès le démarrage du service (trois tentatives), ce qui
   est indispensable sur un hébergeur où personne ne peut cliquer (Render).

**Déploiement Render** (`render.yaml`) — l'application est un site statique, le compagnon un
service Docker qui compile Wireproxy. L'application appelle
`https://<compagnon>.onrender.com/companion` (`VITE_COMPANION_URL`) avec le jeton
`VITE_COMPANION_TOKEN` = `YAZZY_COMPANION_TOKEN`. Le disque `/data` conserve les profils, sinon
`YAZZY_PROFILE_US_B64` / `YAZZY_PROFILE_GB_B64` les amorcent au boot.

**Ce qui reste hors du tunnel** : les iframes (Fluxora) et les images, car un navigateur n'applique
pas de proxy en JavaScript. Pour les tunneliser, configurer le navigateur sur le proxy HTTP
`127.0.0.1:25345` (voie 1) — le compagnon publie ce port précisément pour cela.

### Voie 3 — Routage sélectif (optimisation)

Avec `TunnelDomains` (`config.go`, `router.go`), on tunnelise uniquement les domaines des flux géobloqués ou du compte Xtream, et les autres requêtes (TMDB, posters, `fluxora.sbs`, Internet Archive) partent en direct : moins de bande passante sur le VPN, moins de latence. `LogDomains = true` permet de découvrir les domaines réellement contactés avant d'écrire la liste (logs `TUNNEL` / `DIRECT`).

---

## 4. Points de vigilance spécifiques à notre application

- **CORS** : Wireproxy ne renvoie pas d'en-têtes `Access-Control-Allow-Origin`. Le proxy agit au niveau réseau : les règles CORS du serveur distant s'appliquent toujours (cf. contraintes déjà documentées dans `README.md` pour Xtream et M3U). Le proxy ne « répare » pas un serveur qui refuse CORS ; il change uniquement l'IP de sortie.
- **HTTPS / contenu mixte** : Yazzy TV en HTTPS ne doit pas appeler un endpoint de contrôle en HTTP clair hors `127.0.0.1` ; le compagnon et le proxy doivent rester liés à `127.0.0.1` (contexte sûr). Pour `[http]` avec TLS, fournir `CertFile`/`KeyFile`.
- **Méthodes HTTP** : le proxy `[http]` de Wireproxy ne supporte que `GET` et `CONNECT` (`http.go`) ; pas de `POST`/`PUT` à travers lui. `CONNECT` suffit pour l'HTTPS (HLS sur CDN, API Xtream en HTTPS).
- **UDP / QUIC** : le README liste encore « UDP Support in SOCKS5 » dans les TODO (un commit récent `a4c5269` a corrigé le binding `UDP ASSOCIATE` de `go-socks5` v0.1.3). Ne pas compter sur QUIC/HTTP3 ou le DNS UDP via le tunnel ; privilégier HLS sur TCP.
- **DNS** : le `DNS` de `[Interface]` est utilisé par le netstack du tunnel ; l'`Endpoint` du `[Peer]` est résolu au démarrage par le résolveur système (`resolveIPPAndPort`). `ResolveStrategy` (`[Resolve]`) règle la priorité A/AAAA.
- **Sécurité** : config en `0600`, `CheckAlive` + `-i 127.0.0.1:9080` pour la supervision (ne pas exposer `/metrics` sur `0.0.0.0`), mot de passe proxy sans espaces, pas de clé WireGuard dans `localStorage` ni dans `.env`/Git, utiliser exclusivement un serveur WireGuard autorisé.
- **Cadre légal** : comme pour le reste du projet, n'utiliser ce tunnel que pour des sources et des contenus pour lesquels on dispose des droits ; Wireproxy ne contourne pas les conditions d'abonnement d'un fournisseur.

---

## 5. Checklist d'acceptation

1. `wireproxy -n -c <conf>` → `Config OK`.
2. `curl -x http://127.0.0.1:25345 https://ipinfo.io/json` → IP du peer WireGuard (et IP locale si `TunnelDomains` ne matche pas).
3. `curl http://127.0.0.1:9080/readyz` → `200` (avec `CheckAlive`) ; `/metrics` → état du peer.
4. Dans le navigateur configuré sur le proxy : Xtream `player_api.php` répond, une chaîne HLS de `src/data/tv.json` démarre dans `PlayerDialog`, un poster TMDB se charge en direct si `TunnelDomains` est activé.
5. Arrêt propre du processus (`SIGINT`) et vérification qu'aucun secret n'est présent dans `localStorage`, `.env` ou `git status`.
6. `GET /companion/exit` renvoie `country: "US"` et l'interface affiche « sortie États-Unis » ; sinon un avertissement nomme le pays détecté.
7. `npm run companion:test` : 16/16 vérifications (jeton, profils US/UK, permissions `0600`, bascule de profil, démarrage, relais `Range`, redirections, sortie US simulée, arrêt).
8. Bascule US → UK : `POST /companion/profiles/activate`, `wireproxy.conf` référence le nouveau profil, `/status` renvoie `activeProfile.country = "GB"`.
9. Sur Render : `/companion/ping` répond `200` (health check), le site reçoit `VITE_COMPANION_URL` + `VITE_COMPANION_TOKEN`, et le tunnel démarre seul (`YAZZY_AUTOSTART`, actif par défaut). Le build Render exécute `npm run verify:deploy` (typecheck + trois suites) et l'image du compagnon ses tests ; `npm run verify:render` contrôle ensuite le déploiement publié.

---

## 6. Pile Docker locale (une commande)

```bash
cp .env.docker.example .env   # COMPANION_TOKEN obligatoire
docker compose up --build     # app sur http://localhost:8080, compagnon sur companion:8787
```

- `Dockerfile` construit le SPA (`npm ci && npm run build`) puis sert `dist` avec nginx ;
- `nginx.conf` relaie `/companion/*` vers `http://companion:8787` : pas d'appel `127.0.0.1` depuis
  le navigateur, pas de CORS, et les gros segments HLS ne sont pas mis en tampon ;
- `companion/Dockerfile` compile Wireproxy `v1.1.3` et lance `node companion/server.mjs` ;
- le volume `companion-data` conserve `profiles/*.conf`, `wireproxy.conf` et `settings.json` ;
- `depends_on: condition: service_healthy` attend `/companion/ping` avant de démarrer le site.

## 7. Déploiement Render (résumé)

```bash
# build local de l'image utilisée par Render
docker build -f companion/Dockerfile -t yazzy-companion .

# ou sur une machine avec Go : installation + lancement du compagnon
./scripts/install-wireproxy.sh
```

| Service Render | Runtime | Commande | Variables clés |
| --- | --- | --- | --- |
| `yazzy-tv` | static | `npm ci && npm run build` | `VITE_COMPANION_URL`, `VITE_COMPANION_TOKEN`, `VITE_TMDB_TOKEN` |
| `yazzy-tv-companion` | docker (`companion/Dockerfile`) | `node companion/server.mjs` | `YAZZY_COMPANION_TOKEN`, `YAZZY_COMPANION_ALLOWED_ORIGINS`, `YAZZY_AUTOSTART` (défaut `1`), `YAZZY_PROFILE_*_B64` |

> ⚠️ Un compagnon exposé publiquement est un relais sortant : protège-le par le jeton, et pour un
> usage large place une authentification devant le service (Private Service, Cloudflare Access).

## 8. Sources (dépôt `windtf/wireproxy`)

- [README.md](https://github.com/windtf/wireproxy/blob/master/README.md) — usage, options CLI, config complète, health endpoint
- [UseWithVPN.md](https://github.com/windtf/wireproxy/blob/master/UseWithVPN.md) — intégration navigateur Firefox par conteneurs + proxy
- [config.go](https://github.com/windtf/wireproxy/blob/master/config.go) — parsing INI, `$ENV`, `WGConfig`, `TunnelDomains`, `CheckAlive`
- [routine.go](https://github.com/windtf/wireproxy/blob/master/routine.go) — `[Socks5]`, `[http]`, `[SNI]`, routage par domaine, `/readyz`, `/metrics`
- [http.go](https://github.com/windtf/wireproxy/blob/master/http.go) — méthodes `CONNECT`/`GET`, auth Basic
- [cmd/wireproxy/main.go](https://github.com/windtf/wireproxy/blob/master/cmd/wireproxy/main.go) — chemins par défaut, Landlock, daemon, signaux
- [systemd/README.md](https://github.com/windtf/wireproxy/blob/master/systemd/README.md) et [systemd/wireproxy.service](https://github.com/windtf/wireproxy/blob/master/systemd/wireproxy.service) — service durci
- [Releases v1.1.3](https://github.com/windtf/wireproxy/releases/tag/v1.1.3) — binaires et `checksums.txt`
