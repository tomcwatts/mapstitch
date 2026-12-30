const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

const parseHex = (hex: string) => {
  const cleaned = hex.replace("#", "").trim();
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return { r, g, b };
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
};

const toLinear = (value: number) => {
  const srgb = value / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
};

export const getContrastText = (
  hex: string,
  light = "#f8fafc",
  dark = "#0b1020",
) => {
  const rgb = parseHex(hex);
  if (!rgb) return light;
  const luminance =
    0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
  return luminance > 0.62 ? dark : light;
};

export const getAlphaColor = (hex: string, alpha = 1) => {
  const rgb = parseHex(hex);
  if (!rgb) return `rgba(15, 23, 42, ${clamp(alpha)})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${clamp(alpha)})`;
};
