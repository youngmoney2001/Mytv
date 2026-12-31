import type { Radio } from '../types';

/**
 * Radios musicales libres et gratuites, pré-embarquées (aucune clé API requise).
 * Ajoute tes propres radios dans l'onglet Musique ou édite ce fichier.
 */
export const RADIOS: Radio[] = [
  // --- SomaFM (San Francisco, streams publics) ---
  { id: 'somafm-groovesalad', name: 'SomaFM · Groove Salad', url: 'https://ice1.somafm.com/groovesalad-128-mp3', tags: ['ambient', 'chill', 'électronique'], country: 'us' },
  { id: 'somafm-dronezone', name: 'SomaFM · Drone Zone', url: 'https://ice1.somafm.com/dronezone-128-mp3', tags: ['ambient', 'drones'], country: 'us' },
  { id: 'somafm-deepspaceone', name: 'SomaFM · Deep Space One', url: 'https://ice1.somafm.com/deepspaceone-128-mp3', tags: ['ambient', 'espace'], country: 'us' },
  { id: 'somafm-secretagent', name: 'SomaFM · Secret Agent', url: 'https://ice1.somafm.com/secretagent-128-mp3', tags: ['lounge', 'spy'], country: 'us' },
  { id: 'somafm-lush', name: 'SomaFM · Lush', url: 'https://ice1.somafm.com/lush-128-mp3', tags: ['chill', 'vocal'], country: 'us' },
  { id: 'somafm-indiepop', name: 'SomaFM · Indie Pop Rock', url: 'https://ice1.somafm.com/indiepop-128-mp3', tags: ['indie', 'pop', 'rock'], country: 'us' },
  { id: 'somafm-bootliquor', name: 'SomaFM · Boot Liquor', url: 'https://ice1.somafm.com/bootliquor-128-mp3', tags: ['country', 'americana'], country: 'us' },
  { id: 'somafm-sonicuniverse', name: 'SomaFM · Sonic Universe', url: 'https://ice1.somafm.com/sonicuniverse-128-mp3', tags: ['jazz', 'avant-garde'], country: 'us' },
  { id: 'somafm-missioncontrol', name: 'SomaFM · Mission Control', url: 'https://ice1.somafm.com/missioncontrol-128-mp3', tags: ['ambient', 'nasa'], country: 'us' },
  { id: 'somafm-poptron', name: 'SomaFM · Poptron', url: 'https://ice1.somafm.com/poptron-128-mp3', tags: ['pop', 'rock'], country: 'us' },
  { id: 'somafm-defcon', name: 'SomaFM · DEF CON Radio', url: 'https://ice1.somafm.com/defcon-128-mp3', tags: ['électronique', 'techno'], country: 'us' },
  { id: 'somafm-metaldetector', name: 'SomaFM · Metal Detector', url: 'https://ice1.somafm.com/metaldetector-128-mp3', tags: ['metal'], country: 'us' },
  { id: 'somafm-thetrip', name: 'SomaFM · The Trip', url: 'https://ice1.somafm.com/thetrip-128-mp3', tags: ['house', 'techno'], country: 'us' },
  { id: 'somafm-suburbofgonzo', name: 'SomaFM · Suburbs of Gonzo', url: 'https://ice1.somafm.com/suburbofgonzo-128-mp3', tags: ['rock', 'alternatif'], country: 'us' },
  { id: 'somafm-folkfwd', name: 'SomaFM · Folk Forward', url: 'https://ice1.somafm.com/folkfwd-128-mp3', tags: ['folk'], country: 'us' },
  { id: 'somafm-beatblender', name: 'SomaFM · Beat Blender', url: 'https://ice1.somafm.com/beatblender-128-mp3', tags: ['house', 'dance'], country: 'us' },
  { id: 'somafm-cliqhop', name: 'SomaFM · cliqhop idm', url: 'https://ice1.somafm.com/cliqhop-128-mp3', tags: ['idm', 'électronique'], country: 'us' },
  { id: 'somafm-fluid', name: 'SomaFM · Fluid', url: 'https://ice1.somafm.com/fluid-128-mp3', tags: ['électronique', 'downtempo'], country: 'us' },
  { id: 'somafm-u80s', name: 'SomaFM · Underground 80s', url: 'https://ice1.somafm.com/u80s-128-mp3', tags: ['années 80', 'new wave'], country: 'us' },

  // --- Radio France ---
  { id: 'rf-fip', name: 'FIP', url: 'https://icecast.radiofrance.fr/fip-midfi.mp3', tags: ['éclectique', 'musique'], country: 'fr' },
  { id: 'rf-fipjazz', name: 'FIP Jazz', url: 'https://icecast.radiofrance.fr/fipjazz-midfi.mp3', tags: ['jazz'], country: 'fr' },
  { id: 'rf-fiprock', name: 'FIP Rock', url: 'https://icecast.radiofrance.fr/fiprock-midfi.mp3', tags: ['rock'], country: 'fr' },
  { id: 'rf-fipgroove', name: 'FIP Groove', url: 'https://icecast.radiofrance.fr/fipgroove-midfi.mp3', tags: ['groove', 'funk'], country: 'fr' },
  { id: 'rf-fippop', name: 'FIP Pop', url: 'https://icecast.radiofrance.fr/fippop-midfi.mp3', tags: ['pop'], country: 'fr' },
  { id: 'rf-fipelectro', name: 'FIP Électro', url: 'https://icecast.radiofrance.fr/fipelectro-midfi.mp3', tags: ['électronique'], country: 'fr' },
  { id: 'rf-fipworld', name: 'FIP World', url: 'https://icecast.radiofrance.fr/fipworld-midfi.mp3', tags: ['world', 'du monde'], country: 'fr' },
  { id: 'rf-franceinfo', name: 'franceinfo', url: 'https://icecast.radiofrance.fr/franceinfo-midfi.mp3', tags: ['info', 'talk'], country: 'fr' },
  { id: 'rf-franceculture', name: 'France Culture', url: 'https://icecast.radiofrance.fr/franceculture-midfi.mp3', tags: ['talk', 'culture'], country: 'fr' },
  { id: 'rf-francemusique', name: 'France Musique', url: 'https://icecast.radiofrance.fr/francemusique-midfi.mp3', tags: ['classique', 'jazz'], country: 'fr' },
  { id: 'rf-mouv', name: "Mouv'", url: 'https://icecast.radiofrance.fr/mouv-midfi.mp3', tags: ['hip-hop', 'rap', 'urbain'], country: 'fr' },
];
