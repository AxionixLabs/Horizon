import { join } from "node:path";
import { ThemeCatalog } from "./themes.js";
import { ApiRequestBodyError, exactPath, type HttpRouteRegistry } from "../core/http-routes.js";
import { CatalogError, ReleaseCatalog } from "./catalog.js";
import type { DeskflowUpdateConfig } from "./config.js";
import { InvalidDeskflowManifest } from "./manifest.js";

function failed(error: unknown) {
  if (error instanceof CatalogError) return { status: 409, body: { error: error.message } };
  if (error instanceof InvalidDeskflowManifest) {
    return { status: 400, body: { error: "请检查版本清单，更新说明最多 20 行，每行 1 到 200 字。" } };
  }
  return { status: 503, body: { error: "无法访问 83 的 Iris 共享目录，请检查共享挂载和读写权限。" } };
}

export function registerCatalog(http: HttpRouteRegistry, directory: string, config: DeskflowUpdateConfig, preview = false) {
  const releases = new ReleaseCatalog(directory, config.target);
  const themes = new ThemeCatalog(join(directory, "..", "themes"));
  const removeReleases = register("releases", async () => ({ items: await releases.list() }),
    form => releases.save(String(form.get("version")), form));
  const removeThemes = register("themes", () => themes.list(), form => themes.save(form));
  return () => { removeThemes(); removeReleases(); };

  function register(resource: string, list: () => Promise<object>, save: (form: FormData) => Promise<unknown>) {
    const path = "/api/v1/iris/" + resource;
    const removeList = http.register({
      id: "iris." + resource + ".list", access: "authenticated", method: "GET", match: exactPath(path),
      async handle(request) {
        try {
          const writable = request.principal?.roles.some(role => role === "admin" || role === "super_admin");
          return { status: 200, body: { ...await list(), writable, preview } };
        } catch (error) { return failed(error); }
      },
    });
    const removeSave = http.register({
      id: "iris." + resource + ".edit", access: "admin", method: "POST", match: exactPath(path),
      bodyParser: {
        maxBytes: 201 * 1024 * 1024,
        async parse(body, headers) {
          const type = headers["content-type"];
          if (typeof type !== "string" || !type.startsWith("multipart/form-data;")) {
            throw new ApiRequestBodyError(415, "请选择附件表单。");
          }
          try {
            return await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData();
          } catch { throw new ApiRequestBodyError(400, "附件表单无效。"); }
        },
      },
      async handle(request) {
        if (!(request.body instanceof FormData)) return { status: 400, body: { error: "请检查附件。" } };
        try {
          const item = await save(request.body);
          return { status: 200, body: item };
        } catch (error) { return failed(error); }
      },
    });
    return () => { removeSave(); removeList(); };
  }
}
