const production = process.env.NODE_ENV === "production";

export default {
  plugins: production
    ? { "@tailwindcss/postcss": { optimize: false }, "./postcss-backdrop-order.cjs": {} }
    : { "@tailwindcss/postcss": {} },
};
