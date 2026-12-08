import type { SecondaryRecording } from "@/lib/activities/data";
import { prepareSeries, type PreparedSeries } from "@/lib/activities/series";
import { MISSING, formatDistance, formatDuration, formatElevation, formatInstantTime } from "@/lib/format/units";

export type WatchMetricKey =
  "distance" | "elapsedTime" | "elevationGain" | "elevationLoss" | "averageHeartRate" | "maxHeartRate" | "points";

export type WatchMetric = { key: WatchMetricKey; value: string };

/**
 * Métricas de una grabación del reloj ya formateadas, en el orden en que se muestran. Las que no trae la grabación
 * (sin distancia, sin altitud, sin FC) se omiten en lugar de mostrarse como guion.
 */
export function watchRecordingMetrics(recording: SecondaryRecording): WatchMetric[] {
  const bpm = (value: number | null) => (value == null ? MISSING : `${value} ppm`);
  const all: WatchMetric[] = [
    { key: "distance", value: formatDistance(recording.distanceMeters) },
    { key: "elapsedTime", value: formatDuration(recording.elapsedTimeSeconds) },
    { key: "elevationGain", value: formatElevation(recording.elevationGainMeters) },
    { key: "elevationLoss", value: formatElevation(recording.elevationLossMeters) },
    { key: "averageHeartRate", value: bpm(recording.averageHeartRateBpm) },
    { key: "maxHeartRate", value: bpm(recording.maxHeartRateBpm) },
    { key: "points", value: new Intl.NumberFormat("es-MX").format(recording.pointCount) },
  ];
  return all.filter((metric) => metric.value !== MISSING);
}

/** «HH:mm–HH:mm» en la zona de la actividad. */
export function watchRecordingSpan(recording: SecondaryRecording, timeZone: string): string {
  return `${formatInstantTime(recording.startedAt, timeZone)}–${formatInstantTime(recording.endedAt, timeZone)}`;
}

/**
 * Altitud de la grabación del reloj lista para graficar, con su propio eje (km y tiempo desde que empezó a grabar).
 * null si no hay altitud o no hay con qué ubicarla en el eje.
 */
export function watchAltitudeSeries(
  streams: { sampleCount: number; streams: Record<string, (number | null)[]> } | null,
): PreparedSeries | null {
  if (!streams) return null;
  const { TIME = [], DISTANCE = [], ALTITUDE = [] } = streams.streams;
  const prepared = prepareSeries({ TIME, DISTANCE, ALTITUDE }, streams.sampleCount);
  const series = prepared.series.filter((s) => s.key === "ALTITUDE");
  return series.length > 0 && (prepared.distanceKm || prepared.elapsedSeconds)
    ? { ...prepared, series, positions: null }
    : null;
}
