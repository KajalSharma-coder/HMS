import { useId } from 'react';
import { classNames } from '../../utils/helpers';

export const Input = ({ label, error, helperText, leftIcon: LeftIcon, rightIcon: RightIcon, className, id, ...props }) => {
  const generatedId = useId();
  const inputId = id || generatedId;
  const messageId = `${inputId}-message`;
  const message = error || helperText;
  const describedBy = [props['aria-describedby'], message ? messageId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1">
      {label && <label htmlFor={inputId} className="block text-sm font-medium text-gray-700">{label}</label>}
      <div className="relative">
        {LeftIcon && (
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <LeftIcon size={16} className="text-gray-400" />
          </div>
        )}
        <input
          {...props}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={classNames(
            'w-full py-2.5 text-gray-900 bg-white border rounded-lg text-sm',
            'focus:outline-none focus:ring-2 focus:border-transparent transition-all duration-200 placeholder-gray-400',
            error ? 'border-red-300 focus:ring-red-500' : 'border-gray-200 focus:ring-blue-500',
            LeftIcon ? 'pl-10' : 'pl-3.5',
            RightIcon ? 'pr-10' : 'pr-3.5',
            className
          )}
        />
        {RightIcon && (
          <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none" aria-hidden="true">
            <RightIcon size={16} className="text-gray-400" />
          </div>
        )}
      </div>
      {message && <p id={messageId} role={error ? 'alert' : undefined} className={`text-xs ${error ? 'text-red-600' : 'text-gray-500'}`}>{message}</p>}
    </div>
  );
};

