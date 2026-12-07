import type { SecondaryRecording } from "@/lib/activities/data";
import { MISSING, formatDistance, formatDuration, formatInstantTime } from "@/lib/format/units";

export type WatchMetricKey = "distance" | "elapsedTime" | "averageHeartRate" | "maxHeartRate" | "points";

export type WatchMetric = { key: WatchMetricKey; value: string };

/**
 * Métricas de una grabación del reloj ya formateadas, en el orden en que se muestran. Las que no trae la grabación
 * (sin distancia, sin FC) se omiten en lugar de mostrarse como guion.
 */
export function watchRecordingMetrics(recording: SecondaryRecording): WatchMetric[] {
  const bpm = (value: number | null) => (value == null ? MISSING : `${value} ppm`);
  const all: WatchMetric[] = [
    { key: "distance", value: formatDistance(recording.distanceMeters) },
    { key: "elapsedTime", value: formatDuration(recording.elapsedTimeSeconds) },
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
