declare module "node:sqlite" {
  export function backup(
    sourceDb: DatabaseSync,
    path: string,
    options?: {
      readonly source?: string;
      readonly target?: string;
      readonly rate?: number;
      readonly progress?: (status: { remainingPages: number; totalPages: number }) => void;
    },
  ): Promise<number>;

  export class DatabaseSync {
    constructor(
      location: string | URL,
      options?: {
        readonly open?: boolean;
        readonly readOnly?: boolean;
        readonly enableForeignKeyConstraints?: boolean;
      },
    );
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
