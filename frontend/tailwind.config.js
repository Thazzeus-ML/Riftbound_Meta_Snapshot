/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        plane: '#08090c',
        surface: '#13151b',
        raised: '#1b1e26',
        line: '#2a2d36',
        axis: '#474747',
        ink: '#eef0f4',
        muted: '#9298a6',
        accent: '#338ced',
        gold: '#f2b84b',
        good: '#0aac23',
        warn: '#fbb315',
        bad: '#dc3c3d',
      },
      fontFamily: { sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
      boxShadow: {
        panel: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 10px 30px -12px rgba(0,0,0,0.6)',
        glow: '0 0 0 1px rgba(51,140,237,0.35), 0 8px 24px -8px rgba(51,140,237,0.45)',
      },
      keyframes: {
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
        fadein: { '0%': { opacity: 0, transform: 'translateY(4px)' }, '100%': { opacity: 1, transform: 'none' } },
      },
      animation: { shimmer: 'shimmer 1.4s linear infinite', fadein: 'fadein .25s ease-out both' },
    },
  },
  plugins: [],
}
