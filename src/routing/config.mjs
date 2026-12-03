// Adapted from the user's map-tool. All providers run on the LMS server.
export const config = {
  osrm: {
    baseUrl: (process.env.ROUTING_OSRM_URL || 'https://router.project-osrm.org').replace(
      /\/+$/,
      '',
    ),
    profile: 'driving',
    timeoutMs: 8000,
  },
  als: { baseUrl: 'https://www.als.gov.hk' },
  nominatim: {
    baseUrl: 'https://nominatim.openstreetmap.org',
    userAgent: 'Parcel-LMS/0.1 local-student-prototype',
    minIntervalMs: 1100,
  },
  geocoderChain: ['als', 'nominatim'],
  limits: { maxStops: 10, exactOptimizeMaxStops: 12, geocodeResultLimit: 5 },
  cache: { geocodeTtlMs: 86400000, routeTtlMs: 3600000 },
  version: 'parcel-preview-1',
};
