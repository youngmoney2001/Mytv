import { useMemo, useState } from 'react';
import {
  FaDownload, FaMusic, FaPause, FaPlay, FaPlus, FaTrash,
} from 'react-icons/fa';
import type { Radio } from '../types';
import { RADIOS } from '../data/radios';
import { useStore } from '../lib/store';
import { downloadFile } from '../lib/download';
import { flag, uid } from '../lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function Music() {
  const { play, player, radios, addRadio, removeRadio, addDownload, notify } = useStore();
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [radioUrl, setRadioUrl] = useState('');
  const [audioName, setAudioName] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const allRadios = useMemo(() => [...RADIOS, ...radios], [radios]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return allRadios;
    return allRadios.filter((radio) => `${radio.name} ${radio.tags.join(' ')}`.toLowerCase().includes(needle));
  }, [allRadios, query]);

  const playRadio = (radio: Radio) => play({ url: radio.url, title: radio.name, type: 'audio', downloadName: radio.name });

  const submitRadio = () => {
    if (!name.trim() || !/^https?:\/\//i.test(radioUrl.trim())) {
      notify('Donne un nom et une URL HTTP(S) valide pour la radio.');
      return;
    }
    addRadio({ id: uid(), name: name.trim(), url: radioUrl.trim(), tags: ['personnelle'], country: '' });
    setName('');
    setRadioUrl('');
    notify('Radio ajoutée à ta bibliothèque.');
  };

  const downloadAudio = async () => {
    if (!audioUrl.trim() || !/^https?:\/\//i.test(audioUrl.trim())) {
      notify('Colle l’URL directe d’un fichier audio (MP4/M4A…).');
      return;
    }
    setBusy(true);
    const result = await downloadFile(audioUrl.trim(), audioName.trim() || 'musique');
    setBusy(false);
    if (result === 'ok' || result === 'opened') {
      addDownload({ title: audioName.trim() || 'Musique', url: audioUrl.trim(), poster: null, type: 'audio', size: null, status: result === 'ok' ? 'ready' : 'opened' });
      notify(result === 'ok' ? 'Téléchargement audio lancé.' : 'Le fichier audio s’ouvre dans un onglet.');
    } else if (result === 'failed') {
      notify('Impossible de télécharger ce fichier audio.');
    }
  };

  return (
    <div className="page music-page">
      <div className="page-heading">
        <div><div className="eyebrow">AUDIO</div><h1 className="page-title">Musique</h1><p className="page-sub">Tes radios et tes fichiers audio, dans un seul espace.</p></div>
      </div>

      <div className="catalog-filter"><Input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filtrer par style ou par radio…" /></div>

      <div className="radio-grid">
        {filtered.map((radio) => {
          const playing = player?.type === 'audio' && player.url === radio.url;
          const custom = radios.some((item) => item.id === radio.id);
          return (
            <Card key={radio.id} className={`radio-card shadow-none ${playing ? 'playing' : ''}`} onClick={() => playRadio(radio)} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter') playRadio(radio); }}>
              <div className="radio-disc">{playing ? <span className="eq"><i /><i /><i /></span> : <FaMusic />}</div>
              <div className="radio-card-body">
                <div className="radio-name">{radio.name}</div>
                <div className="radio-tags">{flag(radio.country ?? '') ? <span className="country-code">{flag(radio.country ?? '')}</span> : null} {radio.tags.join(' · ')}</div>
              </div>
              {custom ? <Button type="button" variant="ghost" size="icon" className="icon-button" onClick={(event) => { event.stopPropagation(); removeRadio(radio.id); }} aria-label="Retirer la radio"><FaTrash /></Button> : null}
              <span className="radio-action">{playing ? <FaPause /> : <FaPlay />}</span>
            </Card>
          );
        })}
      </div>
      {!filtered.length ? <div className="empty-list">Aucune radio ne correspond à cette recherche.</div> : null}

      <div className="settings-grid music-settings">
        <Card className="card-box shadow-none">
          <h3><FaPlus className="title-icon" /> Ajouter ma radio</h3>
          <p className="hint">Utilise l’URL directe d’un flux MP3/HLS compatible avec ton navigateur.</p>
          <div className="field"><Label htmlFor="radio-name">Nom</Label><Input id="radio-name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ma radio" /></div>
          <div className="field"><Label htmlFor="radio-url">URL du flux</Label><Input id="radio-url" className="input" value={radioUrl} onChange={(event) => setRadioUrl(event.target.value)} placeholder="https://exemple.com/radio.mp3" /></div>
          <Button type="button" variant="default" size="sm" className="btn btn-primary btn-sm" onClick={submitRadio}><FaPlus /> Ajouter la radio</Button>
        </Card>

        <Card className="card-box shadow-none">
          <h3><FaDownload className="title-icon" /> Télécharger un fichier audio</h3>
          <p className="hint">Colle le lien direct d’un MP3/M4A. Le téléchargement dépend des autorisations CORS du serveur.</p>
          <div className="field"><Label htmlFor="audio-name">Titre</Label><Input id="audio-name" className="input" value={audioName} onChange={(event) => setAudioName(event.target.value)} placeholder="Ma musique" /></div>
          <div className="field"><Label htmlFor="audio-url">URL du fichier</Label><Input id="audio-url" className="input" value={audioUrl} onChange={(event) => setAudioUrl(event.target.value)} placeholder="https://exemple.com/musique.mp3" /></div>
          <Button type="button" variant="default" size="sm" className="btn btn-primary btn-sm" onClick={downloadAudio} disabled={busy}><FaDownload /> {busy ? 'Téléchargement…' : 'Télécharger'}</Button>
        </Card>
      </div>
    </div>
  );
}
