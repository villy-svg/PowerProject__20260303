import { useState, useEffect } from 'react';
import { billingMeterReadingsService } from '../../../services/billing/billingMeterReadingsService';

const getLinkCacheKey = (link, fallbackKey = '') =>
  link ? link.path || link.url || fallbackKey : '';

/**
 * Lazily resolves and caches signed photo URLs for Hot-Cold meter photo links.
 * Caches null and error outcomes per key so offline mode or broken links never loop,
 * and derives `loading` directly from cache presence to avoid synchronous effect setState.
 */
export const useSignedMeterPhoto = (link = null, fallbackKey = '') => {
  const [cache, setCache] = useState({});

  const key = getLinkCacheKey(link, fallbackKey);
  const cachedEntry = key ? cache[key] : undefined;
  const isCached = cachedEntry !== undefined;

  useEffect(() => {
    if (!link || !key || isCached) return undefined;

    let cancelled = false;

    billingMeterReadingsService
      .resolvePhotoUrl(link)
      .then((resolvedUrl) => {
        if (cancelled) return;
        setCache((prev) =>
          Object.prototype.hasOwnProperty.call(prev, key)
            ? prev
            : { ...prev, [key]: { url: resolvedUrl ?? null, error: '' } }
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setCache((prev) =>
          Object.prototype.hasOwnProperty.call(prev, key)
            ? prev
            : { ...prev, [key]: { url: null, error: err?.message || 'Unable to load meter photo' } }
        );
      });

    return () => {
      cancelled = true;
    };
  }, [link, key, isCached]);

  return {
    url: cachedEntry?.url ?? null,
    loading: Boolean(link && key && !isCached),
    error: cachedEntry?.error || '',
  };
};
