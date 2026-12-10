import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Filter, X } from "lucide-react";
import { api, apiResponse, downloadBlob, downloadInvoice } from "../lib/api";
import { formatDate, formatMoney, titleCase, type PaymentDetail, type PaymentPage } from "../lib/types";
import { Badge, EmptyState, ErrorState, LoadingState } from "../components/ui";
import { PageHeading } from "../components/workspace-layout";

type Filters = { status: string; from: string; to: string };
const blankFilters: Filters = { status: "", from: "", to: "" };
const queryString = (filters: Filters, cursor?: string | null) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  if (cursor) query.set("cursor", cursor);
  return query.toString();
};

export function PaymentsPage() {
  const [draft, setDraft] = useState(blankFilters);
  const [filters, setFilters] = useState(blankFilters);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [data, setData] = useState<PaymentPage | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const cursor = cursors.at(-1);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setData(null);
    api<PaymentPage>(`/portal/payments?${queryString(filters, cursor)}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((problem) => { if (!controller.signal.aborted) setError(problem.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [filters, cursor, refresh]);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setActionError("The start date must be before the end date."); return;
    }
    setActionError(""); setCursors([null]); setFilters({ ...draft });
  };
  const exportList = async () => {
    setBusy("export"); setActionError("");
    try {
      const response = await apiResponse(`/portal/payments-export?${queryString(filters)}`);
      downloadBlob(await response.blob(), "zefohr-payment-history.csv");
    } catch (problem) { setActionError(problem instanceof Error ? problem.message : "Export failed."); }
    finally { setBusy(""); }
  };
  const invoice = async (invoiceNo: string) => {
    setBusy(invoiceNo); setActionError("");
    try { await downloadInvoice(invoiceNo); }
    catch (problem) { setActionError(problem instanceof Error ? problem.message : "Could not download invoice."); }
    finally { setBusy(""); }
  };

  return <>
    <PageHeading title="Payment history" description="A record of your subscription payments, fetched securely from the platform." />
    <section className="payments-panel">
      <div className="payments-header"><div><h2>Recent transactions</h2><p>Amounts are displayed in the transaction currency</p></div><button className="secondary-button" onClick={() => void exportList()} disabled={Boolean(busy) || loading || !data?.items.length}><Download size={14} />{busy === "export" ? "Exporting…" : "Export CSV"}</button></div>
      <form className="payment-filters" onSubmit={apply}>
        <label>Status<select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}><option value="">All statuses</option>{["created", "pending", "success", "failed", "refunded"].map((status) => <option key={status} value={status}>{titleCase(status)}</option>)}</select></label>
        <label>From<input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
        <label>To<input type="date" min={draft.from || undefined} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        <button type="submit" className="secondary-button"><Filter size={14} />Apply filters</button>
        {(filters.status || filters.from || filters.to) && <button type="button" className="text-link" onClick={() => { setDraft(blankFilters); setFilters(blankFilters); setCursors([null]); setActionError(""); }}>Clear</button>}
      </form>
      {actionError && <p className="error-banner" role="alert">{actionError}</p>}
      {loading ? <LoadingState label="Loading payments…" /> : error ? <ErrorState message={error} retry={() => setRefresh((n) => n + 1)} /> : !data?.items.length ? <EmptyState title="No matching payments">There are no payment records for the selected filters.</EmptyState> : <div className="table-scroll">
        <table className="payments-table"><caption className="sr-only">Your subscription payment history</caption><thead><tr><th>Payment ID</th><th>Date</th><th>Plan</th><th>Amount</th><th>Tax</th><th>Total</th><th>Status</th><th>Method</th><th>Invoice</th></tr></thead><tbody>{data.items.map((payment) => <tr key={payment.payment_id} onClick={() => setSelected(payment.payment_id)}>
          <td><button className="payment-reference" onClick={() => setSelected(payment.payment_id)}><FileText size={14} />{payment.payment_id}</button>{payment.test_mode && <span className="test-label">TEST MODE</span>}</td>
          <td>{formatDate(payment.date)}</td><td>{payment.plan}</td><td>{formatMoney(payment.amount_minor, payment.currency)}</td><td>{formatMoney(payment.tax_minor, payment.currency)}</td><td className="payment-total">{formatMoney(payment.total_minor, payment.currency)}</td><td><Badge status={payment.status} /></td><td>{payment.method ?? "—"}</td><td>{payment.invoice_no ? <button className="icon-button" aria-label={`Download invoice ${payment.invoice_no}`} disabled={Boolean(busy)} onClick={(event) => { event.stopPropagation(); void invoice(payment.invoice_no!); }}><Download size={16} /></button> : "—"}</td>
        </tr>)}</tbody></table>
      </div>}
      <div className="pagination"><span>{data?.items.length ?? 0} records · Page {cursors.length}</span><div><button className="icon-button" aria-label="Previous page" disabled={cursors.length === 1 || loading} onClick={() => setCursors((list) => list.slice(0, -1))}><ChevronLeft size={18} /></button><button className="icon-button" aria-label="Next page" disabled={!data?.next_cursor || loading} onClick={() => setCursors((list) => [...list, data!.next_cursor])}><ChevronRight size={18} /></button></div></div>
    </section>
    {selected && <PaymentDrawer paymentId={selected} onClose={() => setSelected(null)} />}
  </>;
}

function PaymentDrawer({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<PaymentDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const controller = new AbortController();
    api<PaymentDetail>(`/portal/payments/${encodeURIComponent(paymentId)}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setDetail(result); })
      .catch((problem) => { if (!controller.signal.aborted) setError(problem.message); });
    return () => { controller.abort(); dialog?.close(); };
  }, [paymentId]);
  const download = async () => {
    if (!detail?.invoice_no) return;
    setBusy(true); setError("");
    try { await downloadInvoice(detail.invoice_no); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "Download failed."); }
    finally { setBusy(false); }
  };
  return <dialog ref={ref} className="payment-drawer" aria-labelledby="payment-detail-heading" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="drawer-header"><div><span className="eyebrow">Transaction detail</span><h2 id="payment-detail-heading">{paymentId}</h2></div><button className="icon-button" aria-label="Close payment details" onClick={onClose} autoFocus><X size={21} /></button></div>
    {error && <p className="error-banner" role="alert">{error}</p>}
    {!detail && !error ? <LoadingState /> : detail && <div className="drawer-content">
      <Badge status={detail.status} />
      {detail.test_mode && <p className="warning-banner">TEST MODE — payment simulation. No real funds were collected.</p>}
      <strong className="drawer-total">{formatMoney(detail.total_minor, detail.currency)}</strong>
      <dl className="detail-list">{[
        ["Date", formatDate(detail.date)], ["Plan", detail.plan],
        ["Billing period", titleCase(detail.billing_period)],
        ["Amount", formatMoney(detail.amount_minor, detail.currency)],
        ["Tax", formatMoney(detail.tax_minor, detail.currency)],
        ["Total", formatMoney(detail.total_minor, detail.currency)],
        ["Method", detail.method ?? "Not recorded"],
        ["Provider", titleCase(detail.provider)],
        ["Provider reference", detail.provider_reference ?? "Not recorded"],
        ["Period start", formatDate(detail.period_start)],
        ["Period end", formatDate(detail.period_end)],
        ["Invoice", detail.invoice_no ?? "Not issued"],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {detail.failure_reason && <div className="error-banner"><strong>Failure reason</strong><p>{detail.failure_reason}</p></div>}
      {detail.invoice_no && <button className="primary-button" onClick={() => void download()} disabled={busy}><Download size={16} />{busy ? "Downloading…" : "Download invoice PDF"}</button>}
    </div>}
  </dialog>;
}
