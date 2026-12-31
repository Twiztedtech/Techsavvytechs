import { useState, type ReactNode } from "react";
import { auth } from "../../lib/firebase";

export type JobFile = { name: string; url?: string; storagePath?: string };

/**
 * Opens a work order file. Files the office uploads have a permanent link. Files a customer sent with a
 * request are private, so each click asks the server for a fresh short-lived link.
 */
export function JobFileLink({ jobId, index, file, className, children }: {
  jobId: string;
  index: number;
  file: JobFile;
  className?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blockedUrl, setBlockedUrl] = useState("");
  if (!file.storagePath)
    return <a href={file.url} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>;
  const open = async () => {
    setBusy(true);
    setError("");
    setBlockedUrl("");
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch(`/api/portal/job-events?action=attachment&jobId=${encodeURIComponent(jobId)}&index=${index}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not open the file.");
      const opened = window.open(data.url, "_blank");
      if (opened) opened.opener = null;
      else setBlockedUrl(data.url);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not open the file.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" onClick={() => void open()} disabled={busy} className={`text-left disabled:opacity-60 ${className || ""}`}>
        {children}
      </button>
      {blockedUrl && (
        <a href={blockedUrl} target="_blank" rel="noopener noreferrer" onClick={() => setBlockedUrl("")} className="mt-1 block text-xs font-bold underline">
          Your browser blocked the new tab. Open {file.name}
        </a>
      )}
      {error && <span role="alert" className="mt-1 block text-xs text-red-500">{error}</span>}
    </>
  );
}
