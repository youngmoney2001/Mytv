/**
 * Profils WireGuard multiples (États-Unis / Royaume-Uni / autre).
 *
 * Chaque profil est un fichier `wg-quick` stocké côté compagnon, jamais côté
 * navigateur : la clé privée reste sur la machine (ou dans le volume Render).
 *
 *   ~/.config/yazzy-wireproxy/profiles/<id>.conf
 *   ~/.config/yazzy-wireproxy/profiles.json   { active, profiles: [...] }
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { ConfigError, inspectWgQuick } from './config.mjs';

const COUNTRIES = { US: 'États-Unis', GB: 'Royaume-Uni' };

/** Normalise un code pays : UK → GB, sinon code ISO à deux lettres. */
export function normaliseCountry(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!code) return '';
  if (code === 'UK') return 'GB';
  if (!/^[A-Z]{2}$/.test(code)) throw new ConfigError('Le pays doit être un code à deux lettres (US, GB, …).');
  return code;
}

export function countryLabel(code) {
  return COUNTRIES[code] ?? code;
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export class ProfileStore {
  constructor(home) {
    this.home = home;
    this.dir = path.join(home, 'profiles');
    this.indexPath = path.join(home, 'profiles.json');
    this.index = { active: null, profiles: [] };
  }

  async load() {
    try {
      const parsed = JSON.parse(await fsp.readFile(this.indexPath, 'utf8'));
      this.index = {
        active: parsed.active ?? null,
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      };
    } catch {
      this.index = { active: null, profiles: [] };
    }
    return this.index;
  }

  async persist() {
    await fsp.mkdir(this.home, { recursive: true, mode: 0o700 });
    await fsp.writeFile(this.indexPath, JSON.stringify(this.index, null, 2), { mode: 0o600 });
  }

  filePath(id) {
    return path.join(this.dir, `${id}.conf`);
  }

  /** Vue publique : aucune clé privée ni secret partagé. */
  list() {
    return this.index.profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      country: profile.country,
      countryLabel: countryLabel(profile.country),
      endpoint: profile.endpoint,
      allowedIps: profile.allowedIps,
      fullTunnel: profile.fullTunnel,
      updatedAt: profile.updatedAt,
    }));
  }

  get(id = this.index.active) {
    if (!id) return null;
    return this.index.profiles.find((profile) => profile.id === id) ?? null;
  }

  get active() {
    return this.get(this.index.active);
  }

  async read(id) {
    const profile = this.get(id);
    if (!profile) throw new ConfigError('Profil introuvable.');
    return fsp.readFile(this.filePath(profile.id), 'utf8');
  }

  /** Crée ou met à jour un profil. `id` absent → nouveau profil. */
  async upsert({ id, name, country, wgQuick }) {
    const inspected = inspectWgQuick(wgQuick);
    const cleanName = String(name ?? '').trim() || `Serveur ${this.index.profiles.length + 1}`;
    const cleanCountry = normaliseCountry(country);
    await fsp.mkdir(this.dir, { recursive: true, mode: 0o700 });

    let profile = id ? this.get(id) : null;
    if (!profile) {
      const base = slugify(cleanName) || 'serveur';
      let candidate = base;
      let suffix = 2;
      while (this.index.profiles.some((item) => item.id === candidate)) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
      }
      profile = { id: candidate, createdAt: new Date().toISOString() };
      this.index.profiles.push(profile);
    }

    await fsp.writeFile(this.filePath(profile.id), inspected.raw, { mode: 0o600 });
    Object.assign(profile, {
      name: cleanName,
      country: cleanCountry,
      endpoint: inspected.endpoint,
      allowedIps: inspected.allowedIps.join(', '),
      fullTunnel: inspected.fullTunnel,
      hasIpv6: inspected.hasIpv6,
      updatedAt: new Date().toISOString(),
    });
    if (!this.index.active) this.index.active = profile.id;
    await this.persist();
    return profile;
  }

  async activate(id) {
    const profile = this.get(id);
    if (!profile) throw new ConfigError('Profil introuvable.');
    if (!fs.existsSync(this.filePath(profile.id))) {
      throw new ConfigError(`Le fichier du profil « ${profile.name} » est absent : recrée-le.`);
    }
    this.index.active = profile.id;
    await this.persist();
    return profile;
  }

  async remove(id) {
    const profile = this.get(id);
    if (!profile) throw new ConfigError('Profil introuvable.');
    this.index.profiles = this.index.profiles.filter((item) => item.id !== id);
    if (this.index.active === id) this.index.active = this.index.profiles[0]?.id ?? null;
    try {
      await fsp.unlink(this.filePath(id));
    } catch {
      /* déjà supprimé */
    }
    await this.persist();
    return { removed: id, active: this.index.active };
  }

  /** Reprend un ancien `wg.conf` (avant les profils) comme profil unique. */
  async migrateLegacy(wgPath) {
    if (this.index.profiles.length || !fs.existsSync(wgPath)) return null;
    const wgQuick = await fsp.readFile(wgPath, 'utf8');
    try {
      const profile = await this.upsert({ name: 'Profil importé', country: 'US', wgQuick });
      await this.activate(profile.id);
      return profile;
    } catch {
      return null;
    }
  }

  /** Identifiant aléatoire court, utile pour les tests. */
  static randomId() {
    return crypto.randomBytes(4).toString('hex');
  }
}
