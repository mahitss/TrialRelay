export interface DemoResponse {
  status: number;
  json: Record<string, unknown>;
  correlationId: string | null;
  setCookie: string | null;
}

export class DemoClient {
  cookie = "";
  csrf = "";
  private readonly port: number;

  constructor(port: number) {
    this.port = port;
  }

  origin(): string {
    return `http://127.0.0.1:${String(this.port)}`;
  }

  async open(fixture: string, headers: Record<string, string> = {}): Promise<DemoResponse> {
    const sessionHeaders: Record<string, string> = { ...headers };
    if (this.cookie !== "" && sessionHeaders["cookie"] === undefined) {
      sessionHeaders["cookie"] = this.cookie;
      sessionHeaders["x-csrf-token"] = this.csrf;
    }
    const response = await this.raw("/api/demo/session", "POST", { fixture }, sessionHeaders);
    if (response.status === 200) {
      const token = response.json["csrfToken"];
      this.csrf = typeof token === "string" ? token : "";
      this.cookie = response.setCookie?.split(";")[0] ?? "";
    }
    return response;
  }

  async call(
    pathname: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<DemoResponse> {
    return this.raw(pathname, method, body, {
      cookie: this.cookie,
      "x-csrf-token": this.csrf,
      ...headers,
    });
  }

  async raw(
    pathname: string,
    method: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<DemoResponse> {
    const response = await fetch(`${this.origin()}${pathname}`, {
      method,
      headers: {
        "content-type": "application/json",
        origin: this.origin(),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      json: (await response.json()) as Record<string, unknown>,
      correlationId: response.headers.get("x-correlation-id"),
      setCookie: response.headers.get("set-cookie"),
    };
  }
}

export function errorCode(json: Record<string, unknown>): string {
  const error = json["error"];
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}
