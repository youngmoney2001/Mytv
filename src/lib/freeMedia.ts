import type { MediaItem, MediaType } from '../types';

const ARCHIVE = 'https://archive.org';
const FREE_LICENSE = /publicdomain|creativecommons\.org\/(?:licenses|publicdomain)/i;

interface ArchiveDoc {
  identifier?: string;
  title?: string | string[];
  description?: string | string[];
  year?: string | number;
  date?: string;
  licenseurl?: string | string[];
}

interface ArchiveFile {
  name?: string;
  format?: string;
  size?: string;
  private?: string | boolean;
  source?: string;
}

interface ArchiveMetadata {
  files?: ArchiveFile[];
  metadata?: ArchiveDoc;
  is_dark?: boolean;
}

interface ArchiveSearchResponse {
  response?: { docs?: ArchiveDoc[] };
}

function firstText(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

function isFreeLicense(value: string | string[] | undefined): boolean {
  const licenses = Array.isArray(value) ? value : [value];
  return licenses.some((license) => license ? FREE_LICENSE.test(license) : false);
}

function cleanDescription(value: string | string[] | undefined): string {
  return firstText(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1400);
}

function normalizeTitle(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function isMatchingTitle(documentTitle: string, requestedTitle: string): boolean {
  const found = normalizeTitle(documentTitle);
  const requested = normalizeTitle(requestedTitle);
  if (!found || !requested) return false;
  return found === requested || found.includes(requested) || requested.includes(found);
}

function archiveUrl(path: string, params?: URLSearchParams): string {
  const url = new URL(`${ARCHIVE}${path}`);
  if (params) url.search = params.toString();
  return url.toString();
}

async function archiveGet<T>(path: string, params?: URLSearchParams): Promise<T> {
  const response = await fetch(archiveUrl(path, params), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Internet Archive : HTTP ${response.status}`);
  return (await response.json()) as T;
}

function fileUrl(identifier: string, filename: string): string {
  const encodedName = filename.split('/').map(encodeURIComponent).join('/');
  return `${ARCHIVE}/download/${encodeURIComponent(identifier)}/${encodedName}`;
}

function videoScore(file: ArchiveFile): number {
  const name = file.name ?? '';
  const format = (file.format ?? '').toLowerCase();
  let score = 0;
  if (/\.mp4$/i.test(name) || format.includes('mpeg4') || format.includes('h.264')) score += 100;
  if (/\.webm$/i.test(name)) score += 30;
  if (file.source === 'original') score += 5;
  const size = Number(file.size ?? 0);
  if (size > 100000) score += 10;
  return score;
}

async function toPlayableItem(doc: ArchiveDoc, type: MediaType): Promise<MediaItem | null> {
  const identifier = doc.identifier?.trim();
  const title = firstText(doc.title).trim() || identifier || '';
  if (!identifier || !title) return null;

  const metadata = await archiveGet<ArchiveMetadata>(`/metadata/${encodeURIComponent(identifier)}`);
  if (metadata.is_dark) return null;
  const files = (metadata.files ?? []).filter((file) => {
    const name = file.name ?? '';
    return file.private !== true && file.private !== 'true' && /\.(mp4|m4v|webm)$/i.test(name);
  });
  const file = files.sort((a, b) => videoScore(b) - videoScore(a) || Number(a.size ?? 0) - Number(b.size ?? 0))[0];
  if (!file?.name) return null;

  const licenseValue = doc.licenseurl || metadata.metadata?.licenseurl;
  if (!isFreeLicense(licenseValue)) return null;
  const license = firstText(licenseValue);
  const year = doc.year ? String(doc.year) : firstText(doc.date).slice(0, 4);
  const poster = `${ARCHIVE}/services/img/${encodeURIComponent(identifier)}`;

  return {
    id: 0,
    type,
    title,
    originalTitle: title,
    poster,
    backdrop: null,
    overview: cleanDescription(doc.description || metadata.metadata?.description),
    year,
    rating: 0,
    genres: ['Domaine public / CC'],
    sourceId: identifier,
    sourceUrl: fileUrl(identifier, file.name),
    sourceKind: 'vod',
    sourceName: 'Internet Archive',
    sourceLicense: license,
  };
}

async function loadDocuments(query: string, type: MediaType, limit: number, requestedTitle?: string, requestedYear?: string): Promise<MediaItem[]> {
  const params = new URLSearchParams({
    q: query,
    rows: String(Math.min(Math.max(limit * 2, 8), 24)),
    output: 'json',
  });
  for (const field of ['identifier', 'title', 'description', 'year', 'date', 'licenseurl']) params.append('fl[]', field);
  params.append('sort[]', 'downloads desc');

  const data = await archiveGet<ArchiveSearchResponse>('/advancedsearch.php', params);
  const documents = (data.response?.docs ?? []).filter((doc) => {
    const title = firstText(doc.title);
    const documentYear = doc.year ? String(doc.year) : firstText(doc.date).slice(0, 4);
    const requestedYearNumber = Number.parseInt(requestedYear ?? '', 10);
    const documentYearNumber = Number.parseInt(documentYear, 10);
    const yearMatches = !requestedYear || !Number.isFinite(requestedYearNumber) || !documentYear
      || !Number.isFinite(documentYearNumber) || Math.abs(documentYearNumber - requestedYearNumber) <= 1;
    return doc.identifier && title && isFreeLicense(doc.licenseurl) && yearMatches
      && (!requestedTitle || isMatchingTitle(title, requestedTitle));
  });
  const candidates = documents.slice(0, Math.min(limit, 6));
  const items = await Promise.all(candidates.map(async (doc) => {
    try {
      return await toPlayableItem(doc, type);
    } catch {
      return null;
    }
  }));
  return items.filter((item): item is MediaItem => Boolean(item?.sourceUrl));
}

/** Recherche une version libre correspondant à une fiche TMDB. */
export async function findFreeMedia(title: string, type: MediaType = 'movie', year?: string): Promise<MediaItem[]> {
  const safeTitle = title.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!safeTitle) return [];
  const query = `mediatype:movies AND title:("${safeTitle}") AND licenseurl:*`;
  return loadDocuments(query, type, 4, safeTitle, year);
}

/** Catalogue de vidéos libres pour remplir les pages sans identifiant. */
export async function browseFreeMedia(type: MediaType = 'movie', limit = 12): Promise<MediaItem[]> {
  const collection = type === 'movie' ? ' AND collection:feature_films' : '';
  return loadDocuments(`mediatype:movies${collection} AND licenseurl:*`, type, limit);
}
