import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { auth } from "../../lib/firebase";
import { compressSurveyPhoto } from "../surveys/photo";

type QuotePhoto = { id: string; caption: string; url: string };
type PhotoList = { editable: boolean; max: number; photos: QuotePhoto[] };

async function photoApi(method: "GET" | "POST", params: Record<string, string>, body?: unknown) {
  const token = await auth.currentUser?.getIdToken();
  const query = new URLSearchParams(params).toString();
  const response = await fetch(`/api/contact?${query}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The request failed.");
  return result;
}

/**
 * The quote's photos as data URLs, for building the PDF in the browser. One
 * request per photo; a photo that fails to load is left out of the PDF.
 */
export async function loadQuotePhotosForPdf(quote: { id: string; photos?: { id: string }[] }) {
  const photos = quote.photos || [];
  const loaded = await Promise.all(
    photos.map((photo) =>
      photoApi("GET", { operation: "quote-photo-data", quoteId: quote.id, photoId: photo.id }).catch(() => null),
    ),
  );
  return loaded.filter(Boolean) as { dataUrl: string; caption: string }[];
}

/** Site photos on a quote: shown to the customer and printed in the quote PDF. */
export function QuotePhotosPanel({ quoteId }: { quoteId: string }) {
  const [list, setList] = useState<PhotoList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const input = useRef<HTMLInputElement>(null);

  const apply = (next: PhotoList) => {
    setList(next);
    setCaptions(Object.fromEntries(next.photos.map((photo) => [photo.id, photo.caption])));
  };

  useEffect(() => {
    let cancelled = false;
    photoApi("GET", { operation: "quote-photos", quoteId })
      .then((next) => !cancelled && apply(next))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [quoteId]);

  const upload = async (files: FileList | null) => {
    if (!files?.length || !list) return;
    setError("");
    const room = list.max - list.photos.length;
    const chosen = Array.from(files).slice(0, Math.max(0, room));
    if (files.length > chosen.length) setError(`A quote can hold up to ${list.max} photos; ${files.length - chosen.length} were not added.`);
    for (let index = 0; index < chosen.length; index += 1) {
      setBusy(`Uploading ${index + 1} of ${chosen.length}…`);
      try {
        const dataUrl = await compressSurveyPhoto(chosen[index]);
        apply(await photoApi("POST", { operation: "quote-photos" }, { action: "add", quoteId, dataUrl }));
      } catch (err) {
        setError(err instanceof Error ? err.message : "A photo could not be uploaded.");
        break;
      }
    }
    setBusy("");
    if (input.current) input.current.value = "";
  };

  const remove = async (photoId: string) => {
    if (!confirm("Remove this photo from the quote?")) return;
    setBusy("Removing…");
    try {
      apply(await photoApi("POST", { operation: "quote-photos" }, { action: "remove", quoteId, photoId }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The photo could not be removed.");
    } finally {
      setBusy("");
    }
  };

  const saveCaption = async (photo: QuotePhoto) => {
    const caption = (captions[photo.id] || "").trim();
    if (caption === photo.caption) return;
    try {
      apply(await photoApi("POST", { operation: "quote-photos" }, { action: "caption", quoteId, photoId: photo.id, caption }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The caption could not be saved.");
    }
  };

  return (
    <div className="mt-6 border-t border-crm-hairline-soft pt-5">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[9px] font-bold uppercase text-crm-muted">
          Site photos{list ? ` (${list.photos.length}/${list.max})` : ""}
        </p>
        {list?.editable && list.photos.length < list.max && (
          <label className={`inline-flex cursor-pointer items-center gap-1 text-[9px] font-bold text-crm-ink ${busy ? "pointer-events-none opacity-50" : ""}`}>
            <ImagePlus className="h-3 w-3" /> Add photos
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(event) => void upload(event.target.files)}
            />
          </label>
        )}
      </div>
      {error && <p className="mb-2 text-[11px] text-crm-error">{error}</p>}
      {busy && (
        <p className="mb-2 flex items-center gap-1 text-[11px] text-crm-muted">
          <Loader2 className="h-3 w-3 animate-spin" /> {busy}
        </p>
      )}
      {!list && !error ? (
        <p className="text-[11px] text-crm-muted">Loading photos…</p>
      ) : list?.photos.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {list.photos.map((photo) => (
            <figure key={photo.id} className="overflow-hidden rounded border border-crm-hairline">
              <a href={photo.url} target="_blank" rel="noreferrer">
                <img src={photo.url} alt={photo.caption || "Site photo"} className="h-28 w-full object-cover" />
              </a>
              <figcaption className="flex items-center gap-1 p-1.5">
                {list.editable ? (
                  <input
                    value={captions[photo.id] ?? ""}
                    onChange={(event) => setCaptions({ ...captions, [photo.id]: event.target.value })}
                    onBlur={() => void saveCaption(photo)}
                    maxLength={300}
                    placeholder="Add a caption"
                    className="min-w-0 flex-1 rounded border border-crm-hairline-soft px-1.5 py-1 text-[10px]"
                  />
                ) : (
                  <span className="flex-1 text-[10px] text-crm-body">{photo.caption}</span>
                )}
                {list.editable && (
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void remove(photo.id)}
                    title="Remove photo"
                    className="rounded p-1 text-crm-error disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-crm-muted">
          No photos yet. Photos added here appear on the customer's approval page and in the quote PDF.
        </p>
      )}
    </div>
  );
}
