export interface ApiPrincipal {
  kind: "user" | "service";
  id: string;
  username?: string;
  displayName?: string;
  personnelUserId?: string;
  roles: readonly string[];
  groups: readonly string[];
  permissions: readonly string[];
  passwordChangeRequired?: boolean;
}

export interface ApiRequest {
  method: string;
  url: URL;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: unknown;
  remoteAddress?: string;
  requestId?: string;
  signal?: AbortSignal;
  principal?: ApiPrincipal;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  headers?: Readonly<Record<string, string>>;
  contentType?: "text/html" | "application/octet-stream" | "text/event-stream";
  contentSecurityPolicy?: string;
}

export class ApiRequestBodyError extends Error {
  constructor(readonly status: 400 | 413 | 415, message: string) {
    super(message);
  }
}

export interface ApiBodyParser {
  maxBytes: number;
  parse(body: Buffer, headers: ApiRequest["headers"]): Promise<unknown> | unknown;
  /**
   * Optional streaming parser for large request bodies. Routes that implement
   * this hook receive the incoming body as it arrives and can persist it
   * without first buffering the complete request in memory.
   */
  parseStream?(body: AsyncIterable<Uint8Array>, headers: ApiRequest["headers"]): Promise<unknown>;
}

export interface ApiRoute {
  allowPasswordChangeRequired?: boolean;
  /** Whether a visitor account may use this protected route. */
  guestAllowed?: boolean;
  access?: "authenticated" | "admin";
  requiredPermissions?: readonly string[];
  authorize?: (headers: ApiRequest["headers"]) => ApiResponse | undefined;
  bodyParser?: ApiBodyParser;
  id: string;
  method: string;
  match(pathname: string): Record<string, string> | undefined;
  handle(request: ApiRequest, params: Record<string, string>): Promise<ApiResponse> | ApiResponse;
}

export interface ResolvedApiRoute {
  allowPasswordChangeRequired?: boolean;
  guestAllowed?: boolean;
  access?: "authenticated" | "admin";
  requiredPermissions?: readonly string[];
  authorize?: ApiRoute["authorize"];
  bodyParser?: ApiBodyParser;
  handle(request: ApiRequest): Promise<ApiResponse>;
}

export interface RequestAuthenticator {
  authenticate(request: Pick<ApiRequest, "method" | "url" | "headers" | "remoteAddress">): Promise<ApiPrincipal | undefined>;
  authorize(principal: ApiPrincipal | undefined, route: Pick<ResolvedApiRoute, "access" | "requiredPermissions" | "allowPasswordChangeRequired" | "guestAllowed">): ApiResponse | undefined;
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
      if (params) return { access: route.access, requiredPermissions: route.requiredPermissions, allowPasswordChangeRequired: route.allowPasswordChangeRequired, guestAllowed: route.guestAllowed, authorize: route.authorize, bodyParser: route.bodyParser,
        handle: async (request) => route.handle(request, params) };
    }
    return undefined;
  }
}

export function exactPath(path: string): ApiRoute["match"] {
  return (pathname) => pathname === path ? {} : undefined;
}
