import { createRoot } from "react-dom/client";
import "./styles/foundation.css";
import "./features/testing/task-detail-base.css";
import "./styles/platform.css";
import { App } from "./app/App.js";

createRoot(document.getElementById("root")!).render(<App />);
