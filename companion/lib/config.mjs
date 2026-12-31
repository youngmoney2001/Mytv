/**
 * Génération et validation du fichier de configuration Wireproxy.
 *
 * Wireproxy lit un fichier INI ; le fichier WireGuard (`wg-quick`) est importé
 * via `WGConfig = <fichier>`. On garde donc deux fichiers distincts dans le
 * répertoire de travail du compagnon :
 *   - wg.conf          : la configuration WireGuard fournie par l'utilisateur
 *   - wireproxy.conf   : généré ici (proxy + tunnels), avec WGConfig = wg.conf
 */

export const DEFAULT_PORTS = { http: 25345, socks5: 25344, health: 9080 };

/** Erreur de validation destinée à l'interface (message en français). */
export class ConfigError extends Error {
  constructor(message, details = '') {
    super(message);
    this.name = 'ConfigError';
    this.details = details;
  }
}

const LOOPBACK = '127.0.0.1';

function checkPort(value, label) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new ConfigError(`${label} doit être un port entre 1024 et 65535 (reçu : ${value}).`);
  }
  return port;
}

/** Nettoie une valeur INI (pas de retour à la ligne, pas d'espace autour). */
function iniValue(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Vérifie la configuration WireGuard collée par l'utilisateur.
 * Renvoie { fullTunnel, hasIpv6, allowedIps, endpoint } pour l'affichage.
 */
export function inspectWgQuick(text) {
  const raw = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) throw new ConfigError('Colle d’abord ta configuration WireGuard (fichier .conf).');
  if (!/\[\s*interface\s*\]/i.test(raw)) throw new ConfigError('La configuration doit contenir une section [Interface].');
  if (!/^\s*PrivateKey\s*=\s*\S+/im.test(raw)) throw new ConfigError('La configuration [Interface] doit contenir PrivateKey.');
  if (!/\[\s*peer\s*\]/i.test(raw)) throw new ConfigError('La configuration doit contenir au moins une section [Peer].');
  if (!/^\s*PublicKey\s*=\s*\S+/im.test(raw)) throw new ConfigError('La section [Peer] doit contenir PublicKey.');
  if (!/^\s*Endpoint\s*=\s*\S+/im.test(raw)) throw new ConfigError('La section [Peer] doit contenir Endpoint (serveur WireGuard).');
  if (!/^\s*AllowedIPs\s*=\s*\S+/im.test(raw)) throw new ConfigError('La section [Peer] doit contenir AllowedIPs (0.0.0.0/0, ::/0 pour un tunnel complet).');

  const allowedIps = [...raw.matchAll(/^\s*AllowedIPs\s*=\s*(.+)$/gim)]
    .flatMap((match) => match[1].split(','))
    .map((item) => item.trim())
    .filter(Boolean);
  const fullTunnel = allowedIps.some((ip) => ip === '0.0.0.0/0' || ip === '0.0.0.0/1' || ip === '0.0.0.0');
  const endpoint = /^\s*Endpoint\s*=\s*(.+)$/im.exec(raw)?.[1]?.trim() ?? '';
  const hasIpv6 = /^\s*Address\s*=\s*[^#\n]*:/im.test(raw);

  return { raw: `${raw}\n`, fullTunnel, hasIpv6, allowedIps, endpoint };
}

function escapeRegexLiteral(domain) {
  return domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Transforme une liste de domaines en expressions RE2 (une par ligne). */
export function domainsToRegex(domains = []) {
  return domains
    .map((domain) => String(domain).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''))
    .filter(Boolean)
    .map((domain) => `^(.*\\.)?${escapeRegexLiteral(domain)}$`);
}

/**
 * Construit le texte du fichier `wireproxy.conf`.
 *
 * @param {object} options
 * @param {boolean} [options.fullTunnel=true] true : tout le trafic sort par le tunnel (États-Unis).
 * @param {string[]} [options.tunnelDomains=[]] domaines à tunneliser si fullTunnel === false.
 * @param {string} [options.wgConfigPath='wg.conf'] fichier WireGuard à importer (profil actif).
 */
export function buildWireproxyConfig(options = {}) {
  const httpPort = checkPort(options.httpPort ?? DEFAULT_PORTS.http, 'Le port du proxy HTTP');
  const socks5Port = checkPort(options.socks5Port ?? DEFAULT_PORTS.socks5, 'Le port du proxy SOCKS5');
  if (httpPort === socks5Port) throw new ConfigError('Les ports HTTP et SOCKS5 doivent être différents.');

  const fullTunnel = options.fullTunnel !== false;
  const username = iniValue(options.username);
  const password = iniValue(options.password);
  if (Boolean(username) !== Boolean(password)) {
    throw new ConfigError('Renseigne le nom d’utilisateur ET le mot de passe du proxy, ou aucun des deux.');
  }
  if (/\s/.test(password)) throw new ConfigError('Le mot de passe du proxy ne doit pas contenir d’espace.');
  if (!/^[\w.-]{0,64}$/.test(username)) {
    throw new ConfigError('Le nom d’utilisateur du proxy ne doit contenir que des lettres, chiffres, points, tirets ou underscores.');
  }

  const auth = username ? [`Username = ${username}`, `Password = ${password}`] : [];
  const tunnelDomains = fullTunnel ? [] : domainsToRegex(options.tunnelDomains ?? []);
  if (!fullTunnel && tunnelDomains.length === 0) {
    throw new ConfigError(
      'Choisis au moins un domaine à tunneliser, ou active « Tout le trafic (États-Unis) ».',
    );
  }
  const domainLines = (name) => tunnelDomains.map((regex) => `${name} = ${regex}`);
  const logLine = options.logDomains && tunnelDomains.length ? ['LogDomains = true'] : [];

  const lines = [
    '# Généré par Yazzy TV — compagnon local. Ne pas éditer à la main.',
    '# Toute modification sera écrasée au prochain enregistrement depuis Paramètres.',
    `# Mode : ${fullTunnel ? 'tunnel complet (sortie États-Unis)' : 'tunnel sélectif par domaine'}`,
    '',
    `WGConfig = ${options.wgConfigPath || 'wg.conf'}`,
    '',
    '[http]',
    `BindAddress = ${LOOPBACK}:${httpPort}`,
    ...auth,
    ...domainLines('TunnelDomains'),
    ...logLine,
    '',
    '[Socks5]',
    `BindAddress = ${LOOPBACK}:${socks5Port}`,
    ...auth,
    ...domainLines('TunnelDomains'),
    ...logLine,
    '',
    '[Resolve]',
    `ResolveStrategy = ${options.resolveStrategy === 'ipv6' ? 'ipv6' : options.resolveStrategy === 'ipv4' ? 'ipv4' : 'auto'}`,
    '',
  ];

  return {
    text: lines.join('\n'),
    httpPort,
    socks5Port,
    fullTunnel,
    tunnelDomains,
    username,
  };
}

/** Masque clé privée / secret partagé avant tout affichage ou journal. */
export function maskSecrets(text) {
  return String(text ?? '')
    .replace(/(^\s*PrivateKey\s*=\s*).+$/gim, '$1***')
    .replace(/(^\s*PreSharedKey\s*=\s*).+$/gim, '$1***')
    .replace(/(^\s*Password\s*=\s*).+$/gim, '$1***');
}
