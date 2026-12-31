#!/usr/bin/env node
/**
 * Vérifie que l'image `app` (nginx) démarre même sans compagnon joignable.
 *
 * Contexte : déployée ailleurs qu'en docker-compose (Render, Kubernetes), l'image
 * échouait au boot avec « host not found in upstream "companion:8787" », car le
 * bloc `upstream` résolvait le nom à la compilation de la configuration.
 *
 * nginx n'est pas disponible dans cet environnement : ce test valide donc le
 * MODÈLE et son rendu `envsubst` (celui que fait l'entrypoint officiel), pas la
 * syntaxe interne de nginx.
 *
 *   node companion/tests/nginx-config.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const template = readFileSync(path.join(ROOT, 'nginx.conf'), 'utf8');
const dockerfile = readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
const compose = readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');

let checks = 0;
const ok = (message) => { checks += 1; console.log(`✓ ${message}`); };

/** Rendu minimal équivalent à `envsubst '${VAR}'` de l'entrypoint nginx. */
function render(source, vars) {
  return source.replace(/\$\{([A-Z0-9_]+)\}/g, (match, name) => (name in vars ? vars[name] : match));
}

function bracesBalanced(config) {
  let depth = 0;
  for (const char of config) {
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/* 1. Le modèle ne doit plus figer de nom d'hôte dans un bloc upstream. */
assert.doesNotMatch(template, /^\s*upstream\s+\w+\s*\{/m, 'aucun bloc upstream avec hôte littéral');
assert.match(template, /set \$companion_upstream "\$\{COMPANION_UPSTREAM\}"/);
assert.match(template, /resolver \$\{NGINX_RESOLVER\} ipv6=off/);
assert.match(template, /proxy_pass \$companion_upstream\$request_uri/);
assert.match(template, /proxy_ssl_server_name on/);
assert.match(template, /if \(\$companion_upstream = ""\)/);
ok('le modèle nginx résout le compagnon à la requête (plus d’upstream figé)');

/* 2. Rendu docker-compose : DNS interne + service nommé companion. */
const composeRender = render(template, { COMPANION_UPSTREAM: 'http://companion:8787', NGINX_RESOLVER: '127.0.0.11' });
assert.ok(!composeRender.includes('${'), 'toutes les variables du modèle sont remplacées');
assert.ok(bracesBalanced(composeRender), 'accolades équilibrées');
assert.match(composeRender, /resolver 127\.0\.0\.11 ipv6=off/);
assert.match(composeRender, /proxy_pass \$companion_upstream\$request_uri/);
assert.match(composeRender, /set \$companion_upstream "http:\/\/companion:8787"/);
ok('rendu docker-compose : resolver 127.0.0.11, upstream http://companion:8787');

/* 3. Rendu Render (Web Service Docker) : URL publique du compagnon. */
const renderRender = render(template, {
  COMPANION_UPSTREAM: 'https://yazzy-tv-companion.onrender.com',
  NGINX_RESOLVER: '8.8.8.8',
});
assert.ok(bracesBalanced(renderRender));
assert.match(renderRender, /resolver 8\.8\.8\.8 ipv6=off/);
assert.match(renderRender, /set \$companion_upstream "https:\/\/yazzy-tv-companion\.onrender\.com"/);
assert.match(renderRender, /\$request_uri/, 'les variables nginx ($request_uri, $proxy_host…) sont préservées');
assert.match(renderRender, /proxy_set_header Host \$proxy_host/);
ok('rendu Render : résolution via 8.8.8.8 et URL https du compagnon');

/* 4. Sans compagnon : nginx démarre, /companion répond 502. */
const emptyRender = render(template, { COMPANION_UPSTREAM: '', NGINX_RESOLVER: '8.8.8.8' });
assert.ok(bracesBalanced(emptyRender));
assert.match(emptyRender, /return 502/);
assert.match(emptyRender, /if \(\$companion_upstream = ""\)/, 'la garde reste présente quand l’upstream est vide');
ok('sans COMPANION_UPSTREAM : démarrage possible, relais en 502 explicite');

/* 5. L'image utilise bien le modèle, pas une conf figée. */
assert.match(dockerfile, /COPY nginx\.conf \/etc\/nginx\/templates\/default\.conf\.template/);
assert.doesNotMatch(dockerfile, /COPY nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf\s*$/m);
assert.match(dockerfile, /ENV COMPANION_UPSTREAM=companion:8787/);
assert.match(dockerfile, /NGINX_RESOLVER=127\.0\.0\.11/);
ok('Dockerfile : modèle copié dans /etc/nginx/templates avec valeurs par défaut');

/* 6. docker-compose reste fonctionnel et explicite. */
assert.match(compose, /COMPANION_UPSTREAM: http:\/\/companion:8787/);
assert.match(compose, /NGINX_RESOLVER: 127\.0\.0\.11/);
assert.match(compose, /condition: service_healthy/);
ok('docker-compose : relais nginx vers le service companion, attente du health check');

console.log(`\n${checks} vérifications de la configuration nginx réussies (validation statique, nginx absent de cet environnement).`);
