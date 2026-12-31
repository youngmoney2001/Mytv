# Yazzy TV

Application web de streaming et de TV construite avec React 19, Vite et TypeScript.

## Fonctionnalités

- **TV en direct gratuite** : 2 112 chaînes générées depuis `iptv-org/iptv`, classées par actualités, cinéma, divertissement, documentaires, musique et jeunesse.
- **Fluxora Zenix gratuit** : catalogue TV public, films, séries et animés, lecture par iframe sans compte ni clé.
- **Sport en direct** : 440 chaînes publiques issues d’iptv-org, avec filtres par discipline et par pays, logos et carrousel « À la une » pour les grands rendez-vous.
- Les logos des catalogues sont enrichis depuis la base publique `iptv-org/database`. Si un logo est absent ou inaccessible, une fallback avec les initiales de la chaîne s’affiche.
- Le carrousel sportif shadcn/ui Embla présente quatre programmes réels dont le début UTC appartient au 30 décembre 2026, avec photos ESPN, horaires UTC et heures locales ET, lieux et diffuseurs sources. Les pastilles animées remplacent les flèches et le défilement automatique se met en pause au survol ou au focus. Les chaînes sont associées uniquement aux noms exacts des diffuseurs et au pays, sans correspondance approximative.
- La programmation sportive est un instantané sourcé, pas un calendrier temps réel. La présence d’une chaîne dans le catalogue ne garantit pas la diffusion du match ni son accès depuis votre pays ; le dialogue propose le lien de la source ESPN.
- **Films, séries et animés** : métadonnées TMDB facultatives (affiches, synopsis, distribution et bandes-annonces).
- **Vidéos libres** : recherche et catalogue Internet Archive pour trouver de vrais fichiers MP4/WebM sous licence libre ou domaine public.
- **Sources optionnelles** : compte Xtream Codes générique (`player_api.php`) ou playlists M3U/M3U8 pour les fournisseurs qui en fournissent.
- Lecteur HLS avec hls.js et lecture native lorsque le navigateur la prend en charge.
- Saisons et épisodes pour les séries Xtream, radios musicales, favoris, recherche et historique des téléchargements.
- Téléchargement des fichiers directs MP4/MP3 lorsque le serveur autorise l’accès depuis le navigateur.
- **Page « État du tunnel »** : pastille permanente dans la barre de navigation (🇺🇸/🇬🇧 ou « Direct ») et page dédiée avec IP de sortie, `/readyz`, dernier handshake, trafic échangé, bascule de profil et rappel de ce qui passe — ou non — par le tunnel.
- **Tunnel multi-serveurs natif (Wireproxy)** : un compagnon piloté depuis Paramètres démarre [Wireproxy](https://github.com/windtf/wireproxy) (client WireGuard en espace utilisateur), gère plusieurs profils WireGuard et bascule 🇺🇸 États-Unis ↔ 🇬🇧 Royaume-Uni en un clic. Playlists, API Xtream et segments HLS sortent par le serveur actif, avec vérification du pays de sortie et auto-démarrage au lancement de l’application.

## Interface

- Navigation horizontale type service TV, avec navigation mobile dédiée.
- Identité bleu marine, typographie Inter auto-hébergée et icônes `react-icons` / Lucide.
- Guide TV avec catégories latérales, recherche, catalogue Fluxora paginé et lignes de chaînes.
- Hero **À la une** en carousel horizontal automatique : tous les films trending défilent toutes les 5 secondes, avec navigation manuelle et pause au survol ou au focus.
- Pages chargées paresseusement pour limiter le poids initial.

### Composants shadcn/ui

- La configuration est centralisée dans `components.json`, `tailwind.config.js` et l’alias `@/`.
- Seules les primitives utiles au produit sont dans `src/components/ui/` : `Button`, `Input`, `Dialog`, `Tabs`, `Card`, `Badge`, `Select`, `Label`, `Slider` et `Carousel`.
- `DetailDialog` et `PlayerDialog` sont les conteneurs métier ; ils utilisent le `Dialog` shadcn/ui, sans ancienne modale maison. Le composant `Tabs` maison a été supprimé.
- Tailwind utilise les utilitaires shadcn/ui avec le preflight désactivé pour préserver la feuille CSS existante. Les nouveaux écrans doivent réutiliser ces primitives plutôt que créer des boutons, champs, onglets ou cartes parallèles.

## Configuration et lancement

**Variables d'environnement.** Les valeurs vivent dans le dépôt (privé), pour que
Render n'ait rien à configurer :

- `.env` — jeton TMDB, jeton du compagnon (déjà généré, identique dans
  `VITE_COMPANION_TOKEN` et `YAZZY_COMPANION_TOKEN`), profils WireGuard ;
- `.env.production` — `VITE_COMPANION_URL`, chargé uniquement par `vite build`.

Il ne reste que **deux valeurs à coller** depuis GitHub : `VITE_TMDB_TOKEN` et
`YAZZY_PROFILE_US_B64` (`base64 -w0 us.conf`). Le site les compile au build ; le
compagnon les lit au démarrage (`companion/lib/env.mjs`). Une variable Render non
vide reste prioritaire, donc tu peux surcharger un secret dans le tableau de bord
sans modifier le dépôt — ou tout sortir du dépôt avec `npm run env:render`
(`--apply --deploy`). `npm run verify:bundle` vérifie qu'aucun secret `YAZZY_*`
n'atterrit dans le bundle.

**Déploiement pas à pas** (écran par écran, sans terminal) :
[`docs/deploiement-pas-a-pas.md`](docs/deploiement-pas-a-pas.md).
Checklist, rotation des secrets et coûts : [`docs/production.md`](docs/production.md).

1. Installer les dépendances :

   ```bash
   npm install
   ```

2. Lancer le serveur de développement :

   ```bash
   npm run dev
   ```

3. Ouvrir l’adresse indiquée par Vite. Le serveur écoute sur `0.0.0.0:5173`.

**Tunnel multi-serveurs (facultatif mais natif).** Yazzy TV pointe ses flux vers les États-Unis ou
le Royaume-Uni via [Wireproxy](https://github.com/windtf/wireproxy) et un compagnon (Node ≥ 20, sans
dépendance). Un seul script installe Wireproxy puis lance le compagnon :

```bash
./scripts/install-wireproxy.sh          # go install …@v1.1.3 (ou archive de release) + npm run companion
./scripts/install-wireproxy.sh --install-only   # installation seule
npm run companion                       # http://127.0.0.1:8787 (si Wireproxy est déjà installé)
```

Puis, dans **Paramètres → Tunnel multi-serveurs**, ajouter un profil 🇺🇸 et un profil 🇬🇧
(fichier `.conf` `wg-quick`), puis basculer avec les boutons de pays. Le compagnon valide chaque
profil avec `wireproxy -n`, démarre le proxy HTTP `127.0.0.1:25345` et le proxy SOCKS5
`127.0.0.1:25344`, et vérifie l’IP de sortie. Détails : [`docs/wireproxy-integration.md`](docs/wireproxy-integration.md)
et [`companion/README.md`](companion/README.md).

**Les chaînes jouent-elles ?** Le catalogue `iptv-org` est public et instable : un flux peut
mourir ou être géobloqué. Un sondage mesure, depuis ta connexion, si chaque chaîne répond,
si son manifeste HLS et son premier segment arrivent, et si son CORS permet la lecture directe :

```bash
npm run streams:check                          # 25 flux
npm run streams:check -- --country FR --limit 40
npm run streams:check -- --via http://127.0.0.1:8787 --token "$YAZZY_COMPANION_TOKEN"   # via le tunnel
```

Détail des verdicts et preuves de test dans [`docs/verification-flux.md`](docs/verification-flux.md).

**Docker en une commande.** L’application et le compagnon démarrent ensemble, avec nginx qui relaie
`/companion` (aucun appel `127.0.0.1` côté navigateur) :

```bash
cp .env.docker.example .env     # renseigner COMPANION_TOKEN (openssl rand -hex 32)
docker compose up --build       # → http://localhost:8080
docker compose down             # arrêt ; « down -v » supprime aussi les profils
```

Les profils WireGuard et `wireproxy.conf` vivent dans le volume `companion-data`. L’onglet **Tunnel**
(pastille dans la barre de navigation) affiche l’état, le pays de sortie et permet la bascule US/UK.

**Le tunnel est permanent.** Il n’existe plus d’interrupteur « tunnel désactivé » : les préférences
forcent `enabled`/`autoStart`, le compagnon démarre le tunnel au boot (trois tentatives), l’application
le relance si `running` repasse à `false`, et `tunnelFetch` ne retombe **jamais** en direct (deux essais
puis une erreur explicite). Un arrêt manuel depuis l’interface suspend le redémarrage deux minutes.

**Déploiement Render.** Le fichier [`render.yaml`](render.yaml) crée deux services : l’application
statique et le compagnon en Docker (`companion/Dockerfile`, qui compile Wireproxy `v1.1.3`).
Renseigner `VITE_COMPANION_URL` (`https://<compagnon>.onrender.com/companion`),
`VITE_COMPANION_TOKEN` = `YAZZY_COMPANION_TOKEN`, `YAZZY_COMPANION_ALLOWED_ORIGINS`
et éventuellement `YAZZY_PROFILE_US_B64` / `YAZZY_PROFILE_GB_B64`.

**Le déploiement est bloqué si un test échoue.** `render.yaml` exécute
`npm ci && npm run verify:deploy && npm run build` (typecheck + compagnon + HLS + sondage) pour le
site, et l’image du compagnon lance `companion/tests/smoke.mjs` puis `streams-probe.mjs` pendant sa
construction. Le tunnel démarre ensuite tout seul (`YAZZY_AUTOSTART`, actif par défaut) et
`/companion/ping` sert de health check Render.

Après publication, une seule commande contrôle le déploiement complet (site, jeton, Wireproxy,
profil, tunnel actif, pays de sortie US, relais réel) :

```bash
npm run verify:render -- --site https://<site>.onrender.com \
  --companion https://<compagnon>.onrender.com --token "$COMPANION_TOKEN" --expect-country US
```

En local, `npm run deploy:check` rejoue exactement ce que fait Render avant de publier
(typecheck, trois suites de tests, build, présence du jeton, validité de `docker-compose.yml`).

L’application appelle ce compagnon via `/companion` (relais Vite), donc jamais `127.0.0.1` depuis
le navigateur. Le lecteur n’affiche ni l’URL du flux ni les badges « Direct » / « Tunnel US » :
seul l’état du tunnel reste visible, dans la pastille de navigation et la page **Tunnel**.

**Fluxora Zenix ne demande aucune configuration.** La documentation de `fluxora.sbs` présente le mode Standard comme gratuit (0 €) et ses endpoints publics comme utilisables sans clé. Les endpoints de `fluxora.sbs` sont utilisés directement, sans confondre ce service avec `playfluxora.com` :

- TV : `/api/tv/channels`, puis `/embed/tv/{slug}` ;
- films, séries et animés : `/api/releases`, puis `/embed/zenix` avec l’ID TMDB ;
- disponibilité : `/api/embed-player/availability`.

TMDB est facultatif pour les métadonnées. Pour l’activer, créer `.env` à partir de `.env.example` et renseigner `VITE_TMDB_TOKEN`. Ne committe jamais `.env` ni un jeton.

Dans **Paramètres**, un compte Xtream Codes peut être ajouté si ton fournisseur en fournit un (`player_api.php`), ou si tu importes une playlist M3U/M3U8. Cela concerne un compte de fournisseur, pas le lecteur gratuit Zenix. `playfluxora.com`, qui propose des abonnements IPTV distincts, n’est pas confondu avec le lecteur gratuit `fluxora.sbs`.

## Sources et limites

- `src/data/tv.json` et `src/data/sports.json` sont générés depuis `iptv-org/iptv` et embarqués pour fonctionner sans appel API iptv-org au démarrage.
- Pour régénérer les catalogues :

  ```bash
  python3 scripts/build-channels-data.py /chemin/vers/iptv/streams src/data
  ```

- **TMDB ne fournit pas les vidéos** : il fournit des métadonnées et des affiches. Une fiche TMDB ne doit donc pas être présentée comme un lien de lecture.
- La section **Vidéos libres** utilise l’API Advanced Search et les métadonnées d’Internet Archive. Elle ne retourne un élément lisible que si un fichier MP4/M4V/WebM public et une licence Creative Commons ou domaine public sont présents.
- Les titres TMDB n’ont pas nécessairement de version libre correspondante. La recherche Archive peut ne rien trouver ; ce n’est pas une erreur TMDB.
- Fluxora/Zenix fonctionne par iframe externe. Au clic sur un film, Yazzy TV ouvre directement Fluxora dans un nouvel onglet ; un lien **Onglet** reste disponible dans la fiche et le player. Internet Archive n’est affiché qu’en secours si Fluxora confirme son indisponibilité. Il ne fournit pas d’URL de téléchargement direct dans Yazzy TV ; la disponibilité et les sources peuvent changer. Une entrée de catalogue ou une annonce n’est pas une preuve de lecture. Le client réessaie une vérification après HTTP 202, sans considérer `null` comme une absence. Les publicités du service externe ne peuvent pas être bloquées de façon fiable sans risquer de bloquer la lecture.
- **Films et séries** : la fiche est complète (TMDB) et la lecture passe par le lecteur Fluxora. Une série affiche ses saisons et ses épisodes (`EpisodeBrowser`) et chaque « Lire » transmet `season`/`episode` ; la disponibilité VF/VO est vérifiée épisode par épisode, et un épisode confirmé indisponible ne peut pas être lancé. Une entrée de catalogue reste une annonce : `npm run media:check` mesure ce qui est réellement lisible depuis ta connexion.
- Les flux IPTV publics peuvent être géoblockés, interrompus ou indisponibles. Leur présence dans un catalogue ne garantit pas la lecture dans ton pays.
- Un serveur de flux, une playlist, Fluxora ou Archive doit être accessible depuis le navigateur et autoriser les requêtes nécessaires.
- Les flux HLS en direct ne sont pas enregistrés par cette interface. Les téléchargements de fichiers directs dépendent des droits et des restrictions CORS du fournisseur.
- **Le tunnel n’est pas facultatif dans l’interface** : si le compagnon est absent ou tombé, la lecture relayée échoue avec un message explicite plutôt que de basculer silencieusement en direct. C’est un choix assumé (sortie US systématique) ; il faut donc que le compagnon soit démarré.
- Le tunnel Wireproxy ne contourne aucune restriction d’un fournisseur : il ne sert qu’à faire sortir les flux par une connexion WireGuard que tu contrôles. Un compagnon hébergé publiquement est un relais sortant : protège-le par `YAZZY_COMPANION_TOKEN` et, pour un usage large, par une authentification devant le service. Le navigateur ne peut pas appliquer un proxy en JavaScript, donc les **iframes** (lecteur Fluxora) et les images ne passent pas par le tunnel ; pour les inclure, configure le navigateur sur `127.0.0.1:25345`. Les flux sont relayés en TCP (HLS/DASH), pas en UDP/QUIC.
- Utilise uniquement des sources et des contenus pour lesquels tu as les droits.

## Contrôles

```bash
npm run typecheck
npm run build
npm run companion:test   # 16 vérifications du compagnon (jeton, profils US/UK, tunnel, relais, sortie US)
npm run test:hls         # 9 vérifications HLS de bout en bout via le tunnel (hls.js réel)
npm run test:streams     # auto-test du sondage de flux
npm run test:tunnel      # les trois suites d'affilée
npm run streams:check    # disponibilité réelle des chaînes, depuis ta connexion
docker compose config   # validation de la pile Docker (application + compagnon)
```

`npm run companion:demo` démarre le compagnon avec un faux Wireproxy (`companion/bin/wireproxy-demo.mjs`)
qui relaie directement, sans tunnel : uniquement pour tester l’interface sans installer Wireproxy.
