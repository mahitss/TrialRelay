import { lstatSync } from "node:fs";
import path from "node:path";

import { DEMO_FILE_NAME } from "./http-boundary.ts";

export interface PathStat {
  isSymbolicLink(): boolean;
}

export function assertDedicatedDemoFile(
  dataFile: string,
  stat: (file: string) => PathStat = lstatSync,
): void {
  if (path.basename(dataFile) !== DEMO_FILE_NAME || dataFile.includes("\0")) {
    throw new Error("demo_path_rejected");
  }
  try {
    if (stat(dataFile).isSymbolicLink()) {
      throw new Error("demo_path_rejected");
    }
  } catch (error) {
    if (error instanceof Error && error.message === "demo_path_rejected") {
      throw error;
    }
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : "";
    if (code !== "ENOENT") {
      throw new Error("demo_path_rejected", { cause: error });
    }
  }
}
