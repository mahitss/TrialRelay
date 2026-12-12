declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(location: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
    readonly isOpen: boolean;
    readonly isTransaction: boolean | undefined;
  }

  export class StatementSync {
    get(...params: readonly unknown[]): unknown;
    all(...params: readonly unknown[]): unknown[];
    run(...params: readonly unknown[]): { changes: number; lastInsertRowid: number | bigint };
  }
}
