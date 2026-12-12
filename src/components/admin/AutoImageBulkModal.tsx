import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { Product } from '../../types';
import { formatCurrency } from '../../lib/format';
import { resolveProductDisplayNames } from '../../lib/bilingualDisplay';
import { compressImageToFreeDataUrl, isSupportedImageFile } from '../../lib/imageCompression';
import { registerBackAction } from '../../lib/capacitorBridge';
import { formatReadableFirebaseError } from '../../lib/productUnits';
import {
  findFreeProductImages,
  prepareFreeImageCandidateForSave,
  scanMissingProductImages,
  type BulkMissingScanRow,
} from '../../lib/freeProductImages';
import { updateProductImageOnly } from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';
import { StoreImage } from '../StoreImage';

interface AutoImageBulkModalProps {
  isOpen: boolean;
  onClose: () => void;
  missingProducts: Product[];
  allProducts: Product[];
  canUploadPhotos: boolean;
  actor: ActorAuditInfo;
  onCompleted: (message: string, isError?: boolean) => void;
}

export const AutoImageBulkModal: React.FC<AutoImageBulkModalProps> = ({
  isOpen,
  onClose,
  missingProducts,
  allProducts,
  canUploadPhotos,
  actor,
  onCompleted,
}) => {
  const [rows, setRows] = useState<BulkMissingScanRow[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{
    processed: number;
    total: number;
    currentName: string;
  }>({ processed: 0, total: 0, currentName: '' });
  const [applying, setApplying] = useState(false);
  const [applyProgress, setApplyProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [modalError, setModalError] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [uploadTargetId, setUploadTargetId] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const activeRunIdRef = useRef(0);

  const runScan = async () => {
    const runId = ++activeRunIdRef.current;
    setModalError(null);
    if (missingProducts.length === 0) {
      setRows([]);
      setScanning(false);
      return;
    }

    setScanning(true);
    setScanProgress({ processed: 0, total: missingProducts.length, currentName: '' });
    try {
      const scanned = await scanMissingProductImages({
        missingProducts,
        allProducts,
        onProgress: (info) => {
          if (activeRunIdRef.current === runId) {
            setScanProgress(info);
          }
        },
      });
      if (activeRunIdRef.current === runId) {
        setRows(scanned);
      }
    } catch (err: unknown) {
      if (activeRunIdRef.current === runId) {
        setModalError(formatReadableFirebaseError(err));
      }
    } finally {
      if (activeRunIdRef.current === runId) {
        setScanning(false);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) {
      activeRunIdRef.current += 1;
      return;
    }
    void runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    return registerBackAction(() => {
      if (!applying) {
        onClose();
      }
      return true;
    });
  }, [isOpen, applying, onClose]);

  const approvedRows = useMemo(
    () =>
      rows.filter(
        (r) => r.approved && Boolean(r.customFileDataUrl || r.selectedCandidate?.url)
      ),
    [rows]
  );

  const matchedCount = useMemo(
    () => rows.filter((r) => Boolean(r.customFileDataUrl || r.selectedCandidate?.url)).length,
    [rows]
  );

  if (!isOpen) return null;

  const toggleApproveRow = (productId: string) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.product.id !== productId) return row;
        const hasImg = Boolean(row.customFileDataUrl || row.selectedCandidate?.url);
        if (!hasImg) return row;
        return { ...row, approved: !row.approved, error: undefined };
      })
    );
  };

  const handleFindAnotherForRow = async (row: BulkMissingScanRow) => {
    if (busyRowId || applying) return;
    const pid = row.product.id;

    // Cycle within already loaded candidates if more exist
    if (!row.customFileDataUrl && row.searchResult.candidates.length > row.candidateIndex + 1) {
      const nextIdx = row.candidateIndex + 1;
      setRows((prev) =>
        prev.map((r) =>
          r.product.id === pid
            ? {
                ...r,
                candidateIndex: nextIdx,
                selectedCandidate: r.searchResult.candidates[nextIdx] || null,
                approved: true,
                error: undefined,
              }
            : r
        )
      );
      return;
    }

    // Otherwise run fresh external free search skipping cache
    setBusyRowId(pid);
    try {
      const fresh = await findFreeProductImages({
        productName: row.product.name,
        categoryName: row.product.categoryName,
        existingProducts: allProducts,
        includeExternalSources: true,
        skipLocalCache: true,
        limit: 8,
      });

      setRows((prev) =>
        prev.map((r) => {
          if (r.product.id !== pid) return r;
          const candidates = fresh.candidates;
          if (candidates.length === 0) {
            return {
              ...r,
              searchResult: fresh,
              selectedCandidate: null,
              candidateIndex: 0,
              customFileDataUrl: undefined,
              approved: false,
            };
          }
          const nextIdx =
            r.selectedCandidate && candidates.length > 1
              ? (candidates.findIndex((c) => c.url === r.selectedCandidate?.url) + 1) %
                candidates.length
              : 0;
          return {
            ...r,
            searchResult: fresh,
            candidateIndex: nextIdx,
            selectedCandidate: candidates[nextIdx] || candidates[0],
            customFileDataUrl: undefined,
            approved: true,
            error: undefined,
          };
        })
      );
    } finally {
      setBusyRowId(null);
    }
  };

  const handleCustomPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = uploadTargetId;
    e.target.value = '';
    setUploadTargetId(null);
    if (!file || !targetId) return;

    if (!isSupportedImageFile(file)) {
      setModalError('Please choose a JPG, PNG, or WebP image file.');
      return;
    }

    setBusyRowId(targetId);
    setModalError(null);
    try {
      const compressed = await compressImageToFreeDataUrl(file, { target: 'product' });
      setRows((prev) =>
        prev.map((r) =>
          r.product.id === targetId
            ? {
                ...r,
                customFileDataUrl: compressed.dataUrl,
                approved: true,
                error: undefined,
              }
            : r
        )
      );
    } catch (err: unknown) {
      setModalError(formatReadableFirebaseError(err));
    } finally {
      setBusyRowId(null);
    }
  };

  const handleApproveAllMatched = () => {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        approved: Boolean(r.customFileDataUrl || r.selectedCandidate?.url),
      }))
    );
  };

  const handleSkipAll = () => {
    setRows((prev) => prev.map((r) => ({ ...r, approved: false })));
  };

  const handleApplyApproved = async () => {
    if (approvedRows.length === 0 || applying) return;
    setModalError(null);
    setApplying(true);
    setApplyProgress({ done: 0, total: approvedRows.length });

    let updatedCount = 0;
    let skippedExistingCount = 0;
    let failedCount = 0;

    for (let i = 0; i < approvedRows.length; i += 1) {
      const row = approvedRows[i];
      setApplyProgress({ done: i, total: approvedRows.length });

      try {
        let finalUrl = row.customFileDataUrl || '';
        if (!finalUrl && row.selectedCandidate) {
          const prepared = await prepareFreeImageCandidateForSave({
            candidate: row.selectedCandidate,
            productName: row.product.name,
          });
          finalUrl = prepared.imageUrl;
        }

        if (!finalUrl) {
          failedCount += 1;
          continue;
        }

        const outcome = await updateProductImageOnly({
          productId: row.product.id,
          imageUrl: finalUrl,
          onlyIfMissing: true,
          actor,
          productName: row.product.name,
        });

        if (outcome === 'updated') {
          updatedCount += 1;
          setRows((prev) => prev.filter((r) => r.product.id !== row.product.id));
        } else {
          skippedExistingCount += 1;
          setRows((prev) => prev.filter((r) => r.product.id !== row.product.id));
        }
      } catch (err: unknown) {
        failedCount += 1;
        const msg = formatReadableFirebaseError(err);
        setRows((prev) =>
          prev.map((r) => (r.product.id === row.product.id ? { ...r, error: msg } : r))
        );
      }
    }

    setApplyProgress({ done: approvedRows.length, total: approvedRows.length });
    setApplying(false);

    if (failedCount === 0) {
      const extra =
        skippedExistingCount > 0 ? ` (${skippedExistingCount} kept existing photo)` : '';
      onCompleted(
        `Added ${updatedCount} approved free product photo(s) without modifying prices, stock, or names.${extra}`
      );
      onClose();
    } else {
      setModalError(
        `Saved ${updatedCount} photo(s), while ${failedCount} item(s) could not be saved. Review any red row below.`
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-white">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#0F5132]" />
              <h2 className="text-lg font-bold text-slate-900">
                Auto Add Missing Product Images
              </h2>
            </div>
            <p className="text-xs text-slate-600 mt-1">
              100% free food-first grocery image matching (Wikipedia, TheMealDB, Wikimedia Commons &amp; Open Food Facts). Review and approve suggested food photos below — existing product photos, prices, names, and stock are never modified.
            </p>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
            aria-label="Close bulk image review"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <input
          ref={uploadInputRef}
          type="file"
          accept="image/*"
          onChange={handleCustomPhotoSelected}
          className="hidden"
        />

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50/60">
          {modalError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{modalError}</span>
            </div>
          )}

          {missingProducts.length === 0 && !scanning ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-8 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-[#0F5132] mx-auto" />
              <p className="text-sm font-bold text-slate-900">
                All Active Products Already Have Photos
              </p>
              <p className="text-xs text-slate-600">
                Every active product in your catalog already has an assigned image.
              </p>
            </div>
          ) : scanning ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-[#0F5132] animate-spin mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  Searching Free Product Images ({scanProgress.processed} / {scanProgress.total})
                </p>
                {scanProgress.currentName && (
                  <p className="text-xs text-slate-500">
                    Matching: <span className="font-semibold text-slate-800">{scanProgress.currentName}</span>
                  </p>
                )}
              </div>
              <div className="max-w-md mx-auto w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F5132] transition-all"
                  style={{
                    width: `${
                      scanProgress.total > 0
                        ? Math.round((scanProgress.processed / scanProgress.total) * 100)
                        : 15
                    }%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <>
              {/* Review Controls Bar */}
              <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="text-xs text-slate-700 font-medium tabular-nums">
                  <span className="font-bold text-slate-900">{rows.length}</span> missing-photo item(s) ·{' '}
                  <span className="font-bold text-[#0F5132]">{matchedCount}</span> matched ·{' '}
                  <span className="font-bold text-slate-900">{approvedRows.length}</span> approved to save
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={applying || matchedCount === 0}
                    onClick={handleApproveAllMatched}
                    className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 disabled:opacity-50"
                  >
                    Approve All Matched ({matchedCount})
                  </button>
                  <button
                    type="button"
                    disabled={applying || approvedRows.length === 0}
                    onClick={handleSkipAll}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Skip All
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => void runScan()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Rescan
                  </button>
                </div>
              </div>

              {/* Product Rows */}
              <div className="space-y-2.5">
                {rows.map((row) => {
                  const previewUrl = row.customFileDataUrl || row.selectedCandidate?.thumbnailUrl;
                  const disp = resolveProductDisplayNames(row.product);
                  const isBusy = busyRowId === row.product.id;

                  return (
                    <div
                      key={row.product.id}
                      className={`rounded-xl border bg-white p-3.5 flex flex-col sm:flex-row sm:items-center gap-3.5 transition-colors ${
                        row.error
                          ? 'border-red-300 bg-red-50/40'
                          : row.approved && previewUrl
                            ? 'border-emerald-300'
                            : 'border-slate-200'
                      }`}
                    >
                      {/* Thumbnail */}
                      <div className="w-20 h-20 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0 relative flex items-center justify-center">
                        {isBusy ? (
                          <Loader2 className="w-5 h-5 text-[#0F5132] animate-spin" />
                        ) : previewUrl ? (
                          <StoreImage
                            src={previewUrl}
                            alt={row.product.name}
                            fallbackLabel={row.product.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="text-slate-400 flex flex-col items-center p-1.5 text-center">
                            <ImagePlus className="w-5 h-5 mb-0.5" />
                            <span className="text-[10px]">No Match</span>
                          </div>
                        )}
                      </div>

                      {/* Details */}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold text-slate-900 truncate">
                            {row.product.name}
                          </h3>
                          {disp.bn && disp.bn !== row.product.name && (
                            <span className="text-xs font-medium text-[#0F5132]">
                              ({disp.bn})
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 font-mono tabular-nums">
                          {row.product.categoryName || 'General'} ·{' '}
                          {formatCurrency(row.product.sellingPrice)} · Stock:{' '}
                          {row.product.stock} {row.product.unit}
                        </p>
                        {row.customFileDataUrl ? (
                          <p className="text-[11px] font-semibold text-[#0F5132]">
                            Owner uploaded replacement photo
                          </p>
                        ) : row.selectedCandidate ? (
                          <div className="space-y-0.5">
                            <p className="text-[11px] font-semibold text-[#0F5132] truncate">
                              Suggested Food Image: {row.searchResult.canonicalLabel}
                              {row.searchResult.categoryLabel ? ` · ${row.searchResult.categoryLabel}` : ''}
                            </p>
                            <p className="text-[11px] text-slate-600 truncate">
                              Source: <strong className="text-slate-800">{row.selectedCandidate.sourceLabel}</strong>
                              {row.selectedCandidate.title ? ` · ${row.selectedCandidate.title}` : ''}
                              {row.searchResult.candidates.length > 1
                                ? ` (${row.candidateIndex + 1}/${row.searchResult.candidates.length})`
                                : ''}
                            </p>
                          </div>
                        ) : (
                          <p className="text-[11px] text-amber-800">
                            {row.searchResult.reason ||
                              'No confident food match found — showing clean placeholder safely.'}
                          </p>
                        )}
                        {row.error && (
                          <p className="text-[11px] font-medium text-red-700">{row.error}</p>
                        )}
                      </div>

                      {/* Controls */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={applying || isBusy || !previewUrl}
                          onClick={() => toggleApproveRow(row.product.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold min-h-[38px] whitespace-nowrap border transition-colors ${
                            row.approved && previewUrl
                              ? 'border-[#0F5132] bg-[#0F5132] text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          {row.approved && previewUrl ? 'Approved' : 'Approve'}
                        </button>

                        <button
                          type="button"
                          disabled={applying || isBusy}
                          onClick={() => void handleFindAnotherForRow(row)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px] whitespace-nowrap disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Find Another Food Image
                        </button>

                        {canUploadPhotos && (
                          <button
                            type="button"
                            disabled={applying || isBusy}
                            onClick={() => {
                              setUploadTargetId(row.product.id);
                              uploadInputRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px] whitespace-nowrap disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Replace
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-[11px] text-slate-500">
            Safe update: writes only to missing <span className="font-mono">imageUrl</span> fields. Prices, stock, names &amp; existing photos remain untouched.
          </p>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[42px] disabled:opacity-50"
            >
              {missingProducts.length === 0 ? 'Close' : 'Cancel'}
            </button>
            {missingProducts.length > 0 && (
              <button
                type="button"
                disabled={scanning || applying || approvedRows.length === 0}
                onClick={() => void handleApplyApproved()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-[#0F5132] text-xs font-bold text-white hover:bg-[#0c4228] min-h-[42px] disabled:opacity-50 whitespace-nowrap"
              >
                {applying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving {applyProgress.done} / {applyProgress.total}...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Apply Approved Images ({approvedRows.length})
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
