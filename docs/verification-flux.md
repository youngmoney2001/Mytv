# Vérifier que les chaînes jouent — ce qui est testable, et où

Ce document répond à une question simple : **les flux du catalogue sont-ils lisibles ?**
Il sépare ce qui peut être vérifié sans navigateur (le chemin technique complet) de ce qui
dépend du réseau et du fournisseur de chaque chaîne.

---

## 1. Pourquoi le bac à sable ne peut pas tester les vraies chaînes

L'environnement de développement de cette session n'a accès qu'à `github.com`,
`api.github.com`, `registry.npmjs.org` et `pypi.org`. Tous les autres hôtes sont coupés au
niveau TCP/TLS. Preuve mesurée sur un échantillon du catalogue (`src/data/tv.json`, 2 112 chaînes,
997 hôtes distincts) :

```
$ node scripts/check-streams.mjs --limit 12 --timeout 5000
✗ CineStar Action Bulgaria   bg  —  —  0 ms  échec  ECONNRESET
✗ Action Hollywood Movies    au  —  —  0 ms  échec  ECONNRESET
✗ MyTime Movie Network       au  —  —  0 ms  échec  ECONNRESET
…
Lisibles en direct (CORS OK) : 0/12
Échecs                       : 12/12
Causes principales : 9 × ECONNRESET, 3 × UND_ERR_SOCKET
```

Même constat avec `curl` sur les URL hébergées sur GitHub (`github.com/…/raw/…`) :
`TLS/SSL connection has been closed (EOF)` en ~0,2 s. Le blocage est donc **réseau**, pas un
défaut du catalogue ni du lecteur.

Deux conséquences :

1. Un « 0 flux lisible » obtenu ici ne dit rien de la qualité du catalogue ;
2. la lecture réelle a lieu **dans ton navigateur**, sur ta connexion — c'est là qu'il faut sonder.

---

## 2. Ce qui est réellement testé ici (et passe)

Le chemin de lecture complet est vérifié sans navigateur et sans Internet, avec une origine HLS
locale qui **n'envoie aucun en-tête CORS** (cas typique d'un serveur IPTV public) :

```
$ npm run test:hls
✓ tunnel démarré — SOCKS5 127.0.0.1:38885 · HTTP 127.0.0.1:36793
✓ origine HLS sans en-tête CORS — lecture directe bloquée par le navigateur, relais nécessaire
✓ manifeste maître relayé — 5 lignes en 7 ms
✓ hls.js parse la playlist relayée — 2 fragments · 8 s · seg0.ts
✓ segment MPEG-TS téléchargé via le tunnel — 9400 octets, synchronisation TS valide
✓ requête Range honorée — 206 · bytes 0-375/9400
✓ playlist relue deux fois — compatible avec le rafraîchissement live de hls.js
✓ API Xtream relayée — auth=1 · utilisateur demo
✓ vérification de sortie — US · 203.0.113.7
```

Ce que cela prouve concrètement :

| Étape | Vérifié |
| --- | --- |
| Manifeste maître | relu intact à travers le relais (type `application/vnd.apple.mpegurl`) |
| Parseur | `M3U8Parser` de **hls.js** accepte la playlist, résout la variante et les URI relatives |
| Segments | chaque `.ts` arrive complet, en-tête de synchronisation MPEG-TS `0x47` valide |
| Reprise/seek | `Range: bytes=0-375` → `206` avec `Content-Range` correct |
| Direct | deux lectures successives (rafraîchissement live de hls.js) |
| Xtream | `player_api.php` répond `auth:1` par le même tunnel |
| Sortie | le pays de sortie est bien celui du profil actif (`US`) |

Et l'auto-test du sondage lui-même :

```
$ npm run test:streams
✓ verdicts directs : 1 lisible (CORS), 1 CORS absent, 1 échec
✓ manifeste et segment analysés : 3760 octets depuis seg0.ts
✓ même flux sans CORS lisible via le relais du compagnon
```

> Le rendu vidéo (décodage, `<video>`) n'est pas testable sans navigateur : il est couvert par
> `tsc` + `vite build` côté code, et par l'ouverture réelle de l'application côté humain.

---

## 3. Sonder les vraies chaînes (sur ta machine)

```bash
npm install
npm run streams:check                       # 25 flux TV + sport
npm run streams:check -- --limit 100 --concurrency 16
npm run streams:check -- --country FR --limit 40
npm run streams:check -- --file ma-playlist.m3u     # playlist M3U/M3U8 du fournisseur
npm run streams:check -- --json > rapport.json      # pour analyse
```

Trois verdicts possibles par chaîne :

| Verdict | Signification |
| --- | --- |
| `lisible en direct` | 2xx + manifeste + segment, et **en-tête CORS présent** → lecture directe dans Yazzy TV |
| `CORS absent · tunnel requis` | le flux existe, mais le navigateur le bloquera sans le relais : démarre le tunnel |
| `échec` | `HTTP 4xx/5xx`, `ECONNRESET`, `délai dépassé`, manifeste ou segment vide → chaîne HS ou géobloquée |

### Tester le chemin « tunnel » exactement comme l'application

```bash
npm run companion                       # ou ./scripts/install-wireproxy.sh
# puis, dans Paramètres, ajouter un profil US et démarrer le tunnel
npm run streams:check -- --limit 40 --via http://127.0.0.1:8787 --token "$YAZZY_COMPANION_TOKEN"
```

Les verdicts passent alors à `lisible via le tunnel` : c'est la preuve que la sortie américaine
débloque des flux que le navigateur ne pouvait pas lire directement (CORS ou géoblocage).

### Dans l'application

1. `npm run dev` → ouvrir http://localhost:5173
2. Onglet **TV** → cliquer une chaîne. Le lecteur HLS affiche :
   - « Lecture en cours » → ça joue ;
   - « Flux introuvable ou expiré (erreur réseau). » → chaîne HS, bloqueur de publicité ou CORS ;
   - « Le serveur a refusé la lecture. » → géoblocage : active le tunnel (**Tunnel → Démarrer**),
     la pastille de la barre de navigation doit passer à `🇺🇸 US`.
3. Page **Tunnel** : `IP de sortie`, `/readyz` et `Dernier handshake` confirment que la sortie
   est bien américaine pendant la lecture.

---

## 4. Limites structurelles à garder en tête

- Les chaînes du catalogue `iptv-org` sont des flux **publics, gratuits et instables** : une chaîne
  peut très bien jouer aujourd'hui et mourir demain. Le sondage donne une photo à l'instant *t*.
- Sans tunnel, la lecture dépend des **CORS** du serveur : beaucoup d'IPTV publics n'en envoient
  pas, d'où l'intérêt du relais du compagnon qui, lui, ajoute les en-têtes nécessaires.
- Le tunnel ne contourne pas une restriction d'abonnement : il ne fait que changer l'IP de sortie
  d'un serveur WireGuard que tu contrôles.
- Un flux qui répond ici peut être géobloqué ailleurs (et inversement) : c'est pour cela que la
  vérification se fait chez toi, avec ton profil.

---

## 5. Récapitulatif des commandes

| Commande | Ce qu'elle vérifie |
| --- | --- |
| `npm run typecheck` | cohérence TypeScript de l'application |
| `npm run build` | build Vite complet |
| `npm run companion:test` | 16 vérifications du compagnon (jetons, profils US/UK, bascule, relais, sortie, arrêt) |
| `npm run test:hls` | 9 vérifications du chemin HLS de bout en bout via le tunnel |
| `npm run test:streams` | auto-test du sondage de flux (verdicts direct / CORS / tunnel) |
| `npm run test:tunnel` | les trois suites ci-dessus d'affilée |
| `npm run streams:check` | disponibilité réelle des chaînes, depuis ta connexion |
| `npm run verify:deploy` | typecheck + les trois suites (exécuté par le build Render, bloquant) |
| `npm run deploy:check` | préflight complet : Node ≥ 20, typecheck, tests, build, jeton, `docker-compose.yml` |
| `npm run verify:render` | après publication : site, jeton, Wireproxy, profil, tunnel actif, sortie US, relais |

---

## 6. Vérifier un déploiement Render

Deux barrières, puis une preuve.

**Pendant le build** (aucune intervention) :

1. service statique — `npm ci && npm run verify:deploy && npm run build` : si le typecheck, une suite
   du compagnon, le HLS ou le sondage échoue, Render annule le déploiement ;
2. service compagnon — l'image exécute `companion/tests/smoke.mjs` et `streams-probe.mjs` pendant sa
   construction (faux Wireproxy de `companion/bin`, ports éphémères, pas de réseau externe).

**Au démarrage** : le compagnon lance Wireproxy immédiatement (`YAZZY_AUTOSTART` actif par défaut,
trois tentatives espacées de 5 s), et `/companion/ping` sert de health check Render. Si le tunnel ne
démarre pas, le service reste « unhealthy » au lieu de servir un relais mort.

**Après publication** :

```bash
npm run verify:render -- \
  --site https://<site>.onrender.com \
  --companion https://<compagnon>.onrender.com \
  --token "$COMPANION_TOKEN" \
  --expect-country US
```

Le script enchaîne dix contrôles et sort en code 1 au premier échec :

| Contrôle | Attendu |
| --- | --- |
| site accessible | HTTP 200, HTML contenant « Yazzy » |
| `/companion/ping` | 200, Wireproxy présent |
| statut du compagnon | jeton accepté (401 sinon), version, répertoire |
| Wireproxy installé | `installed: true` et version `v1.1.3` |
| profil WireGuard | au moins un profil, actif `US` |
| auto-démarrage | `YAZZY_AUTOSTART` actif |
| tunnel actif | `running: true` (le script lance `POST /start` si besoin) |
| pays de sortie | `US` (ou le pays de `--expect-country`) |
| relais de flux | `GET /companion/proxy?url=…` renvoie du contenu via `socks5` |

Exemple exécuté ici, contre un compagnon local (faux Wireproxy + point de sortie simulé en US) :

```text
✓ site accessible — HTTP 200 · 904 octets
✓ /companion/ping — wireproxy présent · tunnel arrêté
✓ statut du compagnon — v0.2.0 · /tmp/rv-home
✓ Wireproxy installé — wireproxy-demo 0.1.0
✓ profil WireGuard — 1 profil(s) · actif US
✓ auto-démarrage activé — YAZZY_AUTOSTART
✓ tunnel démarré par la vérification — Tunnel actif : la sortie est bien aux États-Unis.
✓ tunnel actif — profil US Render
✓ pays de sortie — US · 198.51.100.23 · Ashburn
✓ relais de flux — http://127.0.0.1:9133/hello → 8 octets via socks5:25386

Déploiement vérifié : 10 contrôles réussis.
```

Ce qui reste impossible à certifier depuis un environnement sans compte Render : l'IP réelle du
serveur WireGuard et la lecture d'un flux IPTV public (egress filtré). Ces deux points se valident
avec `npm run verify:render` et `npm run streams:check` lancés depuis une machine qui a le réseau.
