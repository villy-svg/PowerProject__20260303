export const UNASSIGNED_PARTNER_VALUE = '__unassigned__';
export const UNASSIGNED_HUB_VALUE = '__unassigned__';

/**
 * Concise single-pass grouping helper for By Hub / By Partner accordion views in HubMetersSetup.
 */
export const buildMeterGroups = (list = [], mode = 'all') => {
  if (mode === 'all') return [];
  const isHub = mode === 'by_hub';
  const map = new Map();

  list.forEach((m) => {
    const id = isHub ? m.hub_id : m.default_tentative_partner_id;
    const key = id || (isHub ? UNASSIGNED_HUB_VALUE : UNASSIGNED_PARTNER_VALUE);
    if (!map.has(key)) {
      map.set(key, {
        key,
        badge: isHub ? (m.hub?.hub_code || (id ? 'HUB' : 'SPARE')) : (m.default_partner?.partner_code || ''),
        name: isHub
          ? (m.hub?.name || (id ? 'Unknown Hub' : 'Unassigned / Spare Pool'))
          : (m.default_partner?.partner_name || 'Unassigned Partner'),
        isUnassigned: !id,
        meters: [],
        relatedIds: new Set(),
        unassignedCount: 0,
      });
    }
    const g = map.get(key);
    g.meters.push(m);
    const relId = isHub ? m.default_tentative_partner_id : m.hub_id;
    if (relId) g.relatedIds.add(relId);
    else g.unassignedCount += 1;
  });

  return Array.from(map.values())
    .map((g) => {
      const n = g.relatedIds.size;
      const metaText = isHub
        ? [n > 0 && `${n} partner${n === 1 ? '' : 's'}`, g.unassignedCount > 0 && `${g.unassignedCount} unassigned`]
            .filter(Boolean)
            .join(' · ') || 'No partners assigned'
        : (n > 0 ? `${n} hub${n === 1 ? '' : 's'}` : 'Spare pool');
      return {
        key: g.key,
        badge: g.badge,
        name: g.name,
        isUnassigned: g.isUnassigned,
        meters: g.meters,
        metaText,
      };
    })
    .sort((a, b) =>
      a.isUnassigned !== b.isUnassigned
        ? (a.isUnassigned ? 1 : -1)
        : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    );
};
