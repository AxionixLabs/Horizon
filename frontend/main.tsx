import { createRoot } from "react-dom/client";
import "virtual:workbench.css";
import "./styles/platform.css";
import { App } from "./app/App.js";

createRoot(document.getElementById("root")!).render(<App />);
