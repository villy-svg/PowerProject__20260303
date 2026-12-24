// Shared distance-from-hub threshold & Haversine utilities for receipts and Excel exports.

export const LARGE_DISTANCE_THRESHOLD_M = 1000;
const EARTH_RADIUS_M = 6371000.0;

export function isLargeDistance(distanceM) {
  return typeof distanceM === 'number' && Number.isFinite(distanceM) && distanceM > LARGE_DISTANCE_THRESHOLD_M;
}

export function parseSessionLogs(raw) {
  if (!raw) return [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw : [];
}

// Safely extracts numeric { lat, lng }; ignores admin force-checkout notes or invalid values.
export function extractGeoCoords(geo) {
  if (!geo) return null;
  let obj = geo;
  if (typeof geo === 'string') {
    try { obj = JSON.parse(geo); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object') return null;
  const { lat: rawLat, lng: rawLng } = obj;
  if (rawLat === null || rawLat === undefined || rawLat === '' || rawLng === null || rawLng === undefined || rawLng === '') {
    return null;
  }
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  return { lat, lng };
}

export function formatGeoCoords(geo) {
  const c = extractGeoCoords(geo);
  return c ? `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}` : '';
}

// Pure Haversine distance in rounded metres, matching PostgreSQL public.fn_haversine_m.
export function calculateHaversineMeters(lat1, lng1, lat2, lng2) {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
  const [nLat1, nLng1, nLat2, nLng2] = [Number(lat1), Number(lng1), Number(lat2), Number(lng2)];
  if (![nLat1, nLng1, nLat2, nLng2].every(Number.isFinite)) return null;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(nLat2 - nLat1);
  const dLng = toRad(nLng2 - nLng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(nLat1)) * Math.cos(toRad(nLat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(EARTH_RADIUS_M * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a)))));
}

/**
 * Extracts all geolocated Log In / Log Out events for a record and computes Haversine
 * distances against each session's attendance hub (falling back to primary hub).
 * Computing from preserved login/logout geolocations recovers accurate login distances
 * even though rpc_employee_checkout overwrites the single `distance_from_hub_m` key.
 */
export function extractAttendanceGeoEvents(record, employee, hubMap) {
  const events = [];
  if (!record) return { events, firstLoginEvent: null, lastLogoutEvent: null };

  const resolveHub = (hubId) => {
    if (hubMap instanceof Map) {
      if (hubId && hubMap.has(String(hubId))) return hubMap.get(String(hubId));
      const primaryId = employee?.hub_id || employee?.hubs?.id;
      if (primaryId && hubMap.has(String(primaryId))) return hubMap.get(String(primaryId));
    }
    return employee?.hubs || null;
  };

  const pushEvent = (eventType, geo, timestamp, hub) => {
    const coords = extractGeoCoords(geo);
    if (!coords) return;
    const hubCoords = extractGeoCoords(hub);
    events.push({
      eventType,
      hubLabel: hub?.hub_code || hub?.name || '',
      coords,
      coordsFormatted: formatGeoCoords(coords),
      distanceM: hubCoords ? calculateHaversineMeters(coords.lat, coords.lng, hubCoords.lat, hubCoords.lng) : null,
      timestamp: timestamp || null,
    });
  };

  const sessions = parseSessionLogs(record.session_logs_data);
  if (sessions.length > 0) {
    sessions.forEach((s) => {
      const hub = resolveHub(s?.hub_id);
      pushEvent('Log In', s?.login_geolocation, s?.login_time || record?.first_login_time, hub);
      pushEvent('Log Out', s?.logout_geolocation, s?.logout_time || record?.logout_time, hub);
    });
  } else {
    const hub = resolveHub(record?.hub_id);
    pushEvent('Log In', record?.login_geolocation, record?.first_login_time, hub);
    pushEvent('Log Out', record?.logout_geolocation, record?.logout_time, hub);
  }

  const firstLoginEvent = events.find((e) => e.eventType === 'Log In') || null;
  const lastLogoutEvent = [...events].reverse().find((e) => e.eventType === 'Log Out') || null;
  return { events, firstLoginEvent, lastLogoutEvent };
}
