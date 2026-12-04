import { useEffect, useState } from "react";
import { CheckCircle2, FileText, ShieldCheck, XCircle } from "lucide-react";

type CustomerDocumentData = {
  id: string;
  number: string;
  customer: string;
  site: string;
  title: string;
  clientReference?: string;
  clientProjectManager?: string;
  status: string;
  lineItems: { description: string; quantity: number; unitPrice: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  amountPaid: number;
  balance: number;
  issueDate: string;
  dueDate: string;
  serviceDate?: string;
  customerMessage: string;
  stipulations?: string[];
  paymentLink?: string;
  photos?: { id: string; caption: string; url: string }[];
};

export default function CustomerDocument() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  const [data, setData] = useState<{
    type: "quote" | "invoice";
    document: CustomerDocumentData;
  } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [decision, setDecision] = useState("");
  useEffect(() => {
    if (!token) {
      setError("This secure document link is incomplete.");
      return;
    }
    fetch(
      `/api/contact?operation=customer-document&token=${encodeURIComponent(token)}`,
    )
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok)
          throw new Error(value.error || "The document could not be loaded.");
        setData(value);
      })
      .catch((reason) => setError(reason.message));
  }, [token]);
  const respond = async (value: "Accepted" | "Rejected") => {
    setPending(true);
    try {
      const response = await fetch("/api/contact?operation=quote-decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, decision: value }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Your response could not be saved.");
      setDecision(value);
      setData((current) =>
        current
          ? { ...current, document: { ...current.document, status: value } }
          : current,
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your response could not be saved.",
      );
    } finally {
      setPending(false);
    }
  };
  const money = (value = 0) =>
    value.toLocaleString(undefined, { style: "currency", currency: "USD" });
  if (error)
    return (
      <div className="grid min-h-screen place-items-center bg-[#0b0f0c] p-5">
        <div className="max-w-md rounded border border-red-500/20 bg-[#151916] p-8 text-center text-white">
          <XCircle className="mx-auto h-10 w-10 text-red-400" />
          <h1 className="mt-4 font-display text-xl uppercase">
            Document unavailable
          </h1>
          <p className="mt-3 text-sm text-slate-400">{error}</p>
          <a
            href="mailto:support@techsavvytechs.com"
            className="mt-5 inline-block text-xs font-bold text-tech-green"
          >
            Contact TechSavvy support
          </a>
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="grid min-h-screen place-items-center bg-[#0b0f0c] text-sm text-slate-400">
        Verifying secure document…
      </div>
    );
  const { document, type } = data;
  const finalStatus = decision || document.status;
  return (
    <div className="min-h-screen bg-[#eef2ef] px-4 py-10 text-slate-900">
      <main className="mx-auto max-w-3xl overflow-hidden rounded border border-slate-200 bg-white shadow-xl">
        <header className="flex flex-col items-center justify-between gap-3 bg-black px-5 py-4 text-white sm:flex-row">
          <img
            src="/logo-email.png"
            alt="TechSavvy LLC — Wired for What's Next."
            className="h-24 w-auto max-w-full"
          />
          <div className="text-center sm:text-right">
            <p className="text-2xl font-bold uppercase tracking-wide">
              {type}
            </p>
            <p className="mt-1 font-mono text-sm text-[#8DC63F]">{document.number}</p>
          </div>
        </header>
        <div className="h-1.5 bg-[#8DC63F]" />
        <section className="p-6 sm:p-8">
          <div className="flex flex-col justify-between gap-5 border-b border-slate-200 pb-6 sm:flex-row">
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Prepared for
              </p>
              <h1 className="mt-2 text-lg font-bold">{document.customer}</h1>
              <p className="mt-1 text-xs text-slate-500">{document.site}</p>
              <p className="mt-2 text-sm">{document.title}</p>
              {(document.clientReference || document.clientProjectManager) && (
                <div className="mt-2 text-[11px] text-slate-500">
                  {document.clientReference && <p>PO / project reference: <span className="font-semibold text-slate-700">{document.clientReference}</span></p>}
                  {document.clientProjectManager && <p>Project manager: <span className="font-semibold text-slate-700">{document.clientProjectManager}</span></p>}
                </div>
              )}
            </div>
            <div className="sm:text-right">
              <p className="text-[9px] font-bold uppercase text-slate-400">
                Status
              </p>
              <span
                className={`mt-2 inline-block rounded-full px-3 py-1 text-[10px] font-bold ${finalStatus === "Accepted" || finalStatus === "Paid" ? "bg-green-100 text-green-800" : finalStatus === "Rejected" ? "bg-red-100 text-red-700" : "bg-orange-100 text-orange-700"}`}
              >
                {finalStatus}
              </span>
              {document.issueDate && (
                <p className="mt-3 text-[10px] text-slate-500">
                  Issued {document.issueDate}
                  <br />
                  Due {document.dueDate}
                  {document.serviceDate && <><br />Service date {document.serviceDate}</>}
                </p>
              )}
            </div>
          </div>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left">
              <thead className="bg-black text-[10px] uppercase tracking-wider text-white">
                <tr>
                  <th className="px-3 py-2">Product or service</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {document.lineItems.map((item, index) => (
                  <tr key={`${item.description}-${index}`}>
                    <td className="px-3 py-3 text-xs">{item.description}</td>
                    <td className="px-3 py-3 text-right text-xs">
                      {item.quantity}
                    </td>
                    <td className="px-3 py-3 text-right text-xs">
                      {money(item.unitPrice)}
                    </td>
                    <td className="px-3 py-3 text-right text-xs font-semibold">
                      {money(item.quantity * item.unitPrice)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ml-auto mt-6 max-w-xs space-y-2 border-t border-slate-200 pt-4 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Subtotal</span>
              <b>{money(document.subtotal)}</b>
            </div>
            {document.discount > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Discount</span>
                <b>-{money(document.discount)}</b>
              </div>
            )}
            {document.tax > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Tax</span>
                <b>{money(document.tax)}</b>
              </div>
            )}
            <div className="flex justify-between border-t border-slate-100 pt-2 text-lg">
              <span>Total</span>
              <b>{money(document.total)}</b>
            </div>
            {type === "invoice" && (
              <div className="-mx-2 flex justify-between rounded bg-[#8DC63F] px-3 py-2 text-sm font-bold text-black">
                <span>Balance due</span>
                <b>{money(document.balance)}</b>
              </div>
            )}
          </div>
          {document.customerMessage && (
            <p className="mt-6 rounded bg-slate-50 p-4 text-xs text-slate-600">
              {document.customerMessage}
            </p>
          )}
          {type === "quote" && document.stipulations && document.stipulations.length > 0 && (
            <div className="mt-6 rounded border border-slate-200 p-4">
              <p className="mb-3 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Stipulations &amp; terms
              </p>
              <ol className="space-y-2 text-xs text-slate-600">
                {document.stipulations.map((line, index) => (
                  <li key={index} className="flex gap-2">
                    <span className="text-slate-400">{index + 1}.</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {type === "quote" && document.photos && document.photos.length > 0 && (
            <div className="mt-6 rounded border border-slate-200 p-4">
              <p className="mb-3 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Site photos
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {document.photos.map((photo) => (
                  <figure key={photo.id}>
                    <a href={photo.url} target="_blank" rel="noreferrer">
                      <img
                        src={photo.url}
                        alt={photo.caption || "Site photo"}
                        loading="lazy"
                        className="h-48 w-full rounded object-cover"
                      />
                    </a>
                    {photo.caption && (
                      <figcaption className="mt-1 text-xs text-slate-600">{photo.caption}</figcaption>
                    )}
                  </figure>
                ))}
              </div>
            </div>
          )}
          {type === "quote" && (
            <div className="mt-7 border-t border-slate-200 pt-6">
              {["Accepted", "Rejected"].includes(finalStatus) ? (
                <div className="flex items-center gap-3 rounded bg-green-50 p-4 text-sm text-green-800">
                  <CheckCircle2 className="h-5 w-5" /> Your response has been
                  recorded: <b>{finalStatus}</b>.
                </div>
              ) : (
                <div>
                  <p className="mb-3 text-xs text-slate-500">
                    Please approve the proposed work or let us know it should
                    not proceed.
                    {document.stipulations && document.stipulations.length > 0
                      ? " Approving confirms you accept the stipulations above."
                      : ""}
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      disabled={pending}
                      onClick={() => void respond("Accepted")}
                      className="flex flex-1 items-center justify-center gap-2 rounded bg-tech-green px-5 py-3 text-xs font-bold text-brand-black disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Approve quote
                    </button>
                    <button
                      disabled={pending}
                      onClick={() => void respond("Rejected")}
                      className="flex flex-1 items-center justify-center gap-2 rounded border border-slate-300 px-5 py-3 text-xs font-bold text-slate-600 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" /> Decline
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {type === "invoice" && document.balance > 0 && (
            <div className="mt-7 border-t border-slate-200 pt-6">
              {document.paymentLink ? (
                <a href={document.paymentLink} target="_blank" rel="noreferrer" className="flex w-full items-center justify-center gap-2 rounded border-2 border-[#8DC63F] bg-black px-5 py-4 text-sm font-bold text-[#8DC63F] hover:bg-[#0d1a05]">
                  Pay securely online (card, bank/ACH or Apple Pay)
                </a>
              ) : (
                <p className="rounded bg-slate-50 p-4 text-xs text-slate-500">
                  Online payment is not enabled for this invoice yet. Contact TechSavvy for payment assistance.
                </p>
              )}
            </div>
          )}
          <footer className="mt-8 flex items-center gap-2 border-t-2 border-[#8DC63F] pt-5 text-[10px] text-slate-500">
            <ShieldCheck className="h-4 w-4 text-tech-green-deep" /> Secure
            document provided by TechSavvy LLC · (707) 653-6702 · Questions?
            support@techsavvytechs.com
          </footer>
        </section>
      </main>
    </div>
  );
}
