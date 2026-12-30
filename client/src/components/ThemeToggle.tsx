import { HugeiconsIcon } from "@hugeicons/react";
import { Moon02Icon, Sun01Icon } from "@hugeicons/core-free-icons";
import { useTheme } from "../lib/theme";

type ThemeToggleProps = {
  className?: string;
};

export default function ThemeToggle({ className = "map-tool-button" }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const nextLabel = isDark ? "Light mode" : "Dark mode";

  return (
    <button
      type="button"
      className={className}
      onClick={toggleTheme}
      aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
      aria-pressed={isDark}
    >
      <HugeiconsIcon
        icon={isDark ? Sun01Icon : Moon02Icon}
        size={16}
        strokeWidth={1.8}
        className="map-tool-icon"
        aria-hidden="true"
        focusable="false"
      />
      <span>{nextLabel}</span>
    </button>
  );
}
