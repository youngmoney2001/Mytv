import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { FaDownload, FaExternalLinkAlt, FaPlay, FaTimes, FaExclamationTriangle } from 'react-icons/fa';
import { useStore } from '../lib/store';
import { isHls } from '../lib/utils';
import { isTunnelActive, tunnelUrl } from '../lib/tunnel';
import { hlsOptions } from '../lib/tunnelLoader';
import { downloadFile, safeFilename } from '../lib/download';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

export function PlayerDialog() {
  const { player, closePlayer, notify, tunnelRunning } = useStore();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'loading' | 'playing' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [embedAttempt, setEmbedAttempt] = useState(0);
  const url = player?.url;
  const embedUrl = player?.embedUrl;

  useEffect(() => {
    setEmbedAttempt(0);
  }, [embedUrl]);

  useEffect(() => {
    if (!url || embedUrl) return;
    const video = videoRef.current;
    if (!video) return;
    let hls: Hls | null = null;
    let cancelled = false;
    setState('loading');
    setMessage('');

    if (isHls(url) && Hls.isSupported()) {
      // Tunnel actif : manifestes, clés et segments passent par le compagnon
      // (donc par WireGuard) au lieu du réseau du navigateur.
      hls = new Hls(hlsOptions());
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        video.play().catch(() => undefined);
        setState('playing');
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cancelled || !data.fatal) return;
        setState('error');
        setMessage(data.type === Hls.ErrorTypes.NETWORK_ERROR
          ? 'Flux introuvable ou expiré (erreur réseau).'
          : data.type === Hls.ErrorTypes.MEDIA_ERROR
            ? 'Flux corrompu ou format non pris en charge.'
            : 'Le serveur a refusé la lecture.');
        hls?.destroy();
      });
    } else {
      video.src = isTunnelActive() ? tunnelUrl(url) : url;
      const onReady = () => {
        if (cancelled) return;
        setState('playing');
        video.play().catch(() => undefined);
      };
      const onError = () => {
        if (cancelled) return;
        setState('error');
        setMessage('Impossible de lire ce flux (lien mort ou protocole non supporté).');
      };
      video.addEventListener('loadeddata', onReady, { once: true });
      video.addEventListener('error', onError, { once: true });
    }

    return () => {
      cancelled = true;
      if (hls) hls.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, embedUrl, tunnelRunning]);

  if (!player || player.type === 'audio') return null;

  const handleDownload = async () => {
    if (isHls(player.url)) {
      notify('Flux HLS : utilise un outil dédié (yt-dlp, FFmpeg) pour l’enregistrer.');
      return;
    }
    setBusy(true);
    const result = await downloadFile(player.url, safeFilename(player.downloadName ?? player.title));
    setBusy(false);
    if (result === 'ok') notify('Téléchargement lancé.');
    else if (result === 'opened') notify('Le flux s’ouvre dans un nouvel onglet : utilise le menu du navigateur pour l’enregistrer.');
    else notify('Échec du téléchargement.');
  };

  if (embedUrl) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) closePlayer(); }}>
        <DialogContent
          className="modal player-modal !z-[110] !gap-0 !p-0"
          overlayClassName="z-[110]"
          showCloseButton={false}
        >
          <div className="modal-head">
            <DialogTitle className="modal-title">{player.title}</DialogTitle>
            <DialogDescription className="sr-only">Lecteur externe pour {player.title}</DialogDescription>
            <Badge variant="outline" className="source-tag">Lecteur externe</Badge>
            {player.isLive ? <span className="live-label"><span className="live-dot" />Direct</span> : null}
            <Button asChild variant="secondary" size="sm" className="btn btn-secondary btn-sm">
              <a href={embedUrl} target="_blank" rel="noopener noreferrer" title="Ouvrir le lecteur externe dans un nouvel onglet"><FaExternalLinkAlt /> Onglet</a>
            </Button>
            <Button type="button" variant="secondary" size="sm" className="btn btn-secondary btn-sm" onClick={() => setEmbedAttempt((value) => value + 1)} title="Recharger le lecteur après avoir fermé la publicité"><FaPlay /> Réessayer</Button>
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="icon" className="icon-button" aria-label="Fermer"><FaTimes /></Button>
            </DialogClose>
          </div>
          <div className="modal-body">
            <div className="player-shell fluxora-player-shell">
              {/* La documentation Fluxora déconseille sandbox : il peut bloquer la lecture. */}
              <iframe
                key={`${embedUrl}:${embedAttempt}`}
                src={embedUrl}
                title={`Lecteur externe · ${player.title}`}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
              />
            </div>
            <div className="player-bar">
              <span className="player-status">Lecture du lecteur externe</span>
              <span className="hint player-url">Lecture inline dans Yazzy TV. Si le lecteur ne démarre pas, ferme la pub puis clique Réessayer ou Onglet pour ouvrir le lecteur externe dans un nouvel onglet.</span>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) closePlayer(); }}>
      <DialogContent
        className="modal player-modal !z-[110] !gap-0 !p-0"
        overlayClassName="z-[110]"
        showCloseButton={false}
      >
        <div className="modal-head">
          <DialogTitle className="modal-title">{player.title}</DialogTitle>
          <DialogDescription className="sr-only">Lecteur pour {player.title}</DialogDescription>
          {player.isLive ? <span className="live-label"><span className="live-dot" />Direct</span> : null}
          {tunnelRunning && isTunnelActive() ? <span className="tunnel-badge">Tunnel US</span> : null}
          {!player.isLive ? <Button type="button" variant="secondary" size="sm" className="btn btn-secondary btn-sm" onClick={handleDownload} disabled={busy}><FaDownload /> {busy ? '…' : 'Télécharger'}</Button> : null}
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon" className="icon-button" aria-label="Fermer"><FaTimes /></Button>
          </DialogClose>
        </div>
        <div className="modal-body">
          <div className="player-shell">
            <video ref={videoRef} controls autoPlay playsInline />
            {state === 'loading' ? <div className="player-empty"><div><div className="spinner" /><span>Connexion au flux…</span></div></div> : null}
            {state === 'error' ? <div className="player-empty"><div><FaExclamationTriangle className="player-error-icon" /><div className="player-status err">{message || 'Lecture impossible.'}</div></div></div> : null}
          </div>
          <div className="player-bar">
            <span className={`player-status ${state === 'error' ? 'err' : ''}`}>{state === 'playing' ? 'Lecture en cours' : state === 'loading' ? 'Chargement…' : 'Hors ligne'}</span>
            <span className="hint player-url">{player.url}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
