import { classNames } from '../../utils/helpers';
const variants = {
  success: 'bg-green-100 text-green-800',
  danger: 'bg-red-100 text-red-800',
  warning: 'bg-yellow-100 text-yellow-800',
  info: 'bg-blue-100 text-blue-800',
  gray: 'bg-gray-100 text-gray-700',
  teal: 'bg-teal-100 text-teal-800',
};
export const Badge = ({ children, variant = 'gray', className }) => (
  <span className={classNames('inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium', variants[variant], className)}>
    {children}
  </span>
);

