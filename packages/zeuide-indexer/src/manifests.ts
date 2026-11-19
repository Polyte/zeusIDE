import * as fs from 'node:fs';
import * as path from 'node:path';
import { walkWorkspace, type WalkOptions } from './walker';

export type ManifestKind =
  | 'npm'
  | 'pip'
  | 'go'
  | 'cargo'
  | 'maven'
  | 'dotnet'
  | 'composer'
  | 'pub';

export interface Dependency {
  name: string;
  version?: string;
  scope: 'runtime' | 'dev';
}

export interface ManifestInfo {
  kind: ManifestKind;
  /** Manifest path relative to root (forward slashes) when known. */
  filePath: string;
  /** Primary language implied by the manifest. */
  language: string;
  /** Project/module name if the manifest declares one. */
  projectName?: string;
  /** Declared entry points (main/bin/module paths) when available. */
  entryPoints: string[];
  dependencies: Dependency[];
}

export interface ProjectOverview {
  /** Distinct languages inferred from detected manifests, sorted. */
  languages: string[];
  /** Package managers / ecosystems detected, sorted. */
  ecosystems: ManifestKind[];
  /** Declared entry points across manifests (deduped). */
  entryPoints: string[];
  /** Flattened dependency names across manifests (deduped, sorted). */
  dependencyNames: string[];
  /** Each parsed manifest. */
  manifests: ManifestInfo[];
}

const MANIFEST_LANGUAGE: Record<ManifestKind, string> = {
  npm: 'javascript',
  pip: 'python',
  go: 'go',
  cargo: 'rust',
  maven: 'java',
  dotnet: 'csharp',
  composer: 'php',
  pub: 'dart',
};

/** Map a filename to a manifest kind, or null if it is not a known manifest. */
export function manifestKindForFile(fileName: string): ManifestKind | null {
  const base = path.basename(fileName).toLowerCase();
  if (base === 'package.json') return 'npm';
  if (base === 'requirements.txt') return 'pip';
  if (base === 'go.mod') return 'go';
  if (base === 'cargo.toml') return 'cargo';
  if (base === 'pom.xml') return 'maven';
  if (base === 'composer.json') return 'composer';
  if (base === 'pubspec.yaml' || base === 'pubspec.yml') return 'pub';
  if (base.endsWith('.csproj')) return 'dotnet';
  return null;
}

/** Parse a single manifest's raw text into structured info. */
export function parseManifest(kind: ManifestKind, filePath: string, content: string): ManifestInfo {
  switch (kind) {
    case 'npm':
      return parsePackageJson(filePath, content);
    case 'pip':
      return parseRequirementsTxt(filePath, content);
    case 'go':
      return parseGoMod(filePath, content);
    case 'cargo':
      return parseCargoToml(filePath, content);
    case 'maven':
      return parsePomXml(filePath, content);
    case 'dotnet':
      return parseCsproj(filePath, content);
    case 'composer':
      return parseComposerJson(filePath, content);
    case 'pub':
      return parsePubspec(filePath, content);
  }
}

/**
 * Scan a workspace for manifests (respecting .gitignore + excludes) and build a
 * structured overview. Pure parsing — no LLM, no network.
 */
export function analyzeProject(
  root: string,
  walk?: Omit<WalkOptions, 'root'>,
): ProjectOverview {
  const files = walkWorkspace({ root, ...(walk ?? {}) });
  const manifests: ManifestInfo[] = [];
  for (const f of files) {
    const kind = manifestKindForFile(f.relPath);
    if (!kind) continue;
    let content: string;
    try {
      content = fs.readFileSync(f.absPath, 'utf8');
    } catch {
      continue;
    }
    try {
      manifests.push(parseManifest(kind, f.relPath, content));
    } catch {
      // Malformed manifest: record kind with no deps rather than fail the scan.
      manifests.push({
        kind,
        filePath: f.relPath,
        language: MANIFEST_LANGUAGE[kind],
        entryPoints: [],
        dependencies: [],
      });
    }
  }
  return summarize(manifests);
}

/** Aggregate parsed manifests into a {@link ProjectOverview}. */
export function summarize(manifests: ManifestInfo[]): ProjectOverview {
  const languages = new Set<string>();
  const ecosystems = new Set<ManifestKind>();
  const entryPoints = new Set<string>();
  const depNames = new Set<string>();
  for (const m of manifests) {
    languages.add(m.language);
    ecosystems.add(m.kind);
    for (const e of m.entryPoints) entryPoints.add(e);
    for (const d of m.dependencies) depNames.add(d.name);
  }
  return {
    languages: [...languages].sort(),
    ecosystems: [...ecosystems].sort(),
    entryPoints: [...entryPoints].sort(),
    dependencyNames: [...depNames].sort(),
    manifests,
  };
}

// ---------------------------------------------------------------------------
// Individual parsers
// ---------------------------------------------------------------------------

function parsePackageJson(filePath: string, content: string): ManifestInfo {
  const json = JSON.parse(content) as {
    name?: string;
    main?: string;
    module?: string;
    bin?: string | Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const entryPoints: string[] = [];
  if (typeof json.main === 'string') entryPoints.push(json.main);
  if (typeof json.module === 'string') entryPoints.push(json.module);
  if (typeof json.bin === 'string') entryPoints.push(json.bin);
  else if (json.bin && typeof json.bin === 'object') {
    for (const v of Object.values(json.bin)) entryPoints.push(v);
  }
  const dependencies: Dependency[] = [];
  for (const [name, version] of Object.entries(json.dependencies ?? {})) {
    dependencies.push({ name, version, scope: 'runtime' });
  }
  for (const [name, version] of Object.entries(json.peerDependencies ?? {})) {
    dependencies.push({ name, version, scope: 'runtime' });
  }
  for (const [name, version] of Object.entries(json.devDependencies ?? {})) {
    dependencies.push({ name, version, scope: 'dev' });
  }
  const info: ManifestInfo = {
    kind: 'npm',
    filePath,
    language: 'javascript',
    entryPoints: dedupe(entryPoints),
    dependencies,
  };
  if (json.name) info.projectName = json.name;
  return info;
}

function parseRequirementsTxt(filePath: string, content: string): ManifestInfo {
  const dependencies: Dependency[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    if (line.startsWith('-')) continue; // -r, -e, --hash, etc.
    // name[extras]<op>version  e.g. requests==2.31.0 ; flask>=2 ; numpy~=1.26
    const m = /^([A-Za-z0-9._-]+)(?:\[[^\]]*\])?\s*((?:[<>=!~]=?|===)\s*[^;#]+)?/.exec(line);
    if (!m) continue;
    const name = m[1]!;
    const version = m[2]?.trim().replace(/^[<>=!~]+\s*/, '');
    const dep: Dependency = { name, scope: 'runtime' };
    if (version) dep.version = version;
    dependencies.push(dep);
  }
  return { kind: 'pip', filePath, language: 'python', entryPoints: [], dependencies };
}

function parseGoMod(filePath: string, content: string): ManifestInfo {
  const dependencies: Dependency[] = [];
  let projectName: string | undefined;
  const lines = content.split(/\r?\n/);
  let inBlock = false;
  for (const raw of lines) {
    const line = stripLineComment(raw).trim();
    if (!line) continue;
    if (line.startsWith('module ')) {
      projectName = line.slice('module '.length).trim();
      continue;
    }
    if (line.startsWith('require (')) {
      inBlock = true;
      continue;
    }
    if (inBlock && line === ')') {
      inBlock = false;
      continue;
    }
    if (inBlock) {
      const m = /^(\S+)\s+(\S+)/.exec(line);
      if (m) addGoDep(dependencies, m[1]!, m[2]!);
      continue;
    }
    const single = /^require\s+(\S+)\s+(\S+)/.exec(line);
    if (single) addGoDep(dependencies, single[1]!, single[2]!);
  }
  const info: ManifestInfo = {
    kind: 'go',
    filePath,
    language: 'go',
    entryPoints: [],
    dependencies,
  };
  if (projectName) info.projectName = projectName;
  return info;
}

function addGoDep(deps: Dependency[], name: string, version: string): void {
  deps.push({ name, version, scope: 'runtime' });
}

function parseCargoToml(filePath: string, content: string): ManifestInfo {
  const dependencies: Dependency[] = [];
  let projectName: string | undefined;
  let section = '';
  for (const raw of content.split(/\r?\n/)) {
    const line = stripLineComment(raw).trim();
    if (!line) continue;
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) {
      section = sec[1]!.trim();
      continue;
    }
    const kv = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const value = kv[2]!.trim();
    if (section === 'package' && key === 'name') {
      projectName = stripQuotes(value);
      continue;
    }
    const scope: 'runtime' | 'dev' =
      section === 'dev-dependencies' || section === 'build-dependencies' ? 'dev' : 'runtime';
    if (section === 'dependencies' || section === 'dev-dependencies' || section === 'build-dependencies') {
      let version: string | undefined;
      const simple = stripQuotes(value);
      if (!value.startsWith('{')) {
        version = simple;
      } else {
        const vm = /version\s*=\s*"([^"]+)"/.exec(value);
        if (vm) version = vm[1]!;
      }
      const dep: Dependency = { name: key, scope };
      if (version) dep.version = version;
      dependencies.push(dep);
    }
  }
  const info: ManifestInfo = {
    kind: 'cargo',
    filePath,
    language: 'rust',
    entryPoints: [],
    dependencies,
  };
  if (projectName) info.projectName = projectName;
  return info;
}

function parsePomXml(filePath: string, content: string): ManifestInfo {
  const dependencies: Dependency[] = [];
  const depRe = /<dependency>([\s\S]*?)<\/dependency>/g;
  let m: RegExpExecArray | null;
  while ((m = depRe.exec(content)) !== null) {
    const block = m[1]!;
    const group = /<groupId>([^<]+)<\/groupId>/.exec(block)?.[1]?.trim();
    const artifact = /<artifactId>([^<]+)<\/artifactId>/.exec(block)?.[1]?.trim();
    const version = /<version>([^<]+)<\/version>/.exec(block)?.[1]?.trim();
    const scopeTag = /<scope>([^<]+)<\/scope>/.exec(block)?.[1]?.trim();
    if (!artifact) continue;
    const name = group ? `${group}:${artifact}` : artifact;
    const dep: Dependency = {
      name,
      scope: scopeTag === 'test' || scopeTag === 'provided' ? 'dev' : 'runtime',
    };
    if (version) dep.version = version;
    dependencies.push(dep);
  }
  const projectName = /<artifactId>([^<]+)<\/artifactId>/.exec(content)?.[1]?.trim();
  const info: ManifestInfo = {
    kind: 'maven',
    filePath,
    language: 'java',
    entryPoints: [],
    dependencies,
  };
  if (projectName) info.projectName = projectName;
  return info;
}

function parseCsproj(filePath: string, content: string): ManifestInfo {
  const dependencies: Dependency[] = [];
  const refRe = /<PackageReference\b([^>]*)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = refRe.exec(content)) !== null) {
    const attrs = m[1]!;
    const name = /\bInclude\s*=\s*"([^"]+)"/.exec(attrs)?.[1];
    const version = /\bVersion\s*=\s*"([^"]+)"/.exec(attrs)?.[1];
    if (!name) continue;
    const dep: Dependency = { name, scope: 'runtime' };
    if (version) dep.version = version;
    dependencies.push(dep);
  }
  return {
    kind: 'dotnet',
    filePath,
    language: 'csharp',
    entryPoints: [],
    dependencies,
  };
}

function parseComposerJson(filePath: string, content: string): ManifestInfo {
  const json = JSON.parse(content) as {
    name?: string;
    require?: Record<string, string>;
    'require-dev'?: Record<string, string>;
  };
  const dependencies: Dependency[] = [];
  for (const [name, version] of Object.entries(json.require ?? {})) {
    if (name.toLowerCase() === 'php') continue; // platform constraint, not a package
    dependencies.push({ name, version, scope: 'runtime' });
  }
  for (const [name, version] of Object.entries(json['require-dev'] ?? {})) {
    dependencies.push({ name, version, scope: 'dev' });
  }
  const info: ManifestInfo = {
    kind: 'composer',
    filePath,
    language: 'php',
    entryPoints: [],
    dependencies,
  };
  if (json.name) info.projectName = json.name;
  return info;
}

function parsePubspec(filePath: string, content: string): ManifestInfo {
  const dependencies: Dependency[] = [];
  let projectName: string | undefined;
  let section: 'none' | 'deps' | 'dev' = 'none';
  for (const raw of content.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0) {
      const topKv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (topKv) {
        const key = topKv[1]!;
        if (key === 'name') projectName = topKv[2]!.trim() || undefined;
        section = key === 'dependencies' ? 'deps' : key === 'dev_dependencies' ? 'dev' : 'none';
      } else {
        section = 'none';
      }
      continue;
    }
    if ((section === 'deps' || section === 'dev') && indent === 2) {
      const dm = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (!dm) continue;
      const name = dm[1]!;
      if (name === 'flutter' || name === 'sdk') continue;
      const rawVer = dm[2]!.trim();
      const dep: Dependency = { name, scope: section === 'dev' ? 'dev' : 'runtime' };
      const ver = stripQuotes(rawVer);
      if (ver && !ver.startsWith('{')) dep.version = ver;
      dependencies.push(dep);
    }
  }
  const info: ManifestInfo = {
    kind: 'pub',
    filePath,
    language: 'dart',
    entryPoints: [],
    dependencies,
  };
  if (projectName) info.projectName = projectName;
  return info;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function dedupe(arr: string[]): string[] {
  return [...new Set(arr)];
}

function stripComment(line: string): string {
  const i = line.indexOf('#');
  return i === -1 ? line : line.slice(0, i);
}

function stripLineComment(line: string): string {
  const i = line.indexOf('//');
  return i === -1 ? line : line.slice(0, i);
}

function stripQuotes(value: string): string {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}
