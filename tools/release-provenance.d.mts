export declare const PROVENANCE_VERSION: number;
export declare const PRODUCTION_INPUTS: string[];

export interface Provenance {
  version: number;
  hash: string;
  fileCount: number;
}

export declare class StaleArtifactError extends Error {
  constructor(reason: 'missing' | 'malformed' | 'mismatch', message: string);
  reason: 'missing' | 'malformed' | 'mismatch';
}

export declare function collectInputs(
  repoRoot: string,
  inputs?: string[]
): Promise<{ rel: string; abs: string }[]>;

export declare function computeFingerprint(repoRoot: string, inputs?: string[]): Promise<Provenance>;

export declare function embedProvenance(html: string, provenance: Provenance): string;

export declare function readProvenance(html: string, artifactLabel?: string): Provenance;

export declare function assertArtifactIsCurrent(
  repoRoot: string,
  artifactPath: string,
  inputs?: string[]
): Promise<{ hash: string; fileCount: number }>;

export declare function requireCurrentArtifact(
  repoRoot: string,
  artifactPath: string
): Promise<{ hash: string; fileCount: number }>;
