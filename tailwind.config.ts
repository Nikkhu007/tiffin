import type { Config } from "tailwindcss";

const shadow = (a: string) => `rgb(var(--shadow-rgb) / ${a})`;
// CSS-variable colours that still support Tailwind opacity modifiers (bg-brand/10).
const v = (name: string) => `color-mix(in srgb, var(${name}) calc(<alpha-value> * 100%), transparent)`;

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      colors: {
        canvas: v("--bg"),
        surface: {
          DEFAULT: v("--surface"),
          2: v("--surface-2"),
        },
        border: v("--border"),
        ink: v("--ink"),
        muted: v("--muted"),
        brand: {
          DEFAULT: v("--brand"),
          hover: v("--brand-hover"),
          soft: v("--brand-soft"),
          bright: v("--brand-bright"),
        },
        "on-brand": v("--on-brand"),
        accent: {
          DEFAULT: v("--accent"),
          soft: v("--accent-soft"),
        },
        danger: v("--danger"),
        warn: v("--warn"),
        success: v("--success"),
      },
      borderRadius: {
        "4xl": "2rem",
      },
      boxShadow: {
        soft: `0 1px 2px ${shadow("0.04")}, 0 4px 12px -2px ${shadow("0.06")}`,
        lift: `0 2px 4px ${shadow("0.05")}, 0 12px 32px -8px ${shadow("0.16")}`,
        brand: `0 6px 16px -6px rgb(194 65 12 / 0.45)`,
      },
    },
  },
  plugins: [],
};

export default config;
