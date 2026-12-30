import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type Theme = "light" | "dark";

type ThemeContextValue = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  isUserPreference: boolean;
  clearThemePreference: () => void;
};

const STORAGE_KEY = "mapstitch.theme";
const ThemeContext = createContext<ThemeContextValue | null>(null);
const THEME_COLORS: Record<Theme, string> = {
  light: "#ffffff",
  dark: "#0f172a",
};

function getStoredTheme(): Theme | null {
  if (typeof window === "undefined") return null;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  return stored === "light" || stored === "dark" ? stored : null;
}

function getSystemTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function resolveTheme(): Theme {
  return getStoredTheme() ?? getSystemTheme();
}

function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
  if (meta) {
    meta.content = THEME_COLORS[theme];
  } else {
    const next = document.createElement("meta");
    next.name = "theme-color";
    next.content = THEME_COLORS[theme];
    document.head.appendChild(next);
  }
}

export function initTheme() {
  applyTheme(resolveTheme());
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => resolveTheme());
  const [isUserPreference, setIsUserPreference] = useState<boolean>(() => getStoredTheme() !== null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (isUserPreference) return undefined;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setThemeState(media.matches ? "dark" : "light");
    if (media.addEventListener) {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, [isUserPreference]);

  const setTheme = (next: Theme) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    setIsUserPreference(true);
    setThemeState(next);
  };

  const toggleTheme = () => {
    setTheme(theme === "dark" ? "light" : "dark");
  };

  const clearThemePreference = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    setIsUserPreference(false);
    setThemeState(getSystemTheme());
  };

  const value: ThemeContextValue = {
    theme,
    setTheme,
    toggleTheme,
    isUserPreference,
    clearThemePreference,
  };

  return createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
