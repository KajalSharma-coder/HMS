import { Loader2 } from 'lucide-react';
import { classNames } from '../../utils/helpers';

const variants = {
  primary: 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm',
  secondary: 'bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 shadow-sm',
  danger: 'bg-red-600 hover:bg-red-700 text-white shadow-sm',
  ghost: 'bg-transparent hover:bg-gray-100 text-gray-700',
  outline: 'bg-transparent hover:bg-blue-50 text-blue-600 border border-blue-200',
  success: 'bg-green-600 hover:bg-green-700 text-white shadow-sm',
};
const sizes = {
  sm: 'text-xs px-3 py-1.5 rounded-md',
  md: 'text-sm px-4 py-2.5 rounded-lg',
  lg: 'text-base px-6 py-3 rounded-lg',
};

export const Button = ({ children, variant = 'primary', size = 'md', loading, disabled, className, icon: Icon, ...props }) => (
  <button
    disabled={disabled || loading}
    className={classNames(
      'inline-flex items-center justify-center gap-2 font-medium transition-all duration-200',
      'disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2',
      variants[variant], sizes[size], className
    )}
    {...props}
  >
    {loading ? <Loader2 size={16} className="animate-spin" /> : Icon ? <Icon size={16} /> : null}
    {children}
  </button>
);

