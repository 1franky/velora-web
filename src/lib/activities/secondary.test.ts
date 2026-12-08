import { describe, expect, it } from "vitest";
import type { SecondaryRecording } from "./data";
import { watchAltitudeSeries, watchRecordingMetrics, watchRecordingSpan } from "./secondary";
import { formatDistance, formatDuration, formatElevation } from "@/lib/format/units";

const recording = (overrides: Partial<SecondaryRecording> = {}): SecondaryRecording => ({
  id: "0d1f9c5e-6a7b-4c8d-9e0f-1a2b3c4d5e6f",
  source: "WATCH",
  clientRecordingId: "1e2a3b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b",
  status: "ATTACHED",
  activityId: "0b97ee29-845f-4eb7-a318-db7e94177454",
  attachedBy: "AUTO",
  completeness: "COMPLETE",
  startedAt: "2026-12-05T21:48:00Z",
  endedAt: "2026-12-05T22:20:00Z",
  elapsedTimeSeconds: 1911,
  distanceMeters: 5512,
  elevationGainMeters: 23.4,
  elevationLossMeters: 17.1,
  pointCount: 1874,
  averageHeartRateBpm: 128,
  maxHeartRateBpm: 162,
  receivedAt: "2026-12-05T22:21:00Z",
  ...overrides,
});

describe("watchRecordingMetrics", () => {
  it("muestra todas las métricas en orden cuando la grabación las trae", () => {
    expect(watchRecordingMetrics(recording())).toEqual([
      { key: "distance", value: formatDistance(5512) },
      { key: "elapsedTime", value: formatDuration(1911) },
      { key: "elevationGain", value: formatElevation(23.4) },
      { key: "elevationLoss", value: formatElevation(17.1) },
      { key: "averageHeartRate", value: "128 ppm" },
      { key: "maxHeartRate", value: "162 ppm" },
      { key: "points", value: "1,874" },
    ]);
  });

  it("omite las que no tiene en lugar de mostrar un guion", () => {
    const keys = watchRecordingMetrics(
      recording({
        distanceMeters: null,
        elevationGainMeters: null,
        elevationLossMeters: null,
        averageHeartRateBpm: null,
        maxHeartRateBpm: null,
      }),
    ).map((metric) => metric.key);

    expect(keys).toEqual(["elapsedTime", "points"]);
  });
});

describe("watchRecordingSpan", () => {
  it("da el inicio y el fin en la zona de la actividad", () => {
    expect(watchRecordingSpan(recording(), "America/Mexico_City")).toBe("15:48–16:20");
  });
});

describe("watchAltitudeSeries", () => {
  it("deja solo la altitud, con eje de distancia y tiempo y sin posición", () => {
    const prepared = watchAltitudeSeries({
      sampleCount: 3,
      streams: {
        TIME: [0, 10_000, 20_000],
        DISTANCE: [0, 50, 100],
        ALTITUDE: [2240, 2245, 2250],
        HEART_RATE: [120, 130, 140],
      },
    });

    expect(prepared?.series.map((s) => s.key)).toEqual(["ALTITUDE"]);
    expect(prepared?.series[0]).toMatchObject({ min: 2240, max: 2250 });
    expect(prepared?.distanceKm).toEqual([0, 0.05, 0.1]);
    expect(prepared?.elapsedSeconds).toEqual([0, 10, 20]);
    expect(prepared?.positions).toBeNull();
  });

  it("sin altitud, sin eje o sin respuesta no hay gráfica", () => {
    expect(watchAltitudeSeries(null)).toBeNull();
    expect(watchAltitudeSeries({ sampleCount: 2, streams: { TIME: [0, 1000], ALTITUDE: [null, null] } })).toBeNull();
    expect(watchAltitudeSeries({ sampleCount: 2, streams: { ALTITUDE: [2240, 2241] } })).toBeNull();
  });
});
