// API falsa para E2E: imita /auth/* y /me con rotación estricta de refresh tokens (ADR-010), más actividades,
// bicicletas e importaciones con datos sintéticos (sin coordenadas ni archivos reales). La API real se usará en E2E
// completos (Fase 3). Solo para pruebas: nunca en producción.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.FAKE_API_PORT ?? 3101);
// 32 s → la cookie del BFF dura 2 s (margen de 30 s), para probar la renovación en Proxy sin esperar 15 min.
const ACCESS_TTL = Number(process.env.FAKE_ACCESS_TTL ?? 32);
const OWNER = { email: "propietario@example.com", password: "contraseña-de-prueba" };

const BIKE = {
  id: "b1a1c0de-0000-4000-8000-000000000001",
  name: "Gravel de diario",
  bikeType: "GRAVEL",
  brand: null,
  model: null,
  weightKg: null,
  active: true,
  createdAt: "2026-01-01T12:00:00Z",
};
const SUB_TYPES = ["GRAVEL", "ROAD", "MOUNTAIN_BIKE", "INDOOR", "GRAVEL", "ROAD"];
const ACTIVITY_COUNT = 30;

/** 30 rodadas sintéticas, una cada dos días hacia atrás desde el 8/11/2026; la primera es la más reciente. */
function seedActivities() {
  return Array.from({ length: ACTIVITY_COUNT }, (_, i) => {
    const date = new Date(Date.UTC(2026, 10, 8 - i * 2));
    const subType = SUB_TYPES[i % SUB_TYPES.length];
    const indoor = subType === "INDOOR";
    const distance = indoor ? null : 15_000 + ((i * 7_919) % 75_000);
    const moving = 3_600 + ((i * 611) % 7_200);
    return {
      id: `a0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      title: `Rodada ${ACTIVITY_COUNT - i}`,
      startedAt: `${date.toISOString().slice(0, 10)}T13:00:00Z`,
      localStartDate: date.toISOString().slice(0, 10),
      subType,
      distanceMeters: distance,
      movingTimeSeconds: moving,
      elapsedTimeSeconds: moving + 600,
      elevationGainMeters: indoor ? null : 120 + ((i * 97) % 1_400),
      averageSpeedMps: distance === null ? null : distance / moving,
      bikeId: subType === "GRAVEL" ? BIKE.id : null,
    };
  });
}

/** Sin los campos internos de la API falsa (prefijo _): la web solo debe ver lo que define el contrato. */
function publicSummary(activity) {
  return Object.fromEntries(Object.entries(activity).filter(([key]) => !key.startsWith("_")));
}

function detail(activity) {
  const summary = publicSummary(activity);
  const format = activity._format ?? "FIT";
  return {
    ...summary,
    timeZone: "America/Mexico_City",
    privacy: 0,
    sourceType: format,
    deviceId: null,
    elevationLossMeters: summary.elevationGainMeters,
    maxSpeedMps: summary.averageSpeedMps === null ? null : summary.averageSpeedMps * 1.8,
    averageHeartRateBpm: 142,
    maxHeartRateBpm: 176,
    averagePowerWatts: null,
    maxPowerWatts: null,
    averageCadenceRpm: 84,
    metricsProvenance: { distanceMeters: "DEVICE_REPORTED", movingTimeSeconds: "DERIVED" },
    hasTrack: summary.subType !== "INDOOR",
    streamTypes:
      activity._streamTypes ??
      (summary.subType === "INDOOR"
        ? ["TIME", "HEART_RATE", "CADENCE", "POWER"]
        : ["TIME", "LATITUDE", "LONGITUDE", "ALTITUDE", "DISTANCE", "SPEED", "HEART_RATE", "CADENCE"]),
    lapCount: summary.subType === "INDOOR" ? 1 : 3,
    originalFile: { format, sizeBytes: 182_345, importedAt: "2026-11-10T03:30:00Z" },
  };
}

/**
 * Zigzag sintético (no es un recorrido real) en dos tramos; menos puntos a menor zoom, como la simplificación de la
 * API.
 */
function syntheticTrack(activityId, zoom) {
  const total = 400;
  const step = zoom >= 14 ? 1 : zoom >= 12 ? 4 : 10;
  const points = [];
  for (let i = 0; i < total; i += step) {
    points.push([-100.0 + i * 0.00012 + Math.sin(i / 25) * 0.004, 20.0 + i * 0.00008]);
  }
  const half = Math.floor(points.length / 2);
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return {
    type: "Feature",
    bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
    geometry: { type: "MultiLineString", coordinates: [points.slice(0, half), points.slice(half - 1)] },
    properties: { activityId, pointCount: total, returnedPointCount: points.length, zoom },
  };
}

/** Una hora a 1 Hz siguiendo el zigzag de syntheticTrack; en rodillo, sin GPS ni distancia pero con potencia. */
function syntheticStreams(indoor) {
  const n = 3_600;
  const time = Array.from({ length: n }, (_, i) => i * 1000);
  const heart = time.map((_, i) => 120 + Math.round(30 * Math.sin(i / 600)));
  const cadence = time.map((_, i) => (i % 900 < 30 ? null : 82 + (i % 7)));
  if (indoor) {
    return {
      sampleCount: n,
      streams: { TIME: time, HEART_RATE: heart, CADENCE: cadence, POWER: time.map((_, i) => 180 + (i % 60)) },
    };
  }
  const track = time.map((_, i) => i / 9);
  return {
    sampleCount: n,
    streams: {
      TIME: time,
      LATITUDE: track.map((t) => 20.0 + t * 0.00008),
      LONGITUDE: track.map((t) => -100.0 + t * 0.00012 + Math.sin(t / 25) * 0.004),
      ALTITUDE: time.map((_, i) => 2_000 + 150 * Math.sin(i / 500)),
      DISTANCE: time.map((_, i) => i * 4.17),
      SPEED: time.map((_, i) => 4.17 + Math.sin(i / 120)),
      HEART_RATE: heart,
      CADENCE: cadence,
    },
  };
}

/** Hoy para la API falsa: lunes 9/11/2026 (la semana en curso aún no tiene rodadas). */
const TODAY = "2026-11-09";

function totals(activities, from, to) {
  const inRange = activities.filter((a) => (!from || a.localStartDate >= from) && (!to || a.localStartDate <= to));
  return {
    from,
    to,
    activityCount: inRange.length,
    distanceMeters: inRange.reduce((sum, a) => sum + (a.distanceMeters ?? 0), 0),
    movingTimeSeconds: inRange.reduce((sum, a) => sum + a.movingTimeSeconds, 0),
    elevationGainMeters: inRange.reduce((sum, a) => sum + (a.elevationGainMeters ?? 0), 0),
  };
}

const iso = (date) => date.toISOString().slice(0, 10);
const addDays = (day, n) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));

function dashboard(period) {
  const all = state.activities;
  const today = new Date(`${TODAY}T00:00:00Z`);
  const [y, m] = [today.getUTCFullYear(), today.getUTCMonth()];
  const monthStart = (year, month) => iso(new Date(Date.UTC(year, month, 1)));
  const monthEnd = (year, month) => iso(new Date(Date.UTC(year, month + 1, 0)));
  let current;
  let previous = null;
  if (period === "week") {
    const monday = addDays(TODAY, -((today.getUTCDay() + 6) % 7));
    current = totals(all, monday, addDays(monday, 6));
    previous = totals(all, addDays(monday, -7), addDays(monday, -1));
  } else if (period === "year") {
    current = totals(all, `${y}-01-01`, `${y}-12-31`);
    previous = totals(all, `${y - 1}-01-01`, `${y - 1}-12-31`);
  } else if (period === "all") {
    current = totals(all, null, null);
  } else {
    current = totals(all, monthStart(y, m), monthEnd(y, m));
    previous = totals(all, monthStart(y, m - 1), monthEnd(y, m - 1));
  }
  const monthlyTrend = Array.from({ length: 12 }, (_, i) => {
    const date = new Date(Date.UTC(y, m - 11 + i, 1));
    const month = totals(
      all,
      monthStart(date.getUTCFullYear(), date.getUTCMonth()),
      monthEnd(date.getUTCFullYear(), date.getUTCMonth()),
    );
    return {
      month: iso(date).slice(0, 7),
      activityCount: month.activityCount,
      distanceMeters: month.distanceMeters,
      movingTimeSeconds: month.movingTimeSeconds,
      elevationGainMeters: month.elevationGainMeters,
    };
  });
  const latest = [...all].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
  return {
    period,
    timeZone: "America/Mexico_City",
    current,
    previous,
    monthlyTrend,
    latestActivity: latest ? publicSummary(latest) : null,
  };
}

const LAPS = [1, 2, 3].map((lapNumber) => ({
  lapNumber,
  startedAt: null,
  elapsedTimeSeconds: 1_200,
  timerTimeSeconds: 1_180,
  distanceMeters: 5_000,
  averageSpeedMps: 4.2,
  maxSpeedMps: 7.5,
  averageHeartRateBpm: 130 + lapNumber * 5,
  maxHeartRateBpm: 170,
  averageCadenceRpm: 84,
  averagePowerWatts: null,
  maxPowerWatts: null,
}));

let state;
function reset() {
  state = {
    access: new Map(),
    refresh: new Map(),
    revoked: new Set(),
    refreshCalls: 0,
    logins: 0,
    activities: seedActivities(),
    jobs: new Map(),
    lastUploadBytes: 0,
    bikes: [{ ...BIKE }],
    devices: [],
    timeZone: "America/Mexico_City",
    trackZooms: [],
    heatmapQueries: [],
    cellQueries: [],
    timeseriesQueries: [],
    recordsQueries: [],
    maxHeartRate: null,
    duplicatesExcluded: 0,
    explorationPending: 0,
    accountDeleted: false,
    exportBusy: false,
    deletionForwardedFor: null,
    strava: {
      enabled: true,
      connected: false,
      athleteId: null,
      connectedAt: null,
      importedActivities: 0,
      backfillDone: false,
      lastSyncAt: null,
      lastSyncError: null,
    },
    stravaDeleteRequested: null,
  };
}
reset();

/** ZIP mínimo y válido con un manifest.json, en lugar de una exportación real (ADR-028). */
const EXPORT_ZIP = Buffer.from(
  "UEsDBBQAAAAIADNTbl1zmKu0HgAAABwAAAANAAAAbWFuaWZlc3QuanNvbqtWSssvyk0sUbJSKkvNyS9K1E2tKMgvKtE3VKoFAFBLAQIUAxQAAAAIADNTbl1zmKu0HgAAABwAAAANAAAAAAAAAAAAAACAAQAAAABtYW5pZmVzdC5qc29uUEsFBgAAAAABAAEAOwAAAEkAAAAAAA==",
  "base64",
);

function issue(family) {
  const accessToken = randomUUID();
  const refreshToken = randomUUID();
  state.access.set(accessToken, { family, expiresAt: Date.now() + ACCESS_TTL * 1000 });
  state.refresh.set(refreshToken, { family, used: false });
  return {
    tokenType: "Bearer",
    accessToken,
    accessTokenExpiresIn: ACCESS_TTL,
    refreshToken,
    refreshTokenExpiresIn: 3600,
  };
}

function send(res, status, body, headers = {}) {
  const problem = status >= 400;
  res.writeHead(status, { "Content-Type": problem ? "application/problem+json" : "application/json", ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

const unauthorized = (res, detail) => send(res, 401, { title: "No autenticado", status: 401, detail });

function authorized(req) {
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const session = state.access.get(bearer);
  return Boolean(session && session.expiresAt >= Date.now() && !state.revoked.has(session.family));
}

function listActivities(query) {
  const min = query.get("minDistanceM");
  const max = query.get("maxDistanceM");
  const matches = state.activities.filter(
    (a) =>
      (!query.get("from") || a.localStartDate >= query.get("from")) &&
      (!query.get("to") || a.localStartDate <= query.get("to")) &&
      (!query.get("subType") || a.subType === query.get("subType")) &&
      (!query.get("bikeId") || a.bikeId === query.get("bikeId")) &&
      (min === null || (a.distanceMeters !== null && a.distanceMeters >= Number(min))) &&
      (max === null || (a.distanceMeters !== null && a.distanceMeters <= Number(max))),
  );
  const offset = query.get("cursor") ? Number(Buffer.from(query.get("cursor"), "base64url").toString()) : 0;
  const limit = Number(query.get("limit") ?? 25);
  const items = matches.slice(offset, offset + limit).map(publicSummary);
  const next = offset + limit < matches.length ? Buffer.from(String(offset + limit)).toString("base64url") : null;
  return { items, nextCursor: next };
}

/** El resultado depende del nombre del archivo sintético: así cada E2E elige su escenario. */
function startImport(raw) {
  const text = raw.toString("latin1");
  const name = /filename="([^"]+)"/.exec(text)?.[1] ?? "archivo.fit";
  const bikeId = /name="bikeId"\r\n\r\n([0-9a-f-]{36})/.exec(text)?.[1] ?? null;
  const jobId = randomUUID();
  let result;
  if (name.includes("duplicada")) {
    result = { status: "DUPLICATE", activityId: seedActivities()[0].id };
  } else if (name.includes("rota")) {
    result = { status: "REJECTED", errorCode: "MALFORMED_FILE", errorDetail: "El archivo está dañado." };
  } else {
    const activity = {
      ...seedActivities()[0],
      id: randomUUID(),
      title: `Importada ${name}`,
      bikeId,
      localStartDate: "2026-11-09",
      startedAt: "2026-11-09T13:00:00Z",
    };
    state.activities.unshift(activity);
    const similar = name.includes("parecida");
    result = {
      status: "COMPLETED",
      activityId: activity.id,
      warnings: similar
        ? [
            { code: "GPS_JUMPS", affectedCount: 3 },
            { code: "POSSIBLE_DUPLICATE", affectedCount: 1 },
          ]
        : [],
      possibleDuplicateActivityIds: similar ? [state.activities[1].id] : [],
    };
  }
  state.jobs.set(jobId, { polls: 0, result });
  return jobId;
}

function job(jobId) {
  const entry = state.jobs.get(jobId);
  if (!entry) return null;
  entry.polls++;
  const base = {
    jobId,
    kind: entry.kind ?? "IMPORT",
    activityId: null,
    errorCode: null,
    errorDetail: null,
    warnings: [],
    possibleDuplicateActivityIds: [],
  };
  if (entry.polls < 2) return { ...base, status: "PROCESSING" };
  entry.onComplete?.();
  entry.onComplete = undefined;
  return { ...base, ...entry.result };
}

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const isJson = (req.headers["content-type"] ?? "").includes("application/json");
  const body = isJson && raw.length ? JSON.parse(raw.toString("utf8")) : {};
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const route = `${req.method} ${url.pathname}`;

  if (route === "POST /__reset") return (reset(), send(res, 204));
  if (route === "POST /__empty") return ((state.activities = []), send(res, 204));
  if (route === "POST /__duplicados-omitidos") return ((state.duplicatesExcluded = 2), send(res, 204));
  if (route === "POST /__exploracion-pendiente") return ((state.explorationPending = 3), send(res, 204));
  if (route === "POST /__exportacion-en-curso") return ((state.exportBusy = true), send(res, 204));
  if (route === "POST /__strava-revocado") {
    state.strava = { ...state.strava, lastSyncError: "AUTH_REVOKED" };
    return send(res, 204);
  }
  if (route === "POST /__strava-apagado") return ((state.strava = { ...state.strava, enabled: false }), send(res, 204));
  if (route === "GET /__strava") return send(res, 200, { deleteRequested: state.stravaDeleteRequested });
  if (route === "GET /__strava-autorizar") {
    const web = process.env.FAKE_WEB_ORIGIN ?? "http://localhost:3100";
    res.writeHead(302, {
      Location: `${web}/configuracion/strava/retorno?code=bueno&state=estado-1&scope=read,activity:read_all`,
    });
    return res.end();
  }
  if (route === "POST /__actividad-strava") {
    state.activities[0]._format = "STRAVA";
    return send(res, 204);
  }
  if (route === "POST /__duplicados") {
    // La misma rodada (la más reciente del seed) importada también en GPX (sin FC ni cadencia) y TCX.
    const original = seedActivities()[0];
    const copy = (suffix, format, seconds, streamTypes) => ({
      ...original,
      id: `d0000000-0000-4000-8000-00000000000${suffix === "GPX" ? 1 : 2}`,
      title: `${original.title} (${suffix})`,
      startedAt: new Date(Date.parse(original.startedAt) + seconds * 1000).toISOString(),
      _format: format,
      _streamTypes: streamTypes,
    });
    state.activities.splice(
      1,
      0,
      copy("GPX", "GPX", 20, ["TIME", "LATITUDE", "LONGITUDE", "ALTITUDE", "DISTANCE"]),
      copy("TCX", "TCX", 40, ["TIME", "LATITUDE", "LONGITUDE", "ALTITUDE", "DISTANCE", "HEART_RATE"]),
    );
    return send(res, 204);
  }
  if (route === "GET /__stats") {
    return send(res, 200, {
      refreshCalls: state.refreshCalls,
      logins: state.logins,
      lastUploadBytes: state.lastUploadBytes,
      trackZooms: state.trackZooms,
      heatmapQueries: state.heatmapQueries,
      cellQueries: state.cellQueries,
      timeseriesQueries: state.timeseriesQueries,
      recordsQueries: state.recordsQueries,
      accountDeleted: state.accountDeleted,
      deletionForwardedFor: state.deletionForwardedFor,
    });
  }

  if (route === "POST /api/v1/auth/login") {
    if (body.password === "bloqueado") {
      return send(res, 429, { title: "Demasiados intentos", status: 429 }, { "Retry-After": "90" });
    }
    if (state.accountDeleted || body.email?.toLowerCase() !== OWNER.email || body.password !== OWNER.password) {
      return unauthorized(res, "Correo o contraseña incorrectos.");
    }
    state.logins++;
    return send(res, 200, issue(randomUUID()));
  }
  if (route === "POST /api/v1/auth/refresh") {
    state.refreshCalls++;
    const token = state.refresh.get(body.refreshToken);
    if (!token || state.revoked.has(token.family)) return unauthorized(res, "Sesión no válida.");
    if (token.used) {
      state.revoked.add(token.family); // reutilización: posible robo → se revoca la sesión entera
      return unauthorized(res, "Sesión no válida.");
    }
    token.used = true;
    return send(res, 200, issue(token.family));
  }
  if (route === "POST /api/v1/auth/logout") {
    const token = state.refresh.get(body.refreshToken);
    if (token) state.revoked.add(token.family);
    return send(res, 204);
  }
  if (url.pathname.startsWith("/api/v1/") && !authorized(req)) {
    return unauthorized(res, "Inicia sesión para continuar.");
  }
  if (route === "GET /api/v1/activities") return send(res, 200, listActivities(url.searchParams));
  if (route === "GET /api/v1/dashboard/summary") {
    return send(res, 200, dashboard(url.searchParams.get("period") ?? "month"));
  }
  if (route === "GET /api/v1/bikes") return send(res, 200, { items: state.bikes });
  if (route === "POST /api/v1/bikes") {
    if (!body.name?.trim() || !body.bikeType) return send(res, 400, { title: "Solicitud inválida", status: 400 });
    const bike = {
      id: randomUUID(),
      name: body.name.trim(),
      bikeType: body.bikeType,
      brand: body.brand ?? null,
      model: body.model ?? null,
      weightKg: body.weightKg ?? null,
      active: true,
      createdAt: new Date().toISOString(),
    };
    state.bikes.push(bike);
    return send(res, 201, bike);
  }
  const bikeMatch = /^(PATCH|DELETE) \/api\/v1\/bikes\/([\w-]+)$/.exec(route);
  if (bikeMatch) {
    const bike = state.bikes.find((b) => b.id === bikeMatch[2]);
    if (!bike) return send(res, 404, { title: "No encontrado", status: 404, detail: "La bicicleta no existe." });
    if (bikeMatch[1] === "DELETE") {
      state.bikes = state.bikes.filter((b) => b !== bike);
      state.activities.forEach((a) => a.bikeId === bike.id && (a.bikeId = null)); // ON DELETE SET NULL
      return send(res, 204);
    }
    Object.assign(bike, body);
    return send(res, 200, bike);
  }
  if (route === "GET /api/v1/devices") return send(res, 200, { items: state.devices });
  if (route === "POST /api/v1/devices") {
    const device = {
      id: randomUUID(),
      displayName: body.displayName,
      manufacturer: body.manufacturer ?? null,
      model: body.model ?? null,
      createdAt: new Date().toISOString(),
    };
    state.devices.push(device);
    return send(res, 201, device);
  }
  if (route === "PATCH /api/v1/me/preferences") {
    state.timeZone = body.timeZone ?? state.timeZone;
    state.privacy = body.trackPrivacyMeters ?? state.privacy;
    if (body.maxHeartRateBpm !== undefined)
      state.maxHeartRate = body.maxHeartRateBpm === 0 ? null : body.maxHeartRateBpm;
    return send(res, 200, {
      locale: "es-MX",
      timeZone: state.timeZone,
      distanceUnit: "km",
      elevationUnit: "m",
      trackPrivacyMeters: state.privacy,
      maxHeartRateBpm: state.maxHeartRate,
    });
  }
  const patchMatch = /^PATCH \/api\/v1\/activities\/([\w-]+)$/.exec(route);
  if (patchMatch) {
    const found = state.activities.find((a) => a.id === patchMatch[1]);
    if (!found) return send(res, 404, { title: "No encontrado", status: 404, detail: "La actividad no existe." });
    if (body.bikeId && !state.bikes.some((b) => b.id === body.bikeId)) {
      return send(res, 400, { title: "Solicitud inválida", status: 400, detail: "La bicicleta no existe." });
    }
    if (body.title !== undefined) found.title = body.title;
    if (body.subType !== undefined) found.subType = body.subType;
    if (body.bikeId !== undefined) found.bikeId = body.bikeId;
    return send(res, 200, detail(found));
  }
  if (route === "POST /api/v1/activities/imports") {
    state.lastUploadBytes = raw.length;
    const jobId = startImport(raw);
    return send(res, 202, { jobId, status: "QUEUED", statusUrl: `/api/v1/imports/${jobId}` });
  }
  const jobMatch = /^GET \/api\/v1\/imports\/([\w-]+)$/.exec(route);
  if (jobMatch) {
    const found = job(jobMatch[1]);
    return found ? send(res, 200, found) : send(res, 404, { title: "No encontrado", status: 404 });
  }
  // Mapa de calor (ADR-017): la API falsa no genera teselas (siempre vacías, 204); registra la consulta recibida
  // para comprobar que la web reenvía los filtros. Las teselas reales se prueban en e2e-real.
  if (/^GET \/api\/v1\/geo\/heatmap\/\d+\/\d+\/\d+$/.test(route)) {
    state.heatmapQueries.push(url.searchParams.toString());
    res.writeHead(204, { "Cache-Control": "private, no-cache" });
    return res.end();
  }
  // Celdas de exploración (ADR-018): cuadros sintéticos de ~1 km alrededor de las rodadas sintéticas (20, -100).
  if (route === "GET /api/v1/geo/exploration/summary") {
    return send(res, 200, {
      algorithmVersion: "exploration-cells/1",
      processedActivities: 25,
      pendingActivities: state.explorationPending,
      h3: { resolution: 9, cellCount: 1234, approxAreaKm2: 130.0 },
      metricGrid: { cellSizeMeters: 1000, cellCount: 87, areaKm2: 87 },
    });
  }
  if (route === "GET /api/v1/geo/exploration/largest-square") {
    return send(res, 200, {
      algorithmVersion: "largest-square/1",
      cellSizeMeters: 1000,
      size: 3,
      sideKm: 3,
      bbox: [-100.02, 19.99, -99.99, 20.02],
    });
  }
  if (route === "GET /api/v1/geo/exploration/cells") {
    const grid = url.searchParams.get("grid") ?? "MX1KM";
    state.cellQueries.push(url.searchParams.toString());
    const features = [];
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        const w = -100.03 + c * 0.0095;
        const s = 19.98 + r * 0.009;
        features.push({
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [w, s],
                [w + 0.0095, s],
                [w + 0.0095, s + 0.009],
                [w, s + 0.009],
                [w, s],
              ],
            ],
          },
          properties: { activityCount: 1 + ((c + r) % 5) },
        });
      }
    }
    return send(
      res,
      200,
      { type: "FeatureCollection", grid, truncated: false, features },
      { "Content-Type": "application/geo+json" },
    );
  }
  // Tendencias (ADR-020): suma las rodadas sintéticas por periodo con las mismas reglas que la API real
  // (exterior por omisión); los duplicados omitidos se fijan con /__duplicados-omitidos.
  if (route === "GET /api/v1/analytics/timeseries") {
    const q = url.searchParams;
    const granularity = q.get("granularity") ?? "week";
    state.timeseriesQueries.push(q.toString());
    const includeIndoor = q.get("includeIndoor") === "true";
    const startOf = (iso) => {
      const d = new Date(`${iso}T00:00:00Z`);
      if (granularity === "year") return `${iso.slice(0, 4)}-01-01`;
      if (granularity === "month") return `${iso.slice(0, 7)}-01`;
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      return d.toISOString().slice(0, 10);
    };
    const step = (iso, n = 1) => {
      const d = new Date(`${iso}T00:00:00Z`);
      if (granularity === "year") d.setUTCFullYear(d.getUTCFullYear() + n);
      else if (granularity === "month") d.setUTCMonth(d.getUTCMonth() + n);
      else d.setUTCDate(d.getUTCDate() + 7 * n);
      return d.toISOString().slice(0, 10);
    };
    const to = q.get("to") ?? "2026-11-08";
    const count = granularity === "year" ? 2 : 12;
    const from = q.get("from") ?? step(startOf(to), -(count - 1));
    const buckets = [];
    for (let start = startOf(from); start <= to; start = step(start)) {
      const end = new Date(`${step(start)}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() - 1);
      buckets.push({
        start,
        end: end.toISOString().slice(0, 10),
        activityCount: 0,
        distanceMeters: 0,
        movingTimeSeconds: 0,
        elevationGainMeters: 0,
      });
    }
    const counted = state.activities.filter(
      (a) =>
        (includeIndoor || a.subType !== "INDOOR") &&
        (!q.get("subType") || a.subType === q.get("subType")) &&
        (!q.get("bikeId") || a.bikeId === q.get("bikeId")),
    );
    for (const a of counted) {
      const bucket = buckets.find((b) => b.start === startOf(a.localStartDate));
      if (!bucket) continue;
      bucket.activityCount += 1;
      bucket.distanceMeters += a.distanceMeters ?? 0;
      bucket.movingTimeSeconds += a.movingTimeSeconds;
      bucket.elevationGainMeters += a.elevationGainMeters ?? 0;
    }
    const sum = (key) => buckets.reduce((total, b) => total + b[key], 0);
    const totals = {
      activityCount: sum("activityCount"),
      distanceMeters: sum("distanceMeters"),
      movingTimeSeconds: sum("movingTimeSeconds"),
      elevationGainMeters: sum("elevationGainMeters"),
    };
    return send(res, 200, {
      granularity,
      from: buckets[0].start,
      to,
      includeIndoor,
      duplicatesExcluded: state.duplicatesExcluded,
      distanceSources: { deviceReported: totals.activityCount, derived: 0 },
      totals,
      buckets,
    });
  }
  // Subidas (climbs/1): una subida sintética y su distribución de pendientes en las rodadas con altitud.
  const climbsMatch = /^GET \/api\/v1\/activities\/([\w-]+)\/climbs$/.exec(route);
  if (climbsMatch) {
    const found = state.activities.find((a) => a.id === climbsMatch[1]);
    if (!found) return send(res, 404, { title: "No encontrado", status: 404 });
    const available = found.subType !== "INDOOR";
    const bins = [
      [null, -8],
      [-8, -4],
      [-4, -1],
      [-1, 1],
      [1, 4],
      [4, 8],
      [8, null],
    ];
    return send(res, 200, {
      activityId: found.id,
      algorithmVersion: "climbs/1",
      available,
      climbs: available
        ? [
            {
              startDistanceMeters: 3_200,
              endDistanceMeters: 5_600,
              lengthMeters: 2_400,
              startAltitudeMeters: 2_250,
              endAltitudeMeters: 2_394,
              elevationGainMeters: 144,
              averageGradePercent: 6,
              maxGradePercent: 9.4,
            },
          ]
        : [],
      gradeDistribution: available
        ? bins.map(([fromPercent, toPercent], i) => ({
            fromPercent,
            toPercent,
            distanceMeters: [400, 1_200, 3_000, 9_000, 4_000, 2_000, 400][i],
          }))
        : [],
    });
  }
  // Carga estimada (edwards-trimp/1): 12 semanas sintéticas hasta la del 2 de noviembre; sin FC máxima, 0.
  if (route === "GET /api/v1/analytics/training-load") {
    const max = state.maxHeartRate;
    const weeks = Array.from({ length: 12 }, (_, i) => {
      const start = new Date(Date.UTC(2026, 10, 2 - 7 * (11 - i)));
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 6);
      return {
        start: start.toISOString().slice(0, 10),
        end: end.toISOString().slice(0, 10),
        load: max ? [320, 410, 280, 0, 515, 460, 390, 610, 540, 300, 470, 220][i] : 0,
        activitiesWithHeartRate: i === 3 ? 0 : 3,
        activitiesWithoutHeartRate: i === 11 ? 1 : 0,
      };
    });
    return send(res, 200, {
      method: "edwards-trimp/1",
      estimated: true,
      maxHeartRateBpm: max,
      includeIndoor: url.searchParams.get("includeIndoor") === "true",
      weeks,
    });
  }
  // Zonas cardiacas (hr-zones/1): tiempos sintéticos fijos; sin FC máxima, sin zonas.
  if (route === "GET /api/v1/analytics/heart-rate") {
    const max = state.maxHeartRate;
    const lower = max ? [50, 60, 70, 80, 90].map((p) => Math.round((max * p) / 100)) : [];
    return send(res, 200, {
      algorithmVersion: "hr-zones/1",
      from: url.searchParams.get("from") ?? "2026-08-17",
      to: url.searchParams.get("to") ?? "2026-11-08",
      includeIndoor: url.searchParams.get("includeIndoor") === "true",
      maxHeartRateBpm: max,
      activitiesWithHeartRate: 20,
      activitiesWithoutHeartRate: 2,
      belowZonesSeconds: max ? 1_800 : 0,
      zones: lower.map((from, i) => ({
        zone: i + 1,
        fromBpm: from,
        toBpm: i < 4 ? lower[i + 1] - 1 : null,
        seconds: [7_200, 21_600, 14_400, 5_400, 1_200][i],
      })),
    });
  }
  // Récords y Eddington (ADR-020): calculados sobre las rodadas sintéticas con las mismas reglas que la API real.
  const counted = (q) =>
    state.activities.filter(
      (a) =>
        (q.get("includeIndoor") === "true" || a.subType !== "INDOOR") &&
        (!q.get("subType") || a.subType === q.get("subType")),
    );
  if (route === "GET /api/v1/analytics/records") {
    state.recordsQueries.push(url.searchParams.toString());
    const rides = counted(url.searchParams);
    const best = (kind, value, ok = () => true) => {
      const winner = rides
        .filter((a) => value(a) != null && value(a) > 0 && ok(a))
        .sort((a, b) => value(b) - value(a))[0];
      return (
        winner && {
          kind,
          value: value(winner),
          activityId: winner.id,
          title: winner.title,
          localStartDate: winner.localStartDate,
          source: "DEVICE_REPORTED",
        }
      );
    };
    const records = [
      best("longest_distance", (a) => a.distanceMeters),
      best("most_elevation", (a) => a.elevationGainMeters),
      best("longest_moving_time", (a) => a.movingTimeSeconds),
      best(
        "fastest_average_speed",
        (a) => a.averageSpeedMps,
        (a) => a.distanceMeters >= 10_000 && a.movingTimeSeconds >= 1_200,
      ),
    ].filter(Boolean);
    const top = rides.filter((a) => a.distanceMeters).sort((a, b) => b.distanceMeters - a.distanceMeters)[0];
    return send(res, 200, {
      algorithmVersion: "records/1",
      includeIndoor: url.searchParams.get("includeIndoor") === "true",
      minSpeedDistanceMeters: 10_000,
      minSpeedMovingSeconds: 1_200,
      records,
      biggestDay: top ? { date: top.localStartDate, distanceMeters: top.distanceMeters, activityCount: 1 } : null,
    });
  }
  if (route === "GET /api/v1/analytics/eddington") {
    const days = counted(url.searchParams)
      .map((a) => (a.distanceMeters ?? 0) / 1000)
      .filter((km) => km > 0)
      .sort((a, b) => b - a);
    const value = (list) => {
      let e = 0;
      while (e < list.length && list[e] >= e + 1) e++;
      const reached = list.filter((km) => km >= e + 1).length;
      return { number: e, daysForNext: reached, missingForNext: e + 1 - reached };
    };
    return send(res, 200, {
      algorithmVersion: "eddington/1",
      includeIndoor: url.searchParams.get("includeIndoor") === "true",
      year: 2026,
      daysWithRides: days.length,
      overall: value(days),
      thisYear: value(days),
    });
  }
  // Caminos nuevos (ADR-019): la más antigua es la primera; el resto tiene un tramo nuevo sintético.
  if (route === "GET /api/v1/geo/new-territory") {
    const id = url.searchParams.get("activityId");
    const index = state.activities.findIndex((a) => a.id === id);
    const found = state.activities[index];
    if (!found || found.subType === "INDOOR") {
      return send(res, 404, {
        title: "No encontrado",
        status: 404,
        detail: "La actividad no existe o no tiene recorrido con GPS.",
      });
    }
    const first = index === state.activities.length - 1;
    const track = syntheticTrack(found.id, 14).geometry.coordinates.flat();
    const stretch = track.slice(Math.floor(track.length / 3), Math.floor((2 * track.length) / 3));
    return send(res, 200, {
      activityId: id,
      algorithmVersion: "new-territory/1",
      toleranceMeters: 25,
      minStretchMeters: 50,
      comparedActivities: state.activities.length - 1 - index,
      firstActivity: first,
      trimmed: state.privacy > 0,
      analyzedDistanceMeters: 30_000,
      newDistanceMeters: first ? 30_000 : 4_200,
      newFraction: first ? 1 : 0.14,
      confidence: index % 2 === 0 ? "HIGH" : "LOW",
      geometry: first ? null : { type: "MultiLineString", coordinates: [stretch] },
    });
  }
  const trackMatch = /^GET \/api\/v1\/activities\/([\w-]+)\/track$/.exec(route);
  if (trackMatch) {
    const found = state.activities.find((a) => a.id === trackMatch[1]);
    if (!found) return send(res, 404, { title: "No encontrado", status: 404 });
    if (found.subType === "INDOOR") {
      return send(res, 404, {
        title: "No encontrado",
        status: 404,
        detail: "La actividad no tiene recorrido con GPS.",
      });
    }
    const zoom = Number(url.searchParams.get("zoom") ?? 14);
    state.trackZooms.push(zoom);
    // Privacidad (ADR-016) simplificada: con 1 km la rodada sintética queda oculta; con menos, se recorta un poco.
    if (state.privacy >= 1000) {
      return send(res, 404, { title: "No encontrado", status: 404, detail: "El recorrido completo queda oculto." });
    }
    const track = syntheticTrack(found.id, zoom);
    if (state.privacy > 0) {
      track.geometry.coordinates = track.geometry.coordinates.map((part, i, all) =>
        part.slice(i === 0 ? 3 : 0, i === all.length - 1 ? -3 : undefined),
      );
    }
    track.properties.trimmed = state.privacy > 0;
    return send(res, 200, track);
  }
  const deleteMatch = /^DELETE \/api\/v1\/activities\/([\w-]+)$/.exec(route);
  if (deleteMatch) {
    const index = state.activities.findIndex((a) => a.id === deleteMatch[1]);
    if (index === -1) return send(res, 404, { title: "No encontrado", status: 404, detail: "La actividad no existe." });
    state.activities.splice(index, 1);
    return send(res, 204);
  }
  const reprocessMatch = /^POST \/api\/v1\/activities\/([\w-]+)\/reprocess$/.exec(route);
  if (reprocessMatch) {
    const found = state.activities.find((a) => a.id === reprocessMatch[1]);
    if (!found) return send(res, 404, { title: "No encontrado", status: 404, detail: "La actividad no existe." });
    const jobId = randomUUID();
    state.jobs.set(jobId, {
      polls: 0,
      kind: "REPROCESS",
      result: { status: "COMPLETED", activityId: found.id },
      // Un cambio visible para comprobar que el detalle se actualiza al terminar.
      onComplete: () => (found.elevationGainMeters = 999),
    });
    return send(res, 202, { jobId, status: "QUEUED", statusUrl: `/api/v1/imports/${jobId}` });
  }
  const duplicatesMatch = /^GET \/api\/v1\/activities\/([\w-]+)\/possible-duplicates$/.exec(route);
  if (duplicatesMatch) {
    const self = state.activities.find((a) => a.id === duplicatesMatch[1]);
    if (!self) return send(res, 404, { title: "No encontrado", status: 404, detail: "La actividad no existe." });
    const items = state.activities
      .filter(
        (a) =>
          a.id !== self.id &&
          a.subType === self.subType &&
          Math.abs(Date.parse(a.startedAt) - Date.parse(self.startedAt)) <= 120_000,
      )
      .sort((x, y) => Date.parse(x.startedAt) - Date.parse(y.startedAt))
      .map(publicSummary);
    return send(res, 200, { items });
  }
  // Grabación del reloj (ADR-032): una adjunta a las rodadas de exterior; en rodillo no hay.
  const watchMatch = /^GET \/api\/v1\/activities\/([\w-]+)\/secondary-recordings$/.exec(route);
  if (watchMatch) {
    const found = state.activities.find((a) => a.id === watchMatch[1]);
    if (!found || found.subType === "INDOOR") return send(res, 200, []);
    const started = Date.parse(found.startedAt) + 30_000;
    return send(res, 200, [
      {
        id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
        source: "WATCH",
        clientRecordingId: "1e2a3b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b",
        status: "ATTACHED",
        activityId: found.id,
        attachedBy: "AUTO",
        completeness: "PARTIAL",
        startedAt: new Date(started).toISOString(),
        endedAt: new Date(started + 1_800_000).toISOString(),
        elapsedTimeSeconds: 1_800,
        distanceMeters: 14_850,
        elevationGainMeters: 212.6,
        elevationLossMeters: null,
        pointCount: 1_790,
        averageHeartRateBpm: 141,
        maxHeartRateBpm: null,
        receivedAt: new Date(started + 1_900_000).toISOString(),
      },
    ]);
  }
  // Altitud del reloj: 181 muestras cada 10 s; sube 1 m por muestra hasta 2,420 m.
  if (route === "GET /api/v1/secondary-recordings/9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d/streams") {
    const n = 181;
    return send(res, 200, {
      sampleCount: n,
      streams: {
        TIME: Array.from({ length: n }, (_, i) => i * 10_000),
        DISTANCE: Array.from({ length: n }, (_, i) => i * 82.5),
        ALTITUDE: Array.from({ length: n }, (_, i) => 2_240 + i),
      },
    });
  }
  const extraMatch = /^GET \/api\/v1\/activities\/([\w-]+)\/(streams|laps)$/.exec(route);
  if (extraMatch) {
    const found = state.activities.find((a) => a.id === extraMatch[1]);
    if (!found) return send(res, 404, { title: "No encontrado", status: 404 });
    const indoor = found.subType === "INDOOR";
    return extraMatch[2] === "streams"
      ? send(res, 200, syntheticStreams(indoor))
      : send(res, 200, { items: indoor ? LAPS.slice(0, 1) : LAPS });
  }
  const activityMatch = /^GET \/api\/v1\/activities\/([\w-]+)$/.exec(route);
  if (activityMatch) {
    const found = state.activities.find((a) => a.id === activityMatch[1]);
    return found
      ? send(res, 200, detail(found))
      : send(res, 404, { title: "No encontrado", status: 404, detail: "La actividad no existe." });
  }
  // Strava (ADR-030): la "autorización" vuelve de inmediato al retorno de la web, como si el usuario aceptara.
  if (route === "GET /api/v1/integrations/strava") return send(res, 200, state.strava);
  if (route === "POST /api/v1/integrations/strava/authorization") {
    // Otro origen, como strava.com: el navegador sale de la web y Strava lo devuelve al retorno.
    return send(res, 200, { authorizationUrl: `http://localhost:${PORT}/__strava-autorizar` });
  }
  if (route === "POST /api/v1/integrations/strava/connection") {
    if (body.state !== "estado-1") return send(res, 400, { title: "Autorización no válida", status: 400 });
    state.strava = {
      ...state.strava,
      connected: true,
      athleteId: 12345,
      connectedAt: "2026-11-14T20:00:00Z",
      importedActivities: 12,
      lastSyncAt: "2026-11-14T20:15:00Z",
      lastSyncError: null,
    };
    return send(res, 200, state.strava);
  }
  if (route === "DELETE /api/v1/integrations/strava/connection") {
    const remove = url.searchParams.get("deleteActivities") === "true";
    state.stravaDeleteRequested = remove;
    const deleted = remove ? state.strava.importedActivities : 0;
    state.strava = {
      ...state.strava,
      connected: false,
      athleteId: null,
      connectedAt: null,
      importedActivities: remove ? 0 : state.strava.importedActivities,
      lastSyncError: null,
    };
    return send(res, 200, { deletedActivities: deleted });
  }
  if (route === "GET /api/v1/me/export") {
    if (state.exportBusy) {
      return send(res, 409, { title: "Exportación en curso", status: 409 });
    }
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="velora-export-2026-11-14.zip"',
      "Cache-Control": "no-store",
    });
    return res.end(EXPORT_ZIP);
  }
  if (route === "POST /api/v1/me/deletion") {
    if (body.password === "bloqueado") {
      return send(res, 429, { title: "Demasiados intentos", status: 429 }, { "Retry-After": "90" });
    }
    if (body.password !== OWNER.password) {
      return send(res, 403, { title: "Contraseña incorrecta", status: 403 });
    }
    state.accountDeleted = true;
    state.deletionForwardedFor = req.headers["x-forwarded-for"] ?? null;
    for (const session of state.access.values()) state.revoked.add(session.family); // cascada: tokens fuera
    return send(res, 204);
  }
  if (route === "GET /api/v1/me") {
    return send(res, 200, {
      id: "6f1c3c62-5a0e-4a4e-9a51-0b2c8f8d2f10",
      email: OWNER.email,
      preferences: {
        locale: "es-MX",
        timeZone: state.timeZone,
        distanceUnit: "km",
        elevationUnit: "m",
        trackPrivacyMeters: state.privacy,
        maxHeartRateBpm: state.maxHeartRate,
      },
    });
  }
  send(res, 404, { title: "No encontrado", status: 404 });
}).listen(PORT, () => console.log(`API falsa en http://localhost:${PORT}`));
