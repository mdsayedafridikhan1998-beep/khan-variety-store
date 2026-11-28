import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { ActorAccessContext, Expense, OfflineSale, Order, Product, ShopSettings } from '../../types';
import {
  downloadBusinessReportPDF,
  downloadCSV,
  formatCurrency,
  toDate,
  toISODateString,
} from '../../lib/format';
import { hasAnyPerm, hasPerm } from '../../lib/permissions';

interface AdminReportsViewProps {
  orders: Order[];
  offlineSales: OfflineSale[];
  expenses: Expense[];
  products: Product[];
  shop: ShopSettings;
  access: ActorAccessContext;
}

type ReportKind = 'sales_summary' | 'online_sales' | 'offline_sales' | 'expenses' | 'stock' | 'best_selling';

export const AdminReportsView: React.FC<AdminReportsViewProps> = ({
  orders,
  offlineSales,
  expenses,
  products,
  shop,
  access,
}) => {
  const canViewSales = hasPerm(access, 'viewSalesReports');
  const canViewProfit = hasPerm(access, 'viewProfitReports');
  const canViewExpenses = hasAnyPerm(access, ['manageExpenses', 'viewProfitReports']);

  const availableReportKinds = useMemo<Array<[ReportKind, string]>>(() => {
    const list: Array<[ReportKind, string]> = [];
    if (canViewSales) {
      list.push(['sales_summary', 'Daily Summary']);
      list.push(['online_sales', 'Online Sales']);
      list.push(['offline_sales', 'Offline POS Sales']);
    }
    if (canViewExpenses) {
      list.push(['expenses', 'Expenses']);
    }
    if (canViewSales) {
      list.push(['best_selling', 'Best-Selling Products']);
    }
    list.push(['stock', 'Product Stock']);
    return list;
  }, [canViewSales, canViewExpenses]);

  const today = new Date();
  const thirtyAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);

  const [reportKind, setReportKind] = useState<ReportKind>(
    canViewSales ? 'sales_summary' : canViewExpenses ? 'expenses' : 'stock'
  );
  const [preset, setPreset] = useState<'today' | 'weekly' | 'monthly' | 'custom'>('monthly');
  const [startDate, setStartDate] = useState(toISODateString(thirtyAgo));
  const [endDate, setEndDate] = useState(toISODateString(today));

  useEffect(() => {
    if (!availableReportKinds.some(([k]) => k === reportKind) && availableReportKinds.length > 0) {
      setReportKind(availableReportKinds[0][0]);
    }
  }, [availableReportKinds, reportKind]);

  const applyPreset = (p: 'today' | 'weekly' | 'monthly') => {
    setPreset(p);
    const now = new Date();
    const end = toISODateString(now);
    if (p === 'today') {
      setStartDate(end);
      setEndDate(end);
    } else if (p === 'weekly') {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      setStartDate(toISODateString(s));
      setEndDate(end);
    } else {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toISODateString(s));
      setEndDate(end);
    }
  };

  const inRange = (d: Date) => {
    const iso = toISODateString(d);
    return iso >= startDate && iso <= endDate;
  };

  const analytics = useMemo(() => {
    const paidOnline = orders.filter(
      (o) => o.status === 'Completed' && o.paymentStatus === 'Paid' && inRange(toDate(o.paidAt || o.createdAt))
    );
    const posSales = offlineSales.filter((s) => inRange(toDate(s.createdAt)));
    const activeExp = expenses.filter((e) => !e.isDeleted && e.expenseDate >= startDate && e.expenseDate <= endDate);

    const onlineTotal = paidOnline.reduce((s, o) => s + o.totalAmount, 0);
    const offlineTotal = posSales.reduce((s, o) => s + o.totalAmount, 0);
    const expenseTotal = activeExp.reduce((s, e) => s + e.amount, 0);

    const onlineCogs = paidOnline.reduce(
      (s, o) => s + o.items.reduce((isum, i) => isum + (i.purchaseCost || 0) * i.quantity, 0),
      0
    );
    const offlineCogs = posSales.reduce(
      (s, o) => s + o.items.reduce((isum, i) => isum + (i.purchaseCost || 0) * i.quantity, 0),
      0
    );
    const nonPurchaseExp = activeExp
      .filter((e) => e.category !== 'Product Purchase')
      .reduce((s, e) => s + e.amount, 0);
    const estimatedProfit = onlineTotal + offlineTotal - (onlineCogs + offlineCogs) - nonPurchaseExp;

    // Best-selling products across online + offline
    const productMap = new Map<string, { name: string; unit: string; qty: number; revenue: number }>();
    const accumulate = (items: Order['items']) => {
      items.forEach((it) => {
        const cur = productMap.get(it.productId) || {
          name: it.productName,
          unit: it.unit,
          qty: 0,
          revenue: 0,
        };
        cur.qty += it.quantity;
        cur.revenue += it.lineTotal;
        productMap.set(it.productId, cur);
      });
    };
    paidOnline.forEach((o) => accumulate(o.items));
    posSales.forEach((s) => accumulate(s.items));
    const bestSelling = Array.from(productMap.values()).sort((a, b) => b.revenue - a.revenue);

    return {
      paidOnline,
      posSales,
      activeExp,
      onlineTotal,
      offlineTotal,
      totalSales: onlineTotal + offlineTotal,
      expenseTotal,
      estimatedProfit,
      bestSelling,
    };
  }, [orders, offlineSales, expenses, startDate, endDate]);

  const tableSpec = useMemo((): {
    title: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  } => {
    if (reportKind === 'online_sales') {
      return {
        title: 'Online Pickup Sales Report',
        headers: ['Order ID', 'Date', 'Customer', 'Mobile', 'Total (INR)'],
        rows: analytics.paidOnline.map((o) => [
          o.orderNumber,
          toISODateString(toDate(o.paidAt || o.createdAt)),
          o.customerName,
          o.customerMobile,
          o.totalAmount.toFixed(2),
        ]),
      };
    }
    if (reportKind === 'offline_sales') {
      return {
        title: 'Offline POS Sales Report',
        headers: ['Receipt #', 'Date', 'Customer', 'Items', 'Total (INR)'],
        rows: analytics.posSales.map((s) => [
          s.saleNumber,
          toISODateString(toDate(s.createdAt)),
          s.customerName || 'Walk-in',
          s.items.length,
          s.totalAmount.toFixed(2),
        ]),
      };
    }
    if (reportKind === 'expenses') {
      return {
        title: 'Business Expenses Report',
        headers: ['Date', 'Category', 'Title', 'Amount (INR)'],
        rows: analytics.activeExp.map((e) => [e.expenseDate, e.category, e.title, e.amount.toFixed(2)]),
      };
    }
    if (reportKind === 'stock') {
      return {
        title: 'Product Stock Valuation Report',
        headers: canViewProfit
          ? ['Product', 'Category', 'Unit', 'Stock', 'Cost Value (INR)', 'Retail Value (INR)']
          : ['Product', 'Category', 'Unit', 'Stock', 'Retail Value (INR)'],
        rows: products
          .filter((p) => !p.isArchived)
          .map((p) =>
            canViewProfit
              ? [
                  p.name,
                  p.categoryName,
                  p.unit,
                  p.stock,
                  (p.stock * p.purchaseCost).toFixed(2),
                  (p.stock * p.sellingPrice).toFixed(2),
                ]
              : [
                  p.name,
                  p.categoryName,
                  p.unit,
                  p.stock,
                  (p.stock * p.sellingPrice).toFixed(2),
                ]
          ),
      };
    }
    if (reportKind === 'best_selling') {
      return {
        title: 'Best-Selling Products Report',
        headers: ['Product', 'Unit', 'Units Sold', 'Revenue (INR)'],
        rows: analytics.bestSelling.map((b) => [b.name, b.unit, b.qty, b.revenue.toFixed(2)]),
      };
    }
    // sales_summary
    const dailyMap = new Map<string, { online: number; offline: number; expense: number }>();
    analytics.paidOnline.forEach((o) => {
      const k = toISODateString(toDate(o.paidAt || o.createdAt));
      const cur = dailyMap.get(k) || { online: 0, offline: 0, expense: 0 };
      cur.online += o.totalAmount;
      dailyMap.set(k, cur);
    });
    analytics.posSales.forEach((s) => {
      const k = toISODateString(toDate(s.createdAt));
      const cur = dailyMap.get(k) || { online: 0, offline: 0, expense: 0 };
      cur.offline += s.totalAmount;
      dailyMap.set(k, cur);
    });
    analytics.activeExp.forEach((e) => {
      const cur = dailyMap.get(e.expenseDate) || { online: 0, offline: 0, expense: 0 };
      cur.expense += e.amount;
      dailyMap.set(e.expenseDate, cur);
    });
    const sortedDates = Array.from(dailyMap.entries()).sort((a, b) => b[0].localeCompare(a[0]));
    return {
      title: 'Daily Sales & Expense Summary',
      headers: canViewExpenses
        ? ['Date', 'Online Sales (INR)', 'Offline POS (INR)', 'Total Sales (INR)', 'Expenses (INR)']
        : ['Date', 'Online Sales (INR)', 'Offline POS (INR)', 'Total Sales (INR)'],
      rows: sortedDates.map(([dt, v]) =>
        canViewExpenses
          ? [
              dt,
              v.online.toFixed(2),
              v.offline.toFixed(2),
              (v.online + v.offline).toFixed(2),
              v.expense.toFixed(2),
            ]
          : [dt, v.online.toFixed(2), v.offline.toFixed(2), (v.online + v.offline).toFixed(2)]
      ),
    };
  }, [reportKind, analytics, products, canViewProfit, canViewExpenses]);

  const handleExportCSV = () => {
    downloadCSV(
      `${reportKind}_${startDate}_to_${endDate}.csv`,
      tableSpec.headers,
      tableSpec.rows
    );
  };

  const handleExportPDF = () => {
    const summaryRows: Array<[string, string]> = [];
    if (canViewSales) {
      summaryRows.push(
        ['Online Sales', formatCurrency(analytics.onlineTotal)],
        ['Offline POS Sales', formatCurrency(analytics.offlineTotal)],
        ['Total Sales', formatCurrency(analytics.totalSales)]
      );
    }
    if (canViewExpenses) {
      summaryRows.push(['Recorded Expenses', formatCurrency(analytics.expenseTotal)]);
    }
    if (canViewProfit) {
      summaryRows.push(['Estimated Profit', formatCurrency(analytics.estimatedProfit)]);
    }

    downloadBusinessReportPDF(
      tableSpec.title,
      `Period: ${startDate} to ${endDate}`,
      shop,
      summaryRows,
      tableSpec.headers,
      tableSpec.rows
    );
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Business Reports</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Daily, weekly, and monthly sales, stock valuation, best-sellers, and profit exports
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#0F5132]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228]"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Date Range Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              ['today', 'Daily (Today)'],
              ['weekly', 'Weekly (7 Days)'],
              ['monthly', 'Monthly (This Month)'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => applyPreset(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                preset === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setPreset('custom');
              setStartDate(e.target.value);
            }}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setPreset('custom');
              setEndDate(e.target.value);
            }}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
          />
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {canViewSales && (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Total Sales</p>
              <p className="mt-1 text-xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrency(analytics.totalSales)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Online Sales</p>
              <p className="mt-1 text-xl font-bold text-[#0F5132] font-mono tabular-nums">
                {formatCurrency(analytics.onlineTotal)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Offline POS Sales</p>
              <p className="mt-1 text-xl font-bold text-[#0F5132] font-mono tabular-nums">
                {formatCurrency(analytics.offlineTotal)}
              </p>
            </div>
          </>
        )}
        {canViewExpenses && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Expenses</p>
            <p className="mt-1 text-xl font-bold text-amber-700 font-mono tabular-nums">
              {formatCurrency(analytics.expenseTotal)}
            </p>
          </div>
        )}
        {canViewProfit && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Estimated Profit</p>
            <p
              className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                analytics.estimatedProfit >= 0 ? 'text-[#0F5132]' : 'text-red-700'
              }`}
            >
              {formatCurrency(analytics.estimatedProfit)}
            </p>
          </div>
        )}
      </div>

      {/* Report Type Selector */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {availableReportKinds.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setReportKind(k)}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
              reportKind === k
                ? 'bg-[#0F5132] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Report Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">{tableSpec.title}</h2>
          <span className="text-xs text-slate-500 font-mono">{tableSpec.rows.length} rows</span>
        </div>

        {tableSpec.rows.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">
            No records match the selected date range.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase">
                  {tableSpec.headers.map((h) => (
                    <th key={h} className="py-3 px-4">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tableSpec.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {row.map((cell, ci) => (
                      <td key={ci} className="py-2.5 px-4 font-mono tabular-nums text-slate-800">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
