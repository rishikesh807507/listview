import React, { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Layers, Search, ArrowRight, ArrowUpDown, Download, Bookmark, Check } from 'lucide-react';
import { fetchStocks, addToWatchlist, StockItem } from '../api/client';

type SortKey = 'symbol' | 'current_price' | 'change_percent' | 'market_cap' | 'pe_ratio' | 'roe' | 'roce';
type QuickFilter = 'all' | 'gainers' | 'losers' | 'value' | 'high_roe';

export const Stocks: React.FC = () => {
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('market_cap');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [bookmarked, setBookmarked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetchStocks({
          sector: sectorFilter !== 'all' ? sectorFilter : undefined,
          search: search.trim() || undefined
        });
        if (active) setStocks(res || []);
      } catch (err) {
        console.error(err);
      } finally {
        if (active) setLoading(false);
      }
    }, search ? 250 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [sectorFilter, search]);

  const displayedStocks = useMemo(() => {
    const filtered = stocks.filter((s) => {
      if (quickFilter === 'gainers') return (s.change_percent ?? 0) > 0 && (s.current_price ?? 0) > 0;
      if (quickFilter === 'losers') return (s.change_percent ?? 0) < 0 && (s.current_price ?? 0) > 0;
      if (quickFilter === 'value') return (s.pe_ratio ?? 0) > 0 && (s.pe_ratio ?? 999) < 25;
      if (quickFilter === 'high_roe') return (s.roe ?? 0) >= 15;
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortKey === 'symbol') {
        return sortDir === 'asc' ? a.symbol.localeCompare(b.symbol) : b.symbol.localeCompare(a.symbol);
      }
      const va = a[sortKey];
      const vb = b[sortKey];
      const numA = va !== null && va !== undefined ? Number(va) : -Infinity;
      const numB = vb !== null && vb !== undefined ? Number(vb) : -Infinity;
      return sortDir === 'asc' ? numA - numB : numB - numA;
    });
  }, [stocks, quickFilter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'symbol' ? 'asc' : 'desc');
    }
  };

  const handleBookmark = async (symbol: string) => {
    try {
      await addToWatchlist(symbol);
      setBookmarked((prev) => ({ ...prev, [symbol]: true }));
    } catch (err) {
      console.error('Watchlist add failed', err);
    }
  };

  const handleExportCSV = () => {
    if (displayedStocks.length === 0) return;
    const headers = ['Symbol', 'Company', 'Sector', 'Price', 'Change%', 'MarketCap_Cr', 'PE', 'ROE%', 'ROCE%', '52W_Low', '52W_High'];
    const rows = displayedStocks.map((s) => [
      s.symbol,
      `"${(s.name || '').replace(/"/g, '""')}"`,
      `"${(s.sector || '').replace(/"/g, '""')}"`,
      s.current_price ?? '',
      s.change_percent ?? '',
      s.market_cap ?? '',
      s.pe_ratio ?? '',
      s.roe ?? '',
      s.roce ?? '',
      s.low_52w ?? '',
      s.high_52w ?? ''
    ].join(','));
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `listview_stocks_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">Indian Equity Stocks Catalog</h1>
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-full tabular-nums">
                {displayedStocks.length} Shown
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Active NSE &amp; BSE tracked companies with instant client-side sorting, screening pills, and CSV export.
            </p>
          </div>

          {/* Search, Sector & CSV Export */}
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium"
            >
              <option value="all">All Sectors</option>
              <option value="IT">IT</option>
              <option value="Banking">Banking</option>
              <option value="Finance">Finance</option>
              <option value="Automobile">Automobile</option>
              <option value="Energy">Energy</option>
              <option value="Pharma">Pharma</option>
              <option value="FMCG">FMCG</option>
              <option value="Consumer Durables">Consumer Durables</option>
              <option value="Infrastructure">Infrastructure</option>
              <option value="Metals">Metals</option>
              <option value="Telecom">Telecom</option>
              <option value="Real Estate">Real Estate</option>
              <option value="Chemicals">Chemicals</option>
            </select>

            <div className="relative w-48 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search symbol or name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full text-xs pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <button
              onClick={handleExportCSV}
              disabled={displayedStocks.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold transition-colors"
              title="Export filtered table to CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Quick Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">Quick Filter:</span>
          {([
            { id: 'all', label: 'All Stocks' },
            { id: 'gainers', label: 'Gainers' },
            { id: 'losers', label: 'Losers' },
            { id: 'value', label: 'Value (P/E < 25)' },
            { id: 'high_roe', label: 'High ROE (≥ 15%)' },
          ] as { id: QuickFilter; label: string }[]).map((pill) => (
            <button
              key={pill.id}
              onClick={() => setQuickFilter(pill.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                quickFilter === pill.id
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Stocks Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        {loading ? (
          <div className="flex items-center justify-center p-12">
            <div className="w-6 h-6 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin"></div>
          </div>
        ) : displayedStocks.length === 0 ? (
          <div className="text-center py-12 text-slate-500 dark:text-slate-400 text-xs space-y-2">
            <p>No stocks found matching the selected filter.</p>
            {(sectorFilter !== 'all' || search.trim() || quickFilter !== 'all') && (
              <button
                onClick={() => {
                  setSectorFilter('all');
                  setQuickFilter('all');
                  setSearch('');
                }}
                className="px-3 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md font-semibold"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase font-semibold border-b border-slate-100 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('symbol')}>
                    <span className="inline-flex items-center gap-1">Company <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('current_price')}>
                    <span className="inline-flex items-center justify-end gap-1">Price (₹) <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('change_percent')}>
                    <span className="inline-flex items-center justify-end gap-1">Change <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('market_cap')}>
                    <span className="inline-flex items-center justify-end gap-1">Mkt Cap (Cr) <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('pe_ratio')}>
                    <span className="inline-flex items-center justify-end gap-1">P/E <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('roe')}>
                    <span className="inline-flex items-center justify-end gap-1">ROE <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right cursor-pointer hover:text-slate-800 dark:hover:text-white select-none" onClick={() => toggleSort('roce')}>
                    <span className="inline-flex items-center justify-end gap-1">ROCE <ArrowUpDown className="w-3 h-3 opacity-60" /></span>
                  </th>
                  <th className="py-3 px-4 text-right">52W Range</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {displayedStocks.map((s) => {
                  const hasPrice = s.current_price !== null && s.current_price !== undefined && s.current_price > 0;
                  const changeVal = s.change;
                  const pctVal = s.change_percent;
                  const hasChange = hasPrice && changeVal !== null && changeVal !== undefined;
                  const isUp = hasChange && changeVal > 0;
                  const isDown = hasChange && changeVal < 0;
                  const isSaved = bookmarked[s.symbol];

                  return (
                    <tr key={s.symbol} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4">
                        <Link to={`/stocks/${s.symbol}`} className="font-bold text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400 text-sm block">
                          {s.symbol}
                        </Link>
                        <span className="text-[11px] text-slate-400 font-normal">{s.name} • {s.sector || 'Mainboard'}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-extrabold text-slate-900 dark:text-white text-sm">
                        {hasPrice ? (
                          `₹${Number(s.current_price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500 font-medium text-xs" title="Awaiting market session quote">
                            Awaiting Quote
                          </span>
                        )}
                      </td>
                      <td className={`py-3 px-4 text-right font-bold ${isUp ? 'text-emerald-600 dark:text-emerald-400' : isDown ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500 font-normal'}`}>
                        {hasChange ? (
                          `${isUp ? '+' : ''}${Number(changeVal).toFixed(2)} (${(pctVal ?? 0) > 0 ? '+' : ''}${Number(pctVal ?? 0).toFixed(2)}%)`
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-700 dark:text-slate-300 font-semibold">
                        {s.market_cap && s.market_cap > 0 ? `₹${Number(s.market_cap).toLocaleString('en-IN')} Cr` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-800 dark:text-slate-200 font-medium">
                        {s.pe_ratio && s.pe_ratio > 0 ? `${Number(s.pe_ratio).toFixed(1)}x` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-emerald-600 dark:text-emerald-400 font-bold">
                        {s.roe && s.roe !== 0 ? `${Number(s.roe).toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-800 dark:text-slate-200 font-semibold">
                        {s.roce && s.roce !== 0 ? `${Number(s.roce).toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-slate-600 dark:text-slate-400 text-[11px] whitespace-nowrap">
                        {s.low_52w && s.high_52w && s.low_52w > 0 && s.high_52w > 0 ? (
                          `₹${Number(s.low_52w).toLocaleString('en-IN')} – ₹${Number(s.high_52w).toLocaleString('en-IN')}`
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => handleBookmark(s.symbol)}
                            className={`p-1.5 rounded transition-colors ${
                              isSaved
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400'
                            }`}
                            title={isSaved ? 'Added to Watchlist' : 'Add to Watchlist'}
                          >
                            {isSaved ? <Check className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                          </button>
                          <Link
                            to={`/stocks/${s.symbol}`}
                            className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                          >
                            <span>Analyze</span>
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
