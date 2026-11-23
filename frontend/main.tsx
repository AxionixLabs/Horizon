import { createRoot } from "react-dom/client";
import "./styles/foundation.css";
import "./features/testing/task-detail-base.css";
import "./styles/platform.css";
import "./styles/theme-colors.css";
import { App } from "./app/App.js";
import { applyTheme, savedTheme } from "./app/theme.js";

applyTheme(savedTheme());
createRoot(document.getElementById("root")!).render(<App />);
