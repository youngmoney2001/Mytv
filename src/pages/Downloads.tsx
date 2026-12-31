import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  FaDownload, FaFilm, FaMusic, FaTrash,
} from 'react-icons/fa';
import type { DownloadItem } from '../types';
import { useStore } from '../lib/store';
import { downloadFile } from '../lib/download';
import { isHls } from '../lib/utils';
import { EmptyState } from '../components/Cards';

const STATUS: Record<DownloadItem['status'], string> = {
  ready: 'Fichier enregistré ou téléchargement lancé',
  opened: 'Ouvert dans un onglet',
  failed: 'Échec',
};

export function Downloads() {
  const { downloads, removeDownload, clearDownloads, notify } = useStore();

  const downloadAgain = async (item: DownloadItem) => {
    if (isHls(item.url)) {
      notify('Ce lien est un flux HLS : utilise yt-dlp ou FFmpeg pour l’enregistrer.');
      return;
    }
    const result = await downloadFile(item.url, item.title);
    if (result === 'ok') notify('Téléchargement relancé.');
    else if (result === 'opened') notify('Le fichier s’ouvre dans un onglet.');
    else if (result === 'failed') notify('Échec du téléchargement.');
  };

  return (
    <div className="page downloads-page">
      <div className="page-heading">
        <div><div className="eyebrow">MON ESPACE</div><h1 className="page-title">Téléchargements</h1><p className="page-sub">Tes liens de films, épisodes et fichiers audio conservés dans ce navigateur.</p></div>
        {downloads.length ? <Button type="button" variant="secondary" size="sm" className="btn btn-secondary btn-sm" onClick={clearDownloads}><FaTrash /> Vider la liste</Button> : null}
      </div>

      {downloads.length ? <div className="results-meta"><span>{downloads.length} élément{downloads.length > 1 ? 's' : ''}</span></div> : null}

      {downloads.length ? downloads.map((item) => (
        <Card className="download-item shadow-none" key={item.id}>
          {item.poster ? <img className="download-thumb" src={item.poster} alt="" /> : <div className="download-thumb download-thumb-icon">{item.type === 'audio' ? <FaMusic /> : <FaFilm />}</div>}
          <div className="download-item-main">
            <div className="download-title">{item.title}</div>
            <div className="download-meta">{new Date(item.addedAt).toLocaleString('fr-FR')} · {STATUS[item.status] ?? item.status}</div>
            <div className="download-meta download-url">{item.url}</div>
          </div>
          <span className="result-count">{item.type === 'audio' ? 'Audio' : item.type === 'live' ? 'Live' : item.type === 'tv' ? 'Série' : 'Film'}</span>
          <Button type="button" variant="ghost" size="icon" className="icon-button" onClick={() => downloadAgain(item)} title="Télécharger à nouveau" aria-label="Télécharger à nouveau"><FaDownload /></Button>
          <Button type="button" variant="ghost" size="icon" className="icon-button danger-icon" onClick={() => removeDownload(item.id)} title="Retirer" aria-label="Retirer"><FaTrash /></Button>
        </Card>
      )) : (
        <EmptyState icon={<FaDownload />} title="Aucun téléchargement pour le moment" hint="Ouvre un film, un épisode ou un fichier audio depuis ta source, puis clique sur Télécharger." />
      )}

      <div className="disclaimer"><b>Comment ça marche ?</b> Les fichiers MP4/MP3 directs sont téléchargés lorsque le serveur autorise l’accès depuis ton navigateur. Les flux HLS en direct ne sont pas enregistrés par cette interface.</div>
    </div>
  );
}
