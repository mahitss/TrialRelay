export class OperationalError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "OperationalError";
    this.code = code;
  }
}
