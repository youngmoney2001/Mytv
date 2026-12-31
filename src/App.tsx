import { lazy, Suspense, useState } from 'react';
import { Layout, type PageId } from './components/Layout';
import { useStore } from './lib/store';

const Home = lazy(() => import('./pages/Home').then((module) => ({ default: module.Home })));
const LiveTv = lazy(() => import('./pages/LiveTv').then((module) => ({ default: module.LiveTv })));
const Sport = lazy(() => import('./pages/Sport').then((module) => ({ default: module.Sport })));
const MediaCatalog = lazy(() => import('./pages/MediaCatalog').then((module) => ({ default: module.MediaCatalog })));
const Music = lazy(() => import('./pages/Music').then((module) => ({ default: module.Music })));
const Downloads = lazy(() => import('./pages/Downloads').then((module) => ({ default: module.Downloads })));
const SearchPage = lazy(() => import('./pages/SearchPage').then((module) => ({ default: module.SearchPage })));
const Settings = lazy(() => import('./pages/Settings').then((module) => ({ default: module.Settings })));
const Tunnel = lazy(() => import('./pages/Tunnel').then((module) => ({ default: module.Tunnel })));
const DetailDialog = lazy(() => import('./components/DetailDialog').then((module) => ({ default: module.DetailDialog })));
const PlayerDialog = lazy(() => import('./components/PlayerDialog').then((module) => ({ default: module.PlayerDialog })));

function PageFallback() {
  return <div className="page"><div className="state"><span>Chargement de la page…</span></div></div>;
}

export default function App() {
  const [page, setPage] = useState<PageId>('home');
  const [query, setQuery] = useState('');
  const { detail, player, closeDetail } = useStore();

  const navigate = (next: PageId) => {
    setPage(next);
    closeDetail();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openSearch = () => navigate('search');

  let content;
  switch (page) {
    case 'tv': content = <LiveTv go={navigate} />; break;
    case 'sport': content = <Sport />; break;
    case 'films': content = <MediaCatalog kind="films" go={navigate} />; break;
    case 'series': content = <MediaCatalog kind="series" go={navigate} />; break;
    case 'animes': content = <MediaCatalog kind="animes" go={navigate} />; break;
    case 'music': content = <Music />; break;
    case 'downloads': content = <Downloads />; break;
    case 'search': content = <SearchPage query={query} onQueryChange={setQuery} />; break;
    case 'settings': content = <Settings go={navigate} />; break;
    case 'tunnel': content = <Tunnel go={navigate} />; break;
    default: content = <Home go={navigate} />;
  }

  return (
    <>
      <Layout page={page} setPage={navigate} query={query} onQueryChange={setQuery} onSearch={openSearch}>
        <Suspense fallback={<PageFallback />}>{content}</Suspense>
      </Layout>
      {detail ? <Suspense fallback={null}><DetailDialog item={detail} onClose={closeDetail} /></Suspense> : null}
      {player ? <Suspense fallback={null}><PlayerDialog /></Suspense> : null}
    </>
  );
}
