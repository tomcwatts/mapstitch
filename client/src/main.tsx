import { createRoot } from "react-dom/client";
import App from "./App";
import { ThemeProvider, initTheme } from "./lib/theme";
import "./index.css";

const container = document.getElementById("root");
if (!container) throw new Error("Root element not found");

initTheme();
createRoot(container).render(
  <ThemeProvider>
    <App />
  </ThemeProvider>,
);
