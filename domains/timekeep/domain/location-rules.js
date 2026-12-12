/**
 * Quy tắc tọa độ GPS và liên kết Google Maps cho Check-in / Check-out.
 * Thuần - không express, pg, telegraf.
 */

export function buildGoogleMapsUrl(latitude, longitude) {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function parseGpsCoordinates(latRaw, lngRaw, accuracyRaw = null) {
    if (latRaw === undefined || latRaw === null || latRaw === '' || lngRaw === undefined || lngRaw === null || lngRaw === '') {
        return { valid: false };
    }
    const latitude = Number(latRaw);
    const longitude = Number(lngRaw);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return { valid: false };
    }
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        return { valid: false };
    }
    if (latitude === 0 && longitude === 0) {
        return { valid: false };
    }
    const accNum = accuracyRaw !== undefined && accuracyRaw !== null && accuracyRaw !== '' ? Number(accuracyRaw) : null;
    const accuracy = Number.isFinite(accNum) && accNum >= 0 ? accNum : null;
    return {
        valid: true,
        latitude,
        longitude,
        accuracy,
        googleMapsUrl: buildGoogleMapsUrl(latitude, longitude)
    };
}

export function formatLocationLineHtml(location, label = 'Vị trí') {
    if (!location?.googleMapsUrl) return '';
    const coords = `${Number(location.latitude).toFixed(5)}, ${Number(location.longitude).toFixed(5)}`;
    const accText = Number.isFinite(location.accuracy) ? ` (±${Math.round(location.accuracy)}m)` : '';
    return `\n<b>${label}:</b> <a href="${location.googleMapsUrl}">Xem Google Maps</a> (${coords}${accText})`;
}
