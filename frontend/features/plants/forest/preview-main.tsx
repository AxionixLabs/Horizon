import { createRoot } from "react-dom/client";
import { ForestPreview } from "./ForestPreview.js";

const host = document.getElementById("root");
if (!host) throw new Error("预览宿主缺失");
createRoot(host).render(<ForestPreview />);
