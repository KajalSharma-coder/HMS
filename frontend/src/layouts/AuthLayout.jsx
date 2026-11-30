import { Heart, Shield, Zap, Users } from 'lucide-react';

const features = [
  { icon: Shield, text: 'Secure & HIPAA-ready architecture' },
  { icon: Zap, text: 'Real-time patient tracking & alerts' },
  { icon: Users, text: 'Multi-role access for your entire team' },
];

export const AuthLayout = ({ children }) => (
  <div className="min-h-screen flex">
    {/* Left Panel - Hidden on mobile */}
    <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-blue-800 via-blue-700 to-teal-600 flex-col justify-between p-12 relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute inset-0 opacity-10">
        <div className="absolute top-20 left-20 w-64 h-64 rounded-full bg-white" />
        <div className="absolute bottom-10 right-10 w-96 h-96 rounded-full bg-white" />
      </div>
      {/* Logo */}
      <div className="relative z-10 flex items-center gap-3">
        <div className="p-2.5 bg-white/20 rounded-xl backdrop-blur-sm">
          <Heart size={28} className="text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-white">Smart HMS</h1>
          <p className="text-blue-200 text-xs font-medium">Hospital Management System</p>
        </div>
      </div>
      {/* Center content */}
      <div className="relative z-10">
        <h2 className="text-4xl font-bold text-white mb-4 leading-tight">
          Modern Healthcare,<br />Simplified.
        </h2>
        <p className="text-blue-100 text-lg mb-8 leading-relaxed">
          Manage patients, doctors, appointments, and billing — all in one powerful, easy-to-use platform.
        </p>
        <div className="space-y-4">
          {features.map(({ icon: Icon, text }) => (
            <div key={text} className="flex items-center gap-3">
              <div className="p-2 bg-white/20 rounded-lg"><Icon size={18} className="text-white" /></div>
              <span className="text-blue-100 text-sm">{text}</span>
            </div>
          ))}
        </div>
      </div>
      {/* Bottom stats */}
      <div className="relative z-10 grid grid-cols-3 gap-4 pt-8 border-t border-white/20">
        {[['500+', 'Hospitals'], ['50K+', 'Patients'], ['99.9%', 'Uptime']].map(([val, label]) => (
          <div key={label}>
            <p className="text-2xl font-bold text-white">{val}</p>
            <p className="text-blue-200 text-xs">{label}</p>
          </div>
        ))}
      </div>
    </div>
    {/* Right Panel - Auth Form */}
    <div className="flex-1 flex items-center justify-center p-6 lg:p-12 bg-gray-50">
      <div className="w-full max-w-md">{children}</div>
    </div>
  </div>
);

