import React, { useState } from "react";
import { Camera, Wrench, X } from "lucide-react";
import type { ClientTechnicianUpdate } from "./types";

function formatVisitDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return new Date(`${date}T12:00:00`).toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// Notes and photos the technicians added while working this job, newest visit first.
export function TechnicianUpdates({ updates }: { updates: ClientTechnicianUpdate[] }) {
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);
  return (
    <section className="glass-card p-6">
      <h3 className="flex items-center gap-2 text-sm font-bold text-white">
        <Wrench className="h-4 w-4 text-tech-green" /> Technician updates
      </h3>
      {updates.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">
          Notes and photos from the technician will appear here after each visit.
        </p>
      ) : (
        <ol className="mt-4 space-y-4">
          {updates.map((update) => (
            <li key={update.id} className="rounded border border-white/10 bg-black/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-tech-green">
                  {formatVisitDate(update.date)} · {update.technicianName}
                </p>
                {update.jobCompleted && (
                  <span className="rounded bg-tech-green/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-tech-green">
                    Work completed
                  </span>
                )}
              </div>
              {update.notes && (
                <p className="mt-2 whitespace-pre-line text-sm text-slate-200">{update.notes}</p>
              )}
              {update.photos.length > 0 && (
                <div className="mt-3">
                  <p className="mb-2 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Camera className="h-3 w-3" /> {update.photos.length} photo{update.photos.length === 1 ? "" : "s"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {update.photos.map((src, index) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setOpenPhoto(src)}
                        className="overflow-hidden rounded border border-white/10 hover:border-tech-green/60"
                        aria-label={`Open photo ${index + 1} from ${formatVisitDate(update.date)}`}
                      >
                        <img src={src} alt="" loading="lazy" className="h-24 w-24 object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {openPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/90 p-4"
          onClick={() => setOpenPhoto(null)}
        >
          <button
            type="button"
            onClick={() => setOpenPhoto(null)}
            className="absolute right-4 top-4 rounded bg-white/10 p-2 text-white hover:bg-white/20"
            aria-label="Close photo"
          >
            <X className="h-5 w-5" />
          </button>
          <img src={openPhoto} alt="Job photo" className="max-h-[90vh] max-w-full rounded object-contain" />
        </div>
      )}
    </section>
  );
}
