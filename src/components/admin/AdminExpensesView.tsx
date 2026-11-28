import React, { useMemo, useState } from 'react';
import { Edit3, History, Plus, Trash2, X } from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  type ActorAccessContext,
  type Expense,
  type ExpenseCategory,
  type OfflineSale,
  type Order,
} from '../../types';
import { formatCurrency, isSameDay, toDate, toISODateString } from '../../lib/format';
import { hasPerm } from '../../lib/permissions';
import { saveExpense, softDeleteExpense } from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';

interface AdminExpensesViewProps {
  expenses: Expense[];
  orders: Order[];
  offlineSales: OfflineSale[];
  actorId: string;
  access: ActorAccessContext;
}

export const AdminExpensesView: React.FC<AdminExpensesViewProps> = ({
  expenses,
  orders,
  offlineSales,
  actorId,
  access,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canManageExpenses = hasPerm(access, 'manageExpenses');
  const canViewProfit = hasPerm(access, 'viewProfitReports');
  const [showDeleted, setShowDeleted] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [historyTarget, setHistoryTarget] = useState<Expense | null>(null);

  const [category, setCategory] = useState<ExpenseCategory>('Product Purchase');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(toISODateString(new Date()));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibleExpenses = useMemo(
    () => expenses.filter((e) => (showDeleted ? true : !e.isDeleted)),
    [expenses, showDeleted]
  );

  const metrics = useMemo(() => {
    const now = new Date();
    const todayIso = toISODateString(now);
    const monthPrefix = todayIso.slice(0, 7);

    const activeExp = expenses.filter((e) => !e.isDeleted);
    const dailyExpenses = activeExp
      .filter((e) => e.expenseDate === todayIso)
      .reduce((s, e) => s + e.amount, 0);
    const monthlyExpenses = activeExp
      .filter((e) => e.expenseDate.startsWith(monthPrefix))
      .reduce((s, e) => s + e.amount, 0);
    const totalExpenses = activeExp.reduce((s, e) => s + e.amount, 0);

    // Revenue & COGS for Estimated Profit (this month & overall)
    const paidOnline = orders.filter((o) => o.status === 'Completed' && o.paymentStatus === 'Paid');
    const onlineRev = paidOnline.reduce((s, o) => s + o.totalAmount, 0);
    const onlineCogs = paidOnline.reduce(
      (s, o) => s + o.items.reduce((isum, i) => isum + (i.purchaseCost || 0) * i.quantity, 0),
      0
    );

    const offlineRev = offlineSales.reduce((s, o) => s + o.totalAmount, 0);
    const offlineCogs = offlineSales.reduce(
      (s, o) => s + o.items.reduce((isum, i) => isum + (i.purchaseCost || 0) * i.quantity, 0),
      0
    );

    const totalRevenue = onlineRev + offlineRev;
    const totalCogs = onlineCogs + offlineCogs;
    const nonPurchaseExpenses = activeExp
      .filter((e) => e.category !== 'Product Purchase')
      .reduce((s, e) => s + e.amount, 0);

    // Gross Profit - Operating Expenses (avoid double counting Product Purchase with COGS)
    const estimatedNetProfit = totalRevenue - totalCogs - nonPurchaseExpenses;

    const todayRev =
      paidOnline
        .filter((o) => isSameDay(toDate(o.paidAt || o.createdAt), now))
        .reduce((s, o) => s + o.totalAmount, 0) +
      offlineSales
        .filter((o) => isSameDay(toDate(o.createdAt), now))
        .reduce((s, o) => s + o.totalAmount, 0);

    return {
      dailyExpenses,
      monthlyExpenses,
      totalExpenses,
      totalRevenue,
      totalCogs,
      nonPurchaseExpenses,
      estimatedNetProfit,
      todayRev,
    };
  }, [expenses, orders, offlineSales]);

  const openNew = () => {
    setEditing(null);
    setCategory('Product Purchase');
    setTitle('');
    setAmount('');
    setExpenseDate(toISODateString(new Date()));
    setNote('');
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (e: Expense) => {
    setEditing(e);
    setCategory(e.category);
    setTitle(e.title);
    setAmount(String(e.amount));
    setExpenseDate(e.expenseDate);
    setNote(e.note || '');
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      setError('Expense amount must be greater than 0.');
      return;
    }
    setSaving(true);
    try {
      await saveExpense({
        existing: editing || undefined,
        category,
        title,
        amount: val,
        expenseDate,
        note,
        actorId,
        actor,
      });
      setModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Expenses &amp; Profit</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Record store expenses with edit/delete audit history and calculate estimated profit
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowDeleted(!showDeleted)}
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {showDeleted ? 'Hide Deleted' : 'Show Deleted History'}
          </button>
          {canManageExpenses && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228]"
            >
              <Plus className="w-4 h-4" />
              Record Expense
            </button>
          )}
        </div>
      </div>

      {/* Profit & Expense Summary */}
      <div className={`grid grid-cols-2 ${canViewProfit ? 'lg:grid-cols-4' : 'lg:grid-cols-2'} gap-4`}>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Today&apos;s Expenses</p>
          <p className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(metrics.dailyExpenses)}
          </p>
          {canViewProfit && (
            <p className="text-[11px] text-slate-500 mt-1">Today&apos;s sales: {formatCurrency(metrics.todayRev)}</p>
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">This Month&apos;s Expenses</p>
          <p className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(metrics.monthlyExpenses)}
          </p>
        </div>
        {canViewProfit && (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Cost of Goods Sold (COGS)</p>
              <p className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrency(metrics.totalCogs)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Operating exp: {formatCurrency(metrics.nonPurchaseExpenses)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Estimated Net Profit</p>
              <p
                className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
                  metrics.estimatedNetProfit >= 0 ? 'text-[#0F5132]' : 'text-red-700'
                }`}
              >
                {formatCurrency(metrics.estimatedNetProfit)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Revenue {formatCurrency(metrics.totalRevenue)} − COGS − OpEx
              </p>
            </div>
          </>
        )}
      </div>

      {/* Expense Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {visibleExpenses.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            No expenses recorded yet. Click &ldquo;Record Expense&rdquo; to log stock purchases, rent, or bills.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleExpenses.map((e) => (
                  <tr key={e.id} className={e.isDeleted ? 'bg-red-50/40 opacity-65' : 'hover:bg-slate-50'}>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {e.expenseDate}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800 whitespace-nowrap">{e.category}</td>
                    <td className="py-3 px-4 text-slate-900">
                      <span className="font-semibold">{e.title}</span>
                      {e.isDeleted && <span className="ml-2 text-red-700 font-semibold">(Deleted)</span>}
                      {e.note && <p className="text-slate-500 text-[11px]">{e.note}</p>}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {formatCurrency(e.amount)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setHistoryTarget(e)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
                          title="View audit history"
                        >
                          <History className="w-4 h-4" />
                        </button>
                        {!e.isDeleted && canManageExpenses && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(e)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
                              title="Edit expense"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => softDeleteExpense(e, actor)}
                              className="p-1.5 text-slate-500 hover:text-red-700 rounded-lg"
                              title="Delete expense"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900">
                {editing ? 'Edit Expense Record' : 'Record New Expense'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4">
              {error && <div className="rounded-lg bg-red-50 p-3 text-xs text-red-800">{error}</div>}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expense Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title / Particulars</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Monthly Shop Electricity Bill"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Vendor or bill number"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#0F5132] text-xs font-semibold text-white hover:bg-[#0c4228]"
                >
                  {saving ? 'Saving...' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Expense Audit History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Audit History: {historyTarget.title}</h3>
              <button type="button" onClick={() => setHistoryTarget(null)} className="p-1 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 max-h-80 overflow-y-auto text-xs">
              {(historyTarget.history || []).map((h, i) => (
                <div key={i} className="border-b border-slate-100 pb-2.5 last:border-b-0">
                  <div className="flex justify-between font-semibold text-slate-900 capitalize">
                    <span>{h.action}</span>
                    <span className="font-mono text-slate-500">{new Date(h.changedAt).toLocaleString('en-IN')}</span>
                  </div>
                  <p className="text-slate-600 mt-0.5">{h.note}</p>
                  {h.previousAmount !== undefined && h.newAmount !== undefined && (
                    <p className="font-mono text-slate-700 mt-0.5">
                      {formatCurrency(h.previousAmount)} → {formatCurrency(h.newAmount)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
