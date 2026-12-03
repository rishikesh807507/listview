import React from 'react';
import { Wifi, Database, HardDrive, AlertTriangle, Clock } from 'lucide-react';

interface StatusBadgeProps {
  status?: string;
  source?: string;
  lastUpdated?: string;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status = "Cached",
  source = "Local Database",
  lastUpdated,
  className = ""
}) => {
  const lower = (status || "").toLowerCase();
  const isLive = lower.includes("live") && !lower.includes("unavailable");
  const isClosed = lower.includes("closed");
  const isCached = lower.includes("cached") || lower.includes("recent") || lower.includes("verified");
  const isDemo = lower.includes("demo");

  let badgeColor = "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60";
  let dotColor = "bg-amber-500";
  let Icon = Database;

  if (isLive) {
    badgeColor = "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60";
    dotColor = "bg-emerald-500 animate-pulse";
    Icon = Wifi;
  } else if (isClosed) {
    badgeColor = "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700";
    dotColor = "bg-slate-400";
    Icon = Clock;
  } else if (isDemo) {
    badgeColor = "bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60";
    dotColor = "bg-blue-500";
    Icon = HardDrive;
  } else if (!isCached) {
    badgeColor = "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60";
    dotColor = "bg-rose-500";
    Icon = AlertTriangle;
  }

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${badgeColor} ${className}`}
      title={`Source: ${source}${lastUpdated ? ` • Updated: ${lastUpdated}` : ''}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
      <Icon className="w-3.5 h-3.5" />
      <span>{status}</span>
      {source && <span className="opacity-70 text-[10px] hidden sm:inline">({source.split(' ')[0]})</span>}
    </div>
  );
};
