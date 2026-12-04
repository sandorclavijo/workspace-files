import { useEffect, useRef, useState } from 'react';
import { IMAGE_EXTENSIONS, type FileSystemEntry } from '../../shared/types';
import { EntryIcon } from './EntryIcon';

export function EntryThumbnail({ entry }: { entry: FileSystemEntry }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const isImage = entry.kind === 'file' && IMAGE_EXTENSIONS.includes(entry.extension);

  useEffect(() => {
    setDataUrl(null);
    setLoading(false);
    if (!isImage || !containerRef.current) return;

    let cancelled = false;
    let started = false;
    const element = containerRef.current;
    const load = () => {
      if (started || cancelled) return;
      started = true;
      setLoading(true);
      void window.electronAPI.getThumbnail(entry.path)
        .then((result) => {
          if (!cancelled) setDataUrl(result);
        })
        .catch(() => {
          if (!cancelled) setDataUrl(null);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    const observer = new IntersectionObserver((observations) => {
      if (observations.some((observation) => observation.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: '240px' });
    observer.observe(element);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [entry.path, entry.modified, isImage]);

  if (!isImage) {
    return (
      <div className="file-tile-thumbnail" ref={containerRef}>
        <EntryIcon kind={entry.kind} extension={entry.extension} size={48} />
      </div>
    );
  }

  if (dataUrl) {
    return (
      <div className="file-tile-thumbnail" ref={containerRef}>
        <img
          data-testid="entry-thumbnail"
          src={dataUrl}
          alt=""
          draggable={false}
          onError={() => setDataUrl(null)}
        />
      </div>
    );
  }

  return (
    <div className={`file-tile-thumbnail ${loading ? 'is-loading' : ''}`} ref={containerRef}>
      {!loading && <EntryIcon kind={entry.kind} extension={entry.extension} size={48} />}
    </div>
  );
}
