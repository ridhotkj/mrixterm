/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: "#090b10",
          900: "#0d1117",
          850: "#131822",
          800: "#171d29",
          750: "#1e2636",
          700: "#263044",
          600: "#34415a",
        },
        accent: {
          DEFAULT: "#38bdf8",
          hover: "#0ea5e9",
          muted: "rgba(56, 189, 248, 0.14)",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "Cascadia Code", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
