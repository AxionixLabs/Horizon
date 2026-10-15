export interface ApiRequest {
  method: string;
  url: URL;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: unknown;
  remoteAddress?: string;
  requestId?: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  contentType?: "text/html";
  contentSecurityPolicy?: string;
}

export interface ApiRoute {
  access?: "admin";
  id: string;
  method: string;
  match(pathname: string): Record<string, string> | undefined;
  handle(request: ApiRequest, params: Record<string, string>): Promise<ApiResponse> | ApiResponse;
}

export interface ResolvedApiRoute {
  access?: "admin";
  handle(request: ApiRequest): Promise<ApiResponse>;
}

export class HttpRouteRegistry {
  private readonly routes = new Map<string, ApiRoute>();

  register(route: ApiRoute): () => void {
    if (this.routes.has(route.id)) throw new Error(`HTTP route '${route.id}' is already registered`);
    this.routes.set(route.id, route);
    return () => this.routes.delete(route.id);
  }

  resolve(method: string, pathname: string): ResolvedApiRoute | undefined {
    for (const route of this.routes.values()) {
      if (route.method !== method) continue;
      const params = route.match(pathname);
      if (params) return { access: route.access, handle: async (request) => route.handle(request, params) };
    }
    return undefined;
  }
}

export function exactPath(path: string): ApiRoute["match"] {
  return (pathname) => pathname === path ? {} : undefined;
}
