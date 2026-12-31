# Mise en production — Yazzy TV

Objectif : une application prête à l'emploi sur Render, où **chaque film/série affiché
est lisible et complet**, et où **aucun secret ne vit dans Git**.

---

## 1. Où vivent les variables d'environnement ?

`.env` est ignoré par Git (`.gitignore` : `.env`, `.env.*`). C'est volontaire : un
dépôt privé ne protège pas une clé — elle reste dans l'historique Git, dans les
clones et dans les sauvegardes. Le dépôt contient seulement des modèles :

| Fichier | Contenu | Versionné |
| --- | --- | --- |
| `.env.example` | TMDB + compagnon local (développement) | oui |
| `.env.production.example` | toutes les variables Render, valeurs vides | oui |
| `.env` | tes vraies valeurs | **jamais** |
| `render.yaml` | noms des variables + `sync: false` (jamais les valeurs) | oui |

Render reçoit les valeurs de trois façons, au choix.

### a) Tableau de bord Render (recommandé)

`render.yaml` déclare les variables avec `sync: false` : au premier déploiement du
Blueprint, Render **demande** chaque valeur, puis les chiffre côté serveur. Ensuite :
Service → Environment → Add/Edit. Aucune valeur n'apparaît dans le dépôt.

### b) Pousser `.env` vers Render en une commande

```bash
cp .env.production.example .env         # renseigne les valeurs (jamais commité)
RENDER_API_KEY=rnd_xxx npm run env:render -- --from .env                  # simulation
RENDER_API_KEY=rnd_xxx npm run env:render -- --from .env --apply --deploy
```

- `RENDER_API_KEY` se crée dans Render → Account Settings → API Keys (droits limités).
- Les clés `VITE_*` partent sur le service **statique**, les `YAZZY_*` sur le **compagnon**.
- Le script affiche les valeurs masquées (`abcd…op (16 car.)`), refuse les incohérences
  (jetons différents, URL relative, profil WireGuard qui n'est pas un `.conf`) et ne
  redéploie que les services modifiés.
- Sans `--apply`, rien n'est écrit : tu vois d'abord le diff.

### c) Secret File (compagnon uniquement)

Pour un `.conf` WireGuard que tu ne veux pas coller en variable, Render permet un
Secret File monté dans `/data`. Le compagnon lit les profils de `YAZZY_COMPANION_HOME`
(`/data`) : dépose `us.conf` à cet endroit, il est repris au redémarrage grâce au disque.

### Ce qu'il faut retenir sur les `VITE_*`

Elles sont **compilées dans le bundle** au moment du build. Changer `VITE_TMDB_TOKEN`
ou `VITE_COMPANION_TOKEN` n'a aucun effet tant que le service statique n'est pas
redéployé — d'où `--deploy`. Corollaire : le jeton du compagnon est visible dans le
JavaScript envoyé au navigateur. C'est acceptable pour un usage personnel ; pour un
usage large, place le compagnon derrière Cloudflare Access / un Private Service et
garde la vérification d'origine (`YAZZY_COMPANION_ALLOWED_ORIGINS`).

---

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

1. `cp .env.production.example .env` puis renseigner : `VITE_TMDB_TOKEN`,
   `VITE_COMPANION_URL`, `VITE_COMPANION_TOKEN`, `YAZZY_COMPANION_TOKEN`,
   `YAZZY_COMPANION_ALLOWED_ORIGINS`, `YAZZY_PROFILE_US_B64`.
   Générer les jetons : `openssl rand -hex 32`. Encoder le profil : `base64 -w0 us.conf`.
2. `npm run deploy:check` en local : Node ≥ 20, typecheck, **tunnel + catalogue +
   variables**, build, présence du jeton, `docker-compose.yml`.
3. Blueprint Render (`render.yaml`) : le build échoue si un test échoue
   (`npm run verify:deploy`), l'image du compagnon teste son démarrage.
4. `RENDER_API_KEY=… npm run env:render -- --from .env --apply --deploy`.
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
