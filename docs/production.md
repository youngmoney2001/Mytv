# Mise en production — Yazzy TV

Objectif : une application prête à l'emploi sur Render, où **chaque film/série affiché
est lisible et complet**, et où les valeurs de configuration voyagent **avec le dépôt
privé** (aucune saisie dans Render, aucune machine locale nécessaire).

---

## 1. Où vivent les variables d'environnement ?

Tu n'as le code que sur GitHub : les valeurs voyagent donc **avec le dépôt**, comme
tu l'as demandé. Le dépôt doit rester **privé**.

| Fichier | Rôle | Versionné |
| --- | --- | --- |
| `.env` | valeurs partagées : jeton TMDB, jeton du compagnon, profils WireGuard | **oui** |
| `.env.production` | `VITE_COMPANION_URL` (chargé uniquement par `vite build`) | **oui** |
| `.env.example`, `.env.production.example`, `.env.docker.example` | modèles vides pour documenter | oui |
| `.env.local` | surcharges personnelles | non |

### Comment Render les récupère, sans rien configurer

1. **Site statique** — `vite build` lit `.env` puis `.env.production` : les `VITE_*`
   sont compilées dans le bundle. Rien à saisir dans le tableau de bord.
   (Si tu déploies plutôt l'image nginx racine : elle démarre sans compagnon et
   relaie `/companion` seulement si `COMPANION_UPSTREAM` est défini.)
2. **Compagnon (Docker)** — `companion/Dockerfile` copie `.env` et
   `.env.production` dans l'image ; `companion/lib/env.mjs` les charge au démarrage
   (`loadDotEnv`). Rien à saisir dans le tableau de bord.
3. **Priorité** : une variable définie dans Render **et non vide** gagne sur le
   fichier. Une variable Render laissée vide est ignorée (côté site :
   `vite.config.ts` retire les `VITE_*` vides avant le chargement ; côté compagnon :
   `loadDotEnv` ne remplace que les valeurs absentes ou vides). Tu peux donc
   surcharger un secret dans le tableau de bord sans toucher au dépôt.

### Les deux valeurs que je ne peux pas générer

À renseigner une fois dans `.env`, directement depuis l'éditeur GitHub (bouton
crayon → *Commit changes*) :

| Clé | Où la trouver |
| --- | --- |
| `VITE_TMDB_TOKEN` | themoviedb.org → Settings → API → **API Read Access Token** (`eyJ…`) |
| `YAZZY_PROFILE_US_B64` | `base64 -w0 us.conf` sur ton `.conf` WireGuard |

Le jeton du compagnon est déjà généré et **identique** dans `VITE_COMPANION_TOKEN`
et `YAZZY_COMPANION_TOKEN` : la paire site ↔ compagnon fonctionne dès le premier
déploiement. Pour le changer : `openssl rand -hex 32`, remplacer les **deux** lignes,
commit, redéploiement.

### Vérifications automatiques

- `npm run verify:bundle` : prouve qu'aucun secret strictement serveur (`YAZZY_*`)
  n'entre dans le bundle. Le jeton du compagnon est public par construction (il est
  compilé en `VITE_COMPANION_TOKEN`) : c'est lui qui protège le relais, pas un secret
  de navigateur. Pour un usage large, ajoute Cloudflare Access devant le compagnon.
- `npm run env:render` (optionnel) : si tu préfères sortir les valeurs du dépôt,
  `RENDER_API_KEY=… npm run env:render -- --from .env --apply --deploy` les pousse
  vers les deux services. Elles deviennent prioritaires sur les fichiers.
- Rotation en cas de fuite : révoque le jeton TMDB, régénère la paire compagnon,
  supprime le profil WireGuard compromis, puis redéploie.

### Ce que le dépôt privé ne protège pas

Un secret committé reste dans l'historique Git, dans les clones et dans les
sauvegardes, même après suppression du fichier. Acceptable pour un projet personnel
privé ; pas pour un dépôt qui deviendra public un jour. Dans ce cas, révoque les
clés d'abord, réécris l'historique (`git filter-repo`) ensuite.

## 2. Catalogue films/séries : lisible et complet

### Ce que fait l'application

- **Films** : fiche TMDB complète (titre, affiche, fond, résumé, note, genres, durée,
  casting, bande-annonce, suggestions) puis lecture `https://fluxora.sbs/embed/zenix`
  avec `tmdb`, `type`, `lang`.
- **Séries** : `EpisodeBrowser` liste **toutes les saisons** TMDB (saisons vides et
  saison 0 écartées) avec le nombre d'épisodes annoncé, puis les épisodes de la saison
  (visuel, titre, résumé, durée, note). Chaque « Lire » ouvre le lecteur avec
  `season` + `episode`.
- **Disponibilité** : `/api/embed-player/availability` est interrogé par épisode, avec
  le nouvel essai à 5 s prévu par la documentation quand l'API répond `202`. Un
  épisode confirmé indisponible est affiché comme tel et **ne peut pas être lancé**.
  Les réponses sont mises en cache pour éviter les appels répétés.
- **Pagination** : « Afficher plus » charge réellement la page suivante de TMDB
  (`page`, `total_pages`, `total_results`), au lieu de tronquer la première page.
  Le catalogue Fluxora est demandé avec `limit=100` (maximum de l'API).
- **Sans jeton TMDB** : le catalogue Fluxora reste utilisable (épisodes annoncés par
  Fluxora), et l'interface explique ce qui manque au lieu d'afficher une liste vide.

### Ce qui n'est pas garanti, par construction

- Une **entrée de catalogue n'est pas une preuve de lecture** : Fluxora peut annoncer
  un titre puis répondre `available=false` (droits, sources, langue).
- Le lecteur est une **iframe externe** : publicités, géoblocage et coupures viennent
  du service, pas de Yazzy TV.
- TMDB fournit des **métadonnées**, jamais le fichier vidéo.
- La VF et la VO sont distinctes : un titre peut être lisible en VO seulement
  (l'interface bascule automatiquement quand c'est possible).

### Prouver la complétude

```bash
npm run test:media        # 17 vérifications hors réseau (fetch simulé) : mapping, dédup,
                          # URL de lecture, 202→retry, cache, pagination, saisons, épisodes
npm run media:check       # sondage RÉEL depuis ta connexion (Fluxora + TMDB)
npm run media:check -- --limit 40 --tv --tmdb-token "$VITE_TMDB_TOKEN" --expect-complete
```

`media:check` affiche un verdict par titre (`lisible VF`, `lisible VO`, `indisponible`,
`iframe inaccessible`, `vérification partielle`) et, côté TMDB, signale les fiches
incomplètes (résumé/affiche manquants, saison dont le nombre d'épisodes reçus diffère
de l'annonce). Extrait d'un passage hors réseau (mock local, réseau IPTV externe bloqué
dans l'environnement de développement) :

```text
movie : 3 entrées, 3 titres uniques
tv    : 3 entrées, 2 titres uniques
TMDB  : jeton accepté
TMDB  : 2/2 fiches complètes (résumé, affiche, saisons, épisodes)

lisible VF            Matrix · VF lisible · VO indisponible · iframe HTTP 200
indisponible          Pulp Fiction · VF indisponible · VO indisponible · iframe HTTP 200
iframe inaccessible   Game of Thrones S1É1 · iframe HTTP 404
vérification partielle Bleach S1É1 · API en cours (202)

3/6 lisibles · 1 indisponibles · 1 iframes en échec · 1 non concluants
```

---

## 3. Checklist de mise en ligne

> Version détaillée, écran par écran : [`deploiement-pas-a-pas.md`](deploiement-pas-a-pas.md).

1. Renseigner `VITE_TMDB_TOKEN` et `YAZZY_PROFILE_US_B64` dans le `.env` du dépôt
   (le reste est déjà configuré). Encoder le profil : `base64 -w0 us.conf`.
2. `npm run deploy:check` en local : Node ≥ 20, typecheck, **tunnel + catalogue +
   variables**, build, présence du jeton, `docker-compose.yml`.
3. Blueprint Render (`render.yaml`) : le build échoue si un test échoue
   (`npm run verify:deploy`), l'image du compagnon teste son démarrage.
4. Rien à saisir dans Render : le build lit `.env` / `.env.production`. (Optionnel :
   `RENDER_API_KEY=… npm run env:render -- --from .env --apply --deploy` pour
   surcharger depuis le tableau de bord.)
5. Après publication :
   ```bash
   npm run verify:render -- --site https://<site>.onrender.com \
     --companion https://<compagnon>.onrender.com --token "$YAZZY_COMPANION_TOKEN" --expect-country US
   npm run media:check -- --limit 25 --tmdb-token "$VITE_TMDB_TOKEN"
   ```
   Attendu : `Déploiement vérifié : 10 contrôles réussis`, `pays de sortie — US`, et un
   majorité de `lisible VF`/`lisible VO` côté catalogue.
6. Rotation : nouveau jeton compagnon → mettre à jour les **deux** services
   (`YAZZY_COMPANION_TOKEN` et `VITE_COMPANION_TOKEN`) puis `--deploy`.

## 4. Ce que le dépôt privé change (et ne change pas)

- **Change** : personne d'autre que tes collaborateurs ne voit le code.
- **Ne change pas** : un secret committé reste exposé (historique, CI, clones). Continue
  à passer par le tableau de bord / `env:render`, et garde `.gitignore` tel quel.
- Si un secret a déjà été committé : révoque-le (TMDB, jeton compagnon), régénère-le,
  puis réécris l'historique (`git filter-repo`) ou considère-le comme public.
