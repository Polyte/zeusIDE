import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeProject,
  manifestKindForFile,
  parseManifest,
  type ManifestKind,
} from '../src/manifests';

const FIX = path.join(__dirname, 'fixtures', 'manifests');
const read = (name: string) => fs.readFileSync(path.join(FIX, name), 'utf8');
const names = (kind: ManifestKind, file: string) =>
  parseManifest(kind, file, read(file)).dependencies.map((d) => d.name);

describe('manifestKindForFile', () => {
  it('maps filenames to kinds', () => {
    expect(manifestKindForFile('package.json')).toBe('npm');
    expect(manifestKindForFile('requirements.txt')).toBe('pip');
    expect(manifestKindForFile('go.mod')).toBe('go');
    expect(manifestKindForFile('Cargo.toml')).toBe('cargo');
    expect(manifestKindForFile('pom.xml')).toBe('maven');
    expect(manifestKindForFile('Foo.csproj')).toBe('dotnet');
    expect(manifestKindForFile('composer.json')).toBe('composer');
    expect(manifestKindForFile('pubspec.yaml')).toBe('pub');
    expect(manifestKindForFile('index.ts')).toBeNull();
  });
});

describe('parseManifest', () => {
  it('parses package.json (name, entry points, deps + scopes)', () => {
    const info = parseManifest('npm', 'package.json', read('package.json'));
    expect(info.projectName).toBe('demo-app');
    expect(info.entryPoints).toEqual(
      expect.arrayContaining(['dist/index.js', 'dist/index.mjs', 'bin/demo.js']),
    );
    const express = info.dependencies.find((d) => d.name === 'express');
    expect(express).toMatchObject({ scope: 'runtime', version: '^4.19.2' });
    const ts = info.dependencies.find((d) => d.name === 'typescript');
    expect(ts?.scope).toBe('dev');
  });

  it('parses requirements.txt (strips extras, skips options)', () => {
    const deps = names('pip', 'requirements.txt');
    expect(deps).toEqual(['requests', 'flask', 'numpy', 'PyYAML', 'black']);
    const info = parseManifest('pip', 'requirements.txt', read('requirements.txt'));
    expect(info.dependencies.find((d) => d.name === 'requests')?.version).toBe('2.31.0');
    expect(info.dependencies.find((d) => d.name === 'PyYAML')?.version).toBeUndefined();
  });

  it('parses go.mod (module name + block/single requires)', () => {
    const info = parseManifest('go', 'go.mod', read('go.mod'));
    expect(info.projectName).toBe('github.com/example/demo');
    expect(info.dependencies.map((d) => d.name)).toEqual([
      'github.com/gin-gonic/gin',
      'github.com/stretchr/testify',
      'github.com/spf13/cobra',
    ]);
    expect(info.dependencies[0]!.version).toBe('v1.9.1');
  });

  it('parses Cargo.toml (name, inline-table version, dev scope)', () => {
    const info = parseManifest('cargo', 'Cargo.toml', read('Cargo.toml'));
    expect(info.projectName).toBe('demo-crate');
    expect(info.dependencies.find((d) => d.name === 'serde')?.version).toBe('1.0');
    expect(info.dependencies.find((d) => d.name === 'tokio')?.version).toBe('1.37');
    expect(info.dependencies.find((d) => d.name === 'criterion')?.scope).toBe('dev');
  });

  it('parses pom.xml (group:artifact names, test scope => dev)', () => {
    const deps = names('maven', 'pom.xml');
    expect(deps).toContain('org.springframework:spring-core');
    expect(deps).toContain('org.junit.jupiter:junit-jupiter');
    const info = parseManifest('maven', 'pom.xml', read('pom.xml'));
    expect(info.dependencies.find((d) => d.name.endsWith('junit-jupiter'))?.scope).toBe('dev');
  });

  it('parses .csproj PackageReference', () => {
    const deps = names('dotnet', 'Demo.csproj');
    expect(deps).toEqual(['Newtonsoft.Json', 'Serilog']);
    const info = parseManifest('dotnet', 'Demo.csproj', read('Demo.csproj'));
    expect(info.dependencies[0]!.version).toBe('13.0.3');
  });

  it('parses composer.json (skips php platform constraint)', () => {
    const deps = names('composer', 'composer.json');
    expect(deps).not.toContain('php');
    expect(deps).toContain('monolog/monolog');
    expect(deps).toContain('guzzlehttp/guzzle');
    const info = parseManifest('composer', 'composer.json', read('composer.json'));
    expect(info.dependencies.find((d) => d.name === 'phpunit/phpunit')?.scope).toBe('dev');
  });

  it('parses pubspec.yaml (skips flutter/sdk, keeps versions)', () => {
    const info = parseManifest('pub', 'pubspec.yaml', read('pubspec.yaml'));
    expect(info.projectName).toBe('demo_flutter');
    const deps = info.dependencies.map((d) => d.name);
    expect(deps).toContain('http');
    expect(deps).toContain('provider');
    expect(deps).not.toContain('flutter');
    expect(info.dependencies.find((d) => d.name === 'http')?.version).toBe('^1.2.0');
    expect(info.dependencies.find((d) => d.name === 'mockito')?.scope).toBe('dev');
  });
});

describe('analyzeProject', () => {
  it('aggregates every manifest in a workspace without an LLM', () => {
    const overview = analyzeProject(FIX);
    expect(overview.ecosystems).toEqual(
      expect.arrayContaining(['npm', 'pip', 'go', 'cargo', 'maven', 'dotnet', 'composer', 'pub']),
    );
    expect(overview.languages).toEqual(
      expect.arrayContaining(['javascript', 'python', 'go', 'rust', 'java', 'csharp', 'php', 'dart']),
    );
    expect(overview.dependencyNames).toContain('express');
    expect(overview.dependencyNames).toContain('serde');
    expect(overview.entryPoints).toContain('dist/index.js');
    // dependencyNames is sorted + deduped.
    const sorted = [...overview.dependencyNames].sort();
    expect(overview.dependencyNames).toEqual(sorted);
  });
});
