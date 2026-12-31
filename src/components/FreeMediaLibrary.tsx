import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEffect, useState, type FormEvent } from 'react';
import { FaExclamationTriangle, FaInfoCircle, FaPlay, FaSearch } from 'react-icons/fa';
import type { MediaItem, MediaType } from '../types';
import { browseFreeMedia, findFreeMedia } from '../lib/freeMedia';
import { EmptyState, MediaGrid, Spinner } from './Cards';

interface FreeMediaLibraryProps {
  type: MediaType;
  onOpen: (item: MediaItem) => void;
  autoLoad?: boolean;
  title?: string;
}

/** Une bibliothèque réelle de fichiers MP4/WebM, indépendante de TMDB. */
export function FreeMediaLibrary({ type, onOpen, autoLoad = false, title = 'Vidéos libres' }: FreeMediaLibraryProps) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(autoLoad);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError('');
    setItems([]);
    if (!autoLoad) {
      setLoading(false);
      return () => { cancelled = true; };
    }
    setLoading(true);
    browseFreeMedia(type, 12)
      .then((result) => { if (!cancelled) setItems(result); })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Internet Archive injoignable'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [type, autoLoad]);

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    const needle = query.trim();
    setLoading(true);
    setError('');
    try {
      const result = needle ? await findFreeMedia(needle, type) : await browseFreeMedia(type, 12);
      setItems(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Recherche Internet Archive impossible');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="row free-library">
      <div className="row-head free-library-head">
        <div>
          <h2 className="row-title"><FaPlay className="title-icon" /> {title}</h2>
          <p className="free-library-note"><FaInfoCircle /> Internet Archive fournit ici les vidéos libres. Licence libre et fichier MP4/WebM exigés.</p>
        </div>
        <form className="free-library-search" onSubmit={search}>
          <FaSearch />
          <Input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Titre ou mot-clé libre" aria-label="Rechercher une vidéo libre" />
          <Button className="btn btn-secondary btn-sm" type="submit" disabled={loading} variant="secondary" size="sm">Rechercher</Button>
        </form>
      </div>

      {loading ? <Spinner label="Recherche de vidéos libres sur Internet Archive…" /> : null}
      {error ? <div className="banner error"><FaExclamationTriangle /><div>{error}</div></div> : null}
      {!loading && !error && items.length ? <MediaGrid items={items} onOpen={onOpen} /> : null}
      {!loading && !error && !items.length ? (
        <EmptyState icon={<FaPlay />} title={query ? 'Aucune version libre correspondante' : 'Recherche dans Internet Archive'} hint={query ? 'Essaie un titre plus court ou un autre mot-clé. Une version libre peut ne pas être disponible pour ce titre.' : 'Saisis un titre pour trouver une vidéo libre, ou recharge le catalogue si disponible.'} />
      ) : null}
    </section>
  );
}
