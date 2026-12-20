import type { Config } from "tailwindcss";
import tokens from "./design/tokens.json";

// Every value below comes from design/tokens.json (see app/tokens.css for the
// CSS variables). Add or change a token there, never here.

const px = (value: string) => `${parseFloat(value) / 16}rem`;

const colors = Object.fromEntries(
  tokens.color.tokens.map((token) => [token.name, `var(--${token.name})`]),
);

type TypeStyle = {
  name: string;
  fontSize: string;
  lineHeight: number;
  fontWeight: number;
  letterSpacing?: string;
};

// text-display, text-h1 … text-label: size, line height, weight and tracking together.
const fontSize = Object.fromEntries(
  tokens.type.groups
    .flatMap((group) => group.styles as TypeStyle[])
    .map((style) => [
      style.name,
      [
        px(style.fontSize),
        {
          lineHeight: String(style.lineHeight),
          // Regular-weight styles leave the weight alone, so text-body-sm inside
          // bold text stays bold.
          ...(style.fontWeight !== 400 ? { fontWeight: String(style.fontWeight) } : {}),
          ...(style.letterSpacing ? { letterSpacing: style.letterSpacing } : {}),
        },
      ],
    ]),
) as NonNullable<NonNullable<Config["theme"]>["fontSize"]>;

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors,
      fontSize,
      fontFamily: {
        sans: "var(--font-sans)",
        display: "var(--font-display)",
        mono: "var(--font-mono)",
      },
      // Semantic names, so Tailwind's own rounded-lg / shadow-md keep their
      // values on pages that have not been migrated yet.
      borderRadius: {
        tile: "var(--radius-sm)",
        control: "var(--radius)",
        card: "var(--radius-lg)",
      },
      boxShadow: {
        card: "var(--shadow-sm)",
        raised: "var(--shadow-md)",
        modal: "var(--shadow-lg)",
      },
    },
  },
  plugins: [require("@tailwindcss/typography")],
};
export default config;
