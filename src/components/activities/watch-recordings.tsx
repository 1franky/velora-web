import { Watch } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActivityCharts } from "@/components/activities/activity-charts";
import type { SecondaryRecording } from "@/lib/activities/data";
import type { PreparedSeries } from "@/lib/activities/series";
import { watchRecordingMetrics, watchRecordingSpan } from "@/lib/activities/secondary";

/**
 * Grabaciones del reloj adjuntas a la actividad (ADR-032): el respaldo que grabó el reloj con su propio GPS. Solo se
 * muestra si hay alguna; sus cifras no entran en la analítica de la actividad. Si trae altitud, la grafica con su
 * propio eje (desde que el reloj empezó a grabar).
 */
export async function WatchRecordings({
  recordings,
  timeZone,
  altitude = {},
}: {
  recordings: SecondaryRecording[];
  timeZone: string;
  /** Altitud preparada por id de grabación; sin entrada o null, no hay gráfica. */
  altitude?: Record<string, PreparedSeries | null>;
}) {
  const t = await getTranslations("watchRecordings");
  return (
    <section aria-labelledby="reloj-titulo" className="flex flex-col gap-3">
      <h2 id="reloj-titulo" className="text-2xl font-semibold">
        {t("title")}
      </h2>
      {recordings.map((recording) => (
        <article
          key={recording.id}
          aria-label={t("recordingLabel", { span: watchRecordingSpan(recording, timeZone) })}
          className="flex flex-col gap-3 rounded-lg border border-linea bg-superficie p-4"
        >
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Watch aria-hidden size={18} strokeWidth={2} className="text-tinta-suave" />
            <span className="font-medium">{watchRecordingSpan(recording, timeZone)}</span>
            <span
              className={
                recording.completeness === "PARTIAL"
                  ? "rounded-full border border-negativo px-2 py-0.5 text-xs font-medium text-negativo"
                  : "rounded-full border border-linea px-2 py-0.5 text-xs font-medium text-tinta-suave"
              }
            >
              {t(`completeness.${recording.completeness}`)}
            </span>
          </header>
          <dl className="cifras grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
            {watchRecordingMetrics(recording).map((metric) => (
              <div key={metric.key} className="flex flex-col">
                <dt className="text-sm text-tinta-suave">{t(`metrics.${metric.key}`)}</dt>
                <dd className="text-lg font-medium">{metric.value}</dd>
              </div>
            ))}
          </dl>
          {altitude[recording.id] != null && (
            <ActivityCharts
              data={altitude[recording.id] as PreparedSeries}
              title={t("altitudeTitle")}
              headingId={`reloj-altitud-${recording.id}`}
              headingLevel={3}
              showHint={false}
            />
          )}
          <p className="text-sm text-tinta-suave">
            {t(recording.attachedBy === "USER" ? "attachedByUser" : "attachedAuto")} {t("notInAnalytics")}
          </p>
        </article>
      ))}
    </section>
  );
}
