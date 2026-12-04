/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        plane: '#0b0b0b',
        surface: '#191919',
        raised: '#222222',
        line: '#303030',
        axis: '#474747',
        ink: '#efefef',
        muted: '#9c9c9c',
        accent: '#338ced',
        good: '#0aac23',
        warn: '#fbb315',
        bad: '#dc3c3d',
      },
      fontFamily: { sans: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
    },
  },
  plugins: [],
}
