# Déployer Yazzy TV sur Render — pas à pas

> Tout se fait **depuis un navigateur** : GitHub pour les valeurs, Render pour le
> déploiement. Aucun terminal n'est nécessaire, sauf pour encoder un profil
> WireGuard (une alternative sans terminal est proposée à l'étape 6).
>
> Durée : ~20 minutes, dont ~8 minutes de build.

---

## Vue d'ensemble

| # | Étape | Où | Durée |
| --- | --- | --- | --- |
| 1 | Récupérer le jeton TMDB | navigateur | 2 min |
| 2 | Coller le jeton dans `.env` | GitHub | 1 min |
| 3 | Créer le Blueprint | Render | 3 min |
| 4 | Laisser le premier build se terminer | Render | 6–10 min |
| 5 | Vérifier le site et le compagnon | navigateur | 3 min |
| 6 | Activer le tunnel US (profil WireGuard) | navigateur | 2 min |
| 7 | Vérifier la sortie US et le catalogue | navigateur | 3 min |
| 8 | (Facultatif) domaine personnalisé | Render | 5 min |

Les étapes 1 et 6 sont les **deux seules** choses que le dépôt ne peut pas deviner :
un jeton TMDB (privé) et un profil WireGuard (tes clés). Tout le reste est déjà
configuré dans le dépôt.

---

## Étape 1 — Récupérer le jeton TMDB

1. Se connecter sur <https://www.themoviedb.org/settings/api>.
2. Descendre jusqu'au bloc **API Read Access Token**.
3. Cliquer sur **Copy** (la valeur commence par `eyJ…`).

⚠️ Ne prends pas la « API Key (v3 auth) » (32 caractères hexadécimaux) : Yazzy TV
utilise le jeton `Bearer`, pas la clé v3.

**Résultat attendu** : un jeton d'environ 200 caractères dans le presse-papiers.

---

## Étape 2 — Coller le jeton dans `.env` sur GitHub

1. Ouvrir `https://github.com/youngmoney2001/Mytv/blob/main/.env`.
2. Cliquer sur l'icône **crayon** (Edit this file).
3. Repérer la ligne `VITE_TMDB_TOKEN=` et coller la valeur **après** le `=` :
   ```dotenv
   VITE_TMDB_TOKEN=eyJhbGciOiJIUzI1NiJ9...
   ```
4. Descendre en bas → **Commit changes** (cibler la branche `main`).

**Résultat attendu** : le fichier contient une ligne `VITE_TMDB_TOKEN=eyJ…`.
`YAZZY_PROFILE_US_B64` peut rester vide pour l'instant : on le remplit à l'étape 6
(ou on importe le `.conf` depuis l'interface).

> Le jeton du compagnon (`VITE_COMPANION_TOKEN` / `YAZZY_COMPANION_TOKEN`) est déjà
> généré et identique des deux côtés : **ne le modifie pas** avant d'avoir déployé,
> sinon les deux services ne se parleront plus.

---

## Étape 3 — Créer le Blueprint Render

1. Aller sur <https://dashboard.render.com> → **New +** → **Blueprint**.
2. **Connect a repository** → autoriser GitHub si demandé → choisir
   `youngmoney2001/Mytv` → **Connect**.
3. Render détecte `render.yaml` et affiche deux services :
   - `yazzy-tv` (static site, gratuit) ;
   - `yazzy-tv-companion` (Docker, plan `starter`, disque `yazzy-data` 1 Go).
4. Renseigner le nom du Blueprint (ex. `yazzy-tv-prod`).
5. Render propose les variables marquées `sync: false`. **Tu peux les laisser
   vides** : le dépôt fournit déjà ces valeurs (`.env`, `.env.production`).
   - Si Render refuse une valeur vide, colle simplement la valeur du même nom
     dans `.env` (elle est identique, rien de secret n'est exposé en plus).
6. Vérifier les choix facturés : plan **Starter** (~7 $/mois) et disque **1 Go**
   (~0,25 $/mois) pour le compagnon ; le site statique est gratuit.
7. Cliquer sur **Apply** / **Create**.

**Résultat attendu** : deux déploiements démarrent. Le site finit en premier
(build de ~2 min après les tests), le compagnon en ~6–10 min (il compile Wireproxy).

> **Sans disque** (si tu veux rester gratuit) : dans `render.yaml`, supprime le bloc
> `disk:` et mets `plan: free`. Le compagnon oubliera les profils importés à chaque
> redémarrage : il faudra alors **obligatoirement** `YAZZY_PROFILE_US_B64` (étape 6)
> pour que le tunnel reparte tout seul.

---

## Étape 4 — Suivre le premier build

Ouvrir chaque service → onglet **Logs**.

### Service `yazzy-tv` (site statique)

Le build exécute les tests ; un échec annule le déploiement. Lignes attendues :

```text
16/16 vérifications réussies.
9 vérifications HLS réussies (manifeste → variante → segments → Range).
4 vérifications du sondage réussies.
17 vérifications du catalogue films/séries réussies.
9 vérifications de l’injection des variables Render réussies.
✓ built in 1.4s
✓ aucun secret strictement serveur dans le bundle (…)
==> Build successful 🎉
```

### Service `yazzy-tv-companion` (Docker)

```text
Wireproxy détecté : v1.1.3
Variables chargées depuis /app/.env : VITE_COMPANION_TOKEN, YAZZY_COMPANION_TOKEN,
  YAZZY_COMPANION_ALLOWED_ORIGINS, YAZZY_AUTOSTART
Compagnon Yazzy TV : http://0.0.0.0:10000
Jeton du compagnon : activé (x-yazzy-token).
```

Puis, si un profil existe déjà (sinon message explicite « aucun profil ») :

```text
Auto-démarrage : tunnel actif après 1 tentative(s) (profil « Serveur US », sortie US).
```

**Résultat attendu** : les deux services en **Live** (vert). Le health check du
compagnon appelle `/companion/ping` ; tant qu'il ne répond pas, le service reste
« deploying ».

---

## Étape 5 — Vérifier le site et le compagnon

1. Ouvrir l'URL du site (ex. `https://yazzy-tv.onrender.com`).
   → **Résultat attendu** : la page d'accueil Yazzy TV s'affiche, les affiches
   apparaissent (le jeton TMDB est actif).
2. Ouvrir `https://yazzy-tv-companion.onrender.com/companion/ping` dans un onglet.
   → **Résultat attendu** :
   ```json
   {"ok":true,"service":"yazzy-companion","wireproxy":true,"running":false}
   ```
   `wireproxy:true` = le binaire est installé. `running:false` est normal tant
   qu'aucun profil n'est enregistré.
3. Dans l'application, cliquer sur la **pastille de la barre de navigation**
   (elle affiche « Hors ligne » ou « Relance… »).
   → **Résultat attendu** : la page **État du tunnel** s'ouvre et indique le
   compagnon joignable, le jeton accepté, la liste des profils (vide pour l'instant).

> Si la pastille affiche « Hors ligne » avec « Compagnon injoignable », c'est que
> l'URL du compagnon ne correspond pas au nom réel du service : c'est l'objet de
> l'encadré ci-dessous.

### Si Render a renommé les services

Render ajoute un suffixe si le nom est déjà pris (ex. `yazzy-tv-companion-x7k2`).
Dans ce cas :

1. GitHub → `.env.production` → remplacer l'URL :
   ```dotenv
   VITE_COMPANION_URL=https://<nom-réel-du-compagnon>.onrender.com/companion
   ```
2. GitHub → `.env` → remplacer l'origine autorisée :
   ```dotenv
   YAZZY_COMPANION_ALLOWED_ORIGINS=https://<nom-réel-du-site>.onrender.com
   ```
3. Commit sur `main` → Render redéploie automatiquement les deux services.

---

## Étape 6 — Activer le tunnel US

Deux méthodes, au choix. La première ne demande aucun terminal.

### Méthode A — importer le `.conf` dans l'interface (recommandé)

1. Dans l'application : **Paramètres** → carte **Tunnel / WireGuard**.
2. Coller le contenu de ton fichier `.conf` WireGuard (bloc `[Interface]` +
   `[Peer]`) ou utiliser **Importer un fichier**.
3. Choisir le pays **US**, laisser les ports par défaut, puis **Enregistrer**.
4. Cliquer sur **Vérifier la sortie US**.

**Résultat attendu** : la carte affiche le pays `US`, une IP publique, et le
journal montre le démarrage de Wireproxy.

> Avec un disque Render, le profil est conservé dans `/data` : il survit aux
> redéploiements. Sans disque, il est perdu à chaque redéploiement.

### Méthode B — amorcer par variable (utile sans disque)

1. Encoder le profil en base64 (terminal, Codespaces GitHub, ou n'importe quel
   `base64` local) :
   ```bash
   base64 -w0 us.conf
   ```
   Sur macOS : `base64 -i us.conf | tr -d '\n'`.
2. GitHub → `.env` → coller la valeur sur **une seule ligne** :
   ```dotenv
   YAZZY_PROFILE_US_B64=W0ludGVyZmFjZV0KUHJpdmF0ZUtleSA9IC4uLg==
   ```
3. Commit sur `main` → le compagnon redéploie et amorce le profil au démarrage
   (`Auto-démarrage : tunnel actif … sortie US`).

---

## Étape 7 — Vérifier la sortie US et le catalogue

1. **État du tunnel** (pastille) :
   → **Résultat attendu** : `Tunnel actif`, pays `🇺🇸 US`, IP du serveur WireGuard,
   profil « Serveur US », boutons **Vérifier la sortie US** / **Arrêter**.
   La page indique aussi que le tunnel est **permanent** (aucune bascule en direct).
2. **Films** puis **Séries** :
   - les fiches TMDB s'ouvrent avec résumé, casting, bande-annonce ;
   - pour une série, la liste des saisons et des épisodes apparaît, avec
     « Vérifier la saison » pour contrôler la disponibilité VF/VO ;
   - un épisode confirmé indisponible est grisé (« Indisponible »).
3. Contrôle de la disponibilité réelle des films/séries Fluxora (facultatif,
   depuis un navigateur) : lancer une lecture ; si l'iframe reste vide, c'est le
   service Fluxora qui refuse, pas Yazzy TV.

**Résultat attendu** : lecture dans l'application, sans URL de flux affichée, et
sans badge « Direct » : tout passe par le tunnel, ou rien ne s'affiche.

---

## Étape 8 — (Facultatif) domaine personnalisé

1. Render → service `yazzy-tv` → **Settings** → **Custom Domains** → ajouter
   `tv.mondomaine.fr`.
2. Chez le registrar : créer l'enregistrement **CNAME** indiqué par Render.
3. Attendre le statut **Certificate issued** (HTTPS automatique).
4. Mettre à jour `YAZZY_COMPANION_ALLOWED_ORIGINS` dans `.env` avec la nouvelle
   origine (`https://tv.mondomaine.fr`) puis commit.

---

## Après le déploiement : ce qui se déclenche tout seul

| Action | Effet |
| --- | --- |
| `git push` sur `main` | Render reconstruit les deux services (`autoDeploy: true`) |
| Modification d'une variable dans Render | redéploiement à déclencher à la main (**Manual Deploy**) |
| Modification de `.env` / `.env.production` sur GitHub | les deux services redéploient (les `VITE_*` sont figées au build) |
| Redémarrage du compagnon | le tunnel redémarre seul (3 tentatives, `YAZZY_AUTOSTART=1`) |
| Arrêt du tunnel depuis l'interface | relance automatique après 2 minutes |

---

## Cas particulier — Render a créé un « Web Service Docker » au lieu du site statique

Symptôme, dans les logs du service :

```text
nginx: [emerg] host not found in upstream "companion:8787" in /etc/nginx/conf.d/default.conf:9
```

Cause : le service a été créé à la main (**New + → Web Service**, Dockerfile racine)
au lieu de passer par le **Blueprint**. Ce Dockerfile est celui de `docker-compose.yml` :
il relaie `/companion` vers un conteneur nommé `companion`, qui n'existe pas sur Render.

**Solution recommandée** — supprimer ce service et utiliser le Blueprint :

1. Render → ce service → **Settings** → descendre jusqu'à **Delete Web Service**.
2. **New + → Blueprint** → dépôt `youngmoney2001/Mytv` → **Apply** (étapes 3 à 5).
   Le site devient un **static site** : aucune nginx, aucun relais, l'application
   appelle directement le compagnon via `VITE_COMPANION_URL` (déjà configuré).

**Solution de secours** — garder le Web Service Docker : depuis la version actuelle
du dépôt, l'image **démarre même sans compagnon** (proxy à variable + `resolver`).
Deux variables suffisent à rétablir le relais :

| Variable | Valeur |
| --- | --- |
| `COMPANION_UPSTREAM` | `https://<nom-réel-du-compagnon>.onrender.com` |
| `NGINX_RESOLVER` | `8.8.8.8` |

Sans `COMPANION_UPSTREAM`, `/companion` répond un `502` JSON explicite et
l'application continue de fonctionner si `VITE_COMPANION_URL` est défini au build.

## Dépannage

| Symptôme | Cause probable | Solution |
| --- | --- | --- |
| Le site affiche « Hors ligne » / « Compagnon injoignable » | `VITE_COMPANION_URL` ne pointe pas sur le bon service | Étape 5, encadré « services renommés » |
| Erreur `401` dans le journal de l'application | `VITE_COMPANION_TOKEN` ≠ `YAZZY_COMPANION_TOKEN` | Mettre la même valeur dans `.env`, commit |
| Compagnon en « deploying » sans fin | health check `/companion/ping` en échec | Logs : voir si le serveur écoute sur `$PORT` (`0.0.0.0:10000`) |
| `host not found in upstream "companion:8787"` | Web Service Docker à la place du site statique | Section « Cas particulier » ci-dessus, ou `COMPANION_UPSTREAM` + `NGINX_RESOLVER` |
| `POST /companion/start` → `502` | Wireproxy meurt au démarrage (port occupé, config refusée) | Journal de la page Tunnel ; corriger le `.conf` |
| Tunnel actif mais site sans affiches | `VITE_TMDB_TOKEN` vide ou jeton v3 au lieu du `Bearer` | Étape 1, puis commit |
| Séries sans liste d'épisodes | jeton TMDB absent : seules les saisons annoncées par Fluxora s'affichent | Étape 1 |
| Compagnon redéployé et profils perdus | pas de disque persistant | Ajouter le disque, ou `YAZZY_PROFILE_US_B64` |
| Le build du site échoue | un test a échoué (c'est voulu) | Lire la ligne `✗` du log : elle nomme la vérification |

---

## Coûts indicatifs (Render, décembre 2026)

| Ressource | Tarif |
| --- | --- |
| Site statique (builds + CDN) | gratuit |
| Compagnon — plan `starter` (512 Mo, pas de mise en veille) | ~7 $/mois |
| Disque persistant 1 Go | ~0,25 $/mois |
| Plan `free` du compagnon | gratuit, mais mise en veille après inactivité et pas de disque |

Le tunnel consomme peu de CPU ; le plan `starter` suffit pour un usage personnel.

---

## Vérifications disponibles depuis ton dépôt

Ces commandes tournent aussi dans GitHub Actions (`.github/workflows/ci.yml`) à
chaque push, et sur Render pendant le build :

```bash
npm run typecheck        # types
npm run test:all         # tunnel, HLS, sondage, catalogue et variables (55 vérifications)
npm run build            # build Vite
npm run verify:bundle    # aucun secret YAZZY_* dans le bundle
npm run deploy:check     # préflight complet (si tu as Node en local)
npm run verify:render    # après déploiement (site + compagnon + sortie US)
npm run media:check      # disponibilité réelle des films/séries
```
