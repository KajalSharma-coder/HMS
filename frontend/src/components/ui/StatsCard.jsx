import { TrendingUp, TrendingDown } from 'lucide-react';
import { classNames } from '../../utils/helpers';

export const StatsCard = ({ title, value, icon: Icon, iconColor = 'text-blue-600', iconBg = 'bg-blue-50', trend, trendLabel, loading }) => {
  if (loading) return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 animate-pulse">
      <div className="h-4 bg-gray-200 rounded w-24 mb-3" />
      <div className="h-8 bg-gray-200 rounded w-16 mb-2" />
      <div className="h-3 bg-gray-100 rounded w-20" />
    </div>
  );
  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 hover:shadow-md transition-shadow">
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-medium text-gray-500">{title}</p>
        <div className={classNames('p-2.5 rounded-xl', iconBg)}>
          {Icon && <Icon size={20} className={iconColor} />}
        </div>
      </div>
      <p className="text-2xl font-bold text-gray-900 mb-1">{value ?? 0}</p>
      {trendLabel && (
        <div className="flex items-center gap-1">
          {trend > 0 ? <TrendingUp size={14} className="text-green-500" /> : trend < 0 ? <TrendingDown size={14} className="text-red-500" /> : null}
          <p className="text-xs text-gray-500">{trendLabel}</p>
        </div>
      )}
    </div>
  );
};

