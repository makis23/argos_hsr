// apps/client/src/modules/dev-tools/issue-analysis/components/AffectedProductsModal.tsx
//
// Every product behind the issue, from the latest Merchant Center BigQuery snapshot, with its
// item-level issues, when it was disapproved and what changed just before — so the analyst can
// check products without opening Merchant Center. Shows real values (never sent to a model).

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ChevronDown, Copy, ExternalLink, Search, X } from 'lucide-react';
import type { IssueAffectedProduct, IssueLandingPageCheck, IssueProductsResult } from '@argos/types';
import { useIssueAnalysisApi } from '../ApiContext';
import { BADGE, INPUT, MUTED_BADGE, TH_TEXT } from '../format';

export interface AffectedProductsModalProps {
  fingerprint: string;
  isOpen: boolean;
  onClose: () => void;
}

const PAGE = 200;
const SUB = 'text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark';
const CELL = 'px-3 py-2 align-top text-body-xs font-inter text-text-primary dark:text-text-primary-dark';
const SELECT = `h-9 pl-3 pr-8 appearance-none ${INPUT} text-text-subtitle dark:text-text-subtitle-dark`;

/** Fetches and renders the landing page on demand; results for the context examples are cached server-side. */
function SitePriceCell({ fingerprint, product }: { fingerprint: string; product: IssueAffectedProduct }) {
  const api = useIssueAnalysisApi();
  const [check, setCheck] = useState<IssueLandingPageCheck | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    try {
      setCheck(await api.checkLandingPage(fingerprint, product.productId));
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (!product.link) return <span className={SUB}>no link</span>;
  if (!check) {
    return (
      <div>
        <button type="button" onClick={run} disabled={loading} className="text-body-xs font-inter text-brand-primary hover:underline disabled:opacity-50">
          {loading ? 'Checking… (up to ~45 s)' : 'Check site'}
        </button>
        {error && <p className="text-brand-error dark:text-brand-error-dark">{error}</p>}
      </div>
    );
  }

  const tone = (ok: boolean | null) =>
    ok === null ? SUB : ok ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark';
  return (
    <div className="flex flex-col gap-0.5">
      <p>
        <span className={SUB}>markup </span>{check.markupPrices.join(', ') || '—'}
        {check.markupMatchesFeed !== null && <span className={tone(check.markupMatchesFeed)}> {check.markupMatchesFeed ? '= feed' : '≠ feed'}</span>}
      </p>
      <p>
        <span className={SUB}>visible </span>
        {check.renderedPrices === null ? <span className={SUB}>not rendered</span> : (check.renderedPriceLabels.slice(0, 2).join(' · ') || check.renderedPrices.slice(0, 3).join(', ') || '—')}
        {check.renderedShowsFeedPrice !== null && (
          <span className={tone(check.renderedShowsFeedPrice)}> {check.renderedShowsFeedPrice ? 'shows feed price' : 'feed price not shown'}</span>
        )}
      </p>
      {check.error && <p className="text-brand-error dark:text-brand-error-dark">{check.error}</p>}
      <p className={SUB}>checked {new Date(check.checkedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC</p>
    </div>
  );
}

function ProductRow({ fingerprint, product }: { fingerprint: string; product: IssueAffectedProduct }) {
  const [copied, setCopied] = useState(false);
  const disapproving = product.issues.filter(i => product.disapprovedCodes.includes(i.code));
  const other = product.issues.filter(i => !product.disapprovedCodes.includes(i.code));

  function copyOfferId() {
    navigator.clipboard?.writeText(product.offerId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => undefined);
  }

  return (
    <tr className="border-b border-divider dark:border-divider-dark last:border-b-0">
      <td className={`${CELL} w-14`}>
        {product.imageLink ? (
          <img src={product.imageLink} alt="" loading="lazy" className="w-12 h-12 object-contain rounded bg-white border border-divider dark:border-divider-dark" />
        ) : (
          <div className="w-12 h-12 rounded bg-ui-sidebar dark:bg-ui-sidebar-dark" />
        )}
      </td>
      <td className={`${CELL} min-w-[260px] max-w-[360px]`}>
        <p className="font-semibold break-words">{product.title ?? '—'}</p>
        <div className="flex items-center gap-1.5 mt-0.5">
          <button type="button" onClick={copyOfferId} className={`${SUB} font-mono inline-flex items-center gap-1 hover:text-brand-primary`} title="Copy offer id">
            {product.offerId} <Copy size={11} />
          </button>
          {copied && <span className="text-body-xs text-brand-success dark:text-brand-success-dark">copied</span>}
        </div>
        {product.link && (
          <a href={product.link} target="_blank" rel="noopener noreferrer" className="text-body-xs font-inter text-brand-primary hover:underline inline-flex items-center gap-1 mt-0.5 break-all">
            Landing page <ExternalLink size={11} />
          </a>
        )}
      </td>
      <td className={`${CELL} whitespace-nowrap`}>
        {product.targetCountry ?? product.feedLabel ?? '—'}
        <p className={SUB}>{product.channel ?? ''}</p>
      </td>
      <td className={`${CELL} whitespace-nowrap`}>
        {product.price ?? '—'}
        {product.salePrice && <p className="text-brand-success dark:text-brand-success-dark">sale {product.salePrice}</p>}
        {(product.salePriceStart || product.salePriceEnd) && (
          <p className={SUB}>{product.salePriceStart?.slice(0, 10) ?? '…'} → {product.salePriceEnd?.slice(0, 10) ?? '…'}</p>
        )}
        <p className={SUB}>{product.availability ?? ''}</p>
      </td>
      <td className={`${CELL} min-w-[220px] max-w-[300px]`}>
        <SitePriceCell fingerprint={fingerprint} product={product} />
      </td>
      <td className={`${CELL} min-w-[240px] max-w-[340px]`}>
        {disapproving.map((i, n) => (
          <div key={`d${n}`} className="mb-1" title={i.detailedDescription ?? undefined}>
            <span className={`${BADGE} bg-brand-error/10 dark:bg-brand-error-dark/10 text-brand-error dark:text-brand-error-dark mr-1`}>{i.code}</span>
            <span>{i.shortDescription}</span>
            {i.attributeName && <span className={SUB}> · {i.attributeName}</span>}
            {i.applicableCountries.length > 0 && <span className={SUB}> · {i.applicableCountries.join(', ')}</span>}
            {i.documentation && (
              <a href={i.documentation} target="_blank" rel="noopener noreferrer" className="ml-1 text-brand-primary inline-flex align-middle" title="Google help">
                <ExternalLink size={11} />
              </a>
            )}
          </div>
        ))}
        {other.length > 0 && (
          <p className={SUB} title={other.map(i => `${i.code}: ${i.shortDescription ?? ''}`).join('\n')}>
            +{other.length} other issue{other.length === 1 ? '' : 's'}: {other.map(i => i.code).join(', ')}
          </p>
        )}
      </td>
      <td className={`${CELL} whitespace-nowrap`}>{product.disapprovedSince ?? (product.disapprovedCodes.length ? 'before history' : '—')}</td>
      <td className={`${CELL} min-w-[200px] max-w-[320px]`}>
        {product.changesBeforeDisapproval.length === 0 ? <span className={SUB}>—</span> : product.changesBeforeDisapproval.map(c => (
          <p key={c.attribute} className="break-words">
            <span className="font-semibold">{c.attribute}</span>: <span className={SUB}>{c.before ?? '∅'}</span> → {c.after ?? '∅'}
          </p>
        ))}
      </td>
    </tr>
  );
}

function ModalBody({ fingerprint, onClose }: { fingerprint: string; onClose: () => void }) {
  const api = useIssueAnalysisApi();
  const [result, setResult] = useState<IssueProductsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [code, setCode] = useState('');
  const [country, setCountry] = useState('');
  const [changedOnly, setChangedOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    api.getProducts(fingerprint).then(setResult).catch(err => setError(err.message));
  }, [fingerprint, api]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const data = result?.products ?? null;
  const all = data?.products ?? [];

  const codes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of all) for (const c of (data?.mode === 'listed' ? p.issues.map(i => i.code) : p.disapprovedCodes)) counts.set(c, (counts.get(c) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [all, data?.mode]);

  const countries = useMemo(() => [...new Set(all.map(p => p.targetCountry ?? p.feedLabel ?? '').filter(Boolean))].sort(), [all]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return all.filter(p =>
      (!term || p.offerId.toLowerCase().includes(term) || (p.title ?? '').toLowerCase().includes(term)) &&
      (!code || p.disapprovedCodes.includes(code) || p.issues.some(i => i.code === code)) &&
      (!country || (p.targetCountry ?? p.feedLabel) === country) &&
      (!changedOnly || p.changesBeforeDisapproval.length > 0),
    );
  }, [all, search, code, country, changedOnly]);

  useEffect(() => setLimit(PAGE), [search, code, country, changedOnly]);

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-6" onClick={onClose}>
      <div
        className="bg-ui-background dark:bg-ui-background-dark rounded-xl shadow-2xl w-full max-w-[1400px] max-h-[88vh] flex flex-col overflow-hidden border border-border dark:border-border-dark"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-border dark:border-border-dark">
          <div>
            <h2 className="text-body-md font-semibold font-inter text-text-primary dark:text-text-primary-dark">
              {data?.mode === 'listed' ? 'Products in this issue' : 'Disapproved products'}
            </h2>
            {data && (
              <p className={SUB}>
                Merchant Center {data.merchantId} · snapshot {data.snapshotDate} · {data.total.toLocaleString('en-US')} product{data.total === 1 ? '' : 's'}
                {data.truncated ? ` (showing the first ${all.length.toLocaleString('en-US')})` : ''} · onset and changes from the last {data.historyDays} days
              </p>
            )}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md hover:bg-ui-sidebar dark:hover:bg-ui-sidebar-dark transition-colors" aria-label="Close">
            <X size={18} className="text-text-subtitle dark:text-text-subtitle-dark" />
          </button>
        </div>

        {error && (
          <div className="mx-6 mt-4 px-4 py-3 bg-brand-error/10 dark:bg-brand-error-dark/10 rounded-lg flex items-center gap-2">
            <AlertCircle size={15} className="text-brand-error dark:text-brand-error-dark" />
            <span className="text-body-sm font-inter text-brand-error dark:text-brand-error-dark">{error}</span>
          </div>
        )}
        {result?.note && <p className="mx-6 mt-3 text-body-xs font-inter text-brand-warning dark:text-brand-warning-dark">{result.note}</p>}
        {!result && !error && <p className={`${SUB} px-6 py-10`}>Loading products from BigQuery…</p>}

        {data && (
          <>
            <div className="flex flex-wrap items-center gap-2 px-6 py-3">
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Offer id or title…" className={`w-64 h-9 pl-9 pr-3 ${INPUT}`} />
              </div>
              <div className="relative">
                <select value={code} onChange={e => setCode(e.target.value)} className={`${SELECT} w-72`}>
                  <option value="">All issue codes</option>
                  {codes.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
                </select>
                <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
              </div>
              {countries.length > 1 && (
                <div className="relative">
                  <select value={country} onChange={e => setCountry(e.target.value)} className={`${SELECT} w-36`}>
                    <option value="">All countries</option>
                    {countries.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-subtitle dark:text-text-subtitle-dark pointer-events-none" />
                </div>
              )}
              <label className="flex items-center gap-2 text-body-xs font-inter text-text-subtitle dark:text-text-subtitle-dark cursor-pointer">
                <input type="checkbox" checked={changedOnly} onChange={e => setChangedOnly(e.target.checked)} className="accent-brand-primary" />
                Only products that changed before disapproval
              </label>
              <span className={`${MUTED_BADGE} ml-auto`}>{filtered.length.toLocaleString('en-US')} shown</span>
            </div>

            <div className="flex-1 overflow-auto border-t border-border dark:border-border-dark">
              <table className="w-full">
                <thead>
                  <tr className="bg-ui-sidebar dark:bg-ui-sidebar-dark h-9 sticky top-0 z-10">
                    <th className={`${TH_TEXT} px-3 text-left`} />
                    <th className={`${TH_TEXT} px-3 text-left`}>Product</th>
                    <th className={`${TH_TEXT} px-3 text-left`}>Country</th>
                    <th className={`${TH_TEXT} px-3 text-left`}>Feed price · availability</th>
                    <th className={`${TH_TEXT} px-3 text-left`}>Site price</th>
                    <th className={`${TH_TEXT} px-3 text-left`}>Issues</th>
                    <th className={`${TH_TEXT} px-3 text-left`}>Disapproved since</th>
                    <th className={`${TH_TEXT} px-3 text-left`}>Changed just before</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, limit).map(p => <ProductRow key={p.productId} fingerprint={fingerprint} product={p} />)}
                </tbody>
              </table>
              {filtered.length > limit && (
                <div className="py-4 flex justify-center">
                  <button type="button" onClick={() => setLimit(l => l + PAGE)} className="text-body-sm font-inter text-brand-primary hover:underline">
                    Show {Math.min(PAGE, filtered.length - limit)} more
                  </button>
                </div>
              )}
              {filtered.length === 0 && <p className={`${SUB} py-10 text-center`}>No products match the filters.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function AffectedProductsModal({ fingerprint, isOpen, onClose }: AffectedProductsModalProps) {
  if (!isOpen) return null;
  return <ModalBody fingerprint={fingerprint} onClose={onClose} />;
}
