#!/usr/bin/env node
// Bundle Coval's per-resource OpenAPI v1 specs into a single combined spec.
//
// Source: dist/openapi-specs/*-v1.yaml from the verified backend publication
//         (override via COVAL_SPECS_DIR), plus the frozen legacy specs in
//         legacy-specs/ (override via COVAL_LEGACY_SPECS_DIR).
// Output: dist/coval-openapi.yaml in the SDK repo.
//
// Legacy specs describe paths the API still serves but the public catalog no
// longer publishes (see legacy-specs/README.md). They keep the published SDK
// surfaces for those paths. Canonical specs win: a legacy path or tag
// definition that a canonical spec also defines is dropped from the legacy
// spec. Legacy operations keep their tags, so they stay in the same API classes.
//
// Workflow:
//   1. Read each *-v1.yaml from the specs dir, then each legacy spec.
//   2. Scan for duplicate operationIds across specs (OpenAPI requires uniqueness).
//      When duplicates appear, rename the conflicting operations by prefixing
//      with the spec's slug (e.g. listMetrics in simulations-v1 becomes
//      simulations_listMetrics). The first occurrence wins; later occurrences
//      get renamed.
//   3. Write the (possibly rewritten) specs to a temp dir.
//   4. Invoke `redocly join` on the temp specs to merge paths, components,
//      tags into a single bundle. Components get prefixed by the source title
//      to avoid schema-name collisions.
//
// Published cross-file refs use public filenames; map them to the verified
// canonical filenames before consolidation.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(__dirname, '..');
const SOURCE_DIR =
  process.env.COVAL_SPECS_DIR || resolve(repoRoot, 'dist/openapi-specs');
const LEGACY_DIR = process.env.COVAL_LEGACY_SPECS_DIR || resolve(repoRoot, 'legacy-specs');
const OUT_DIR = resolve(repoRoot, 'dist');
const OUTPUT = join(OUT_DIR, 'coval-openapi.yaml');
const CANONICAL_SERVER = 'https://api.coval.dev/v1';
const ALLOWED_SOURCE_SERVERS = new Set([
  'https://api.coval.dev',
  CANONICAL_SERVER,
]);

if (!existsSync(SOURCE_DIR) || !statSync(SOURCE_DIR).isDirectory()) {
  console.error(`✗ Specs directory not found: ${SOURCE_DIR}`);
  console.error('  Set COVAL_SPECS_DIR to explicit verified or synthetic specs for offline generation.');
  process.exit(1);
}

// A missing legacy dir would silently drop published SDK surfaces, so it is
// an error rather than an empty list.
if (!existsSync(LEGACY_DIR) || !statSync(LEGACY_DIR).isDirectory()) {
  console.error(`✗ Legacy specs directory not found: ${LEGACY_DIR}`);
  process.exit(1);
}

const listSpecs = (dir) => readdirSync(dir).filter((f) => f.endsWith('-v1.yaml')).sort();
const canonicalFiles = listSpecs(SOURCE_DIR);
const legacyFiles = listSpecs(LEGACY_DIR);

if (canonicalFiles.length === 0) {
  console.error(`✗ No *-v1.yaml files found in ${SOURCE_DIR}`);
  process.exit(1);
}

console.log(`Found ${canonicalFiles.length} specs in ${SOURCE_DIR}`);
console.log(`Found ${legacyFiles.length} legacy specs in ${LEGACY_DIR}`);

// Legacy sources keep their docs filename, so the slug used for operationId
// conflict renames (for example simulations_listMetrics) matches the names the
// SDKs published before those specs left the catalog.
const sources = [
  ...canonicalFiles.map((filename) => ({
    key: filename,
    filename,
    filepath: join(SOURCE_DIR, filename),
    legacy: false,
  })),
  ...legacyFiles.map((filename) => ({
    key: `legacy/${filename}`,
    filename,
    filepath: join(LEGACY_DIR, filename),
    legacy: true,
  })),
];

const HTTP_METHODS = new Set([
  'get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace',
]);

const slugFromFile = (filename) => basename(filename, '.yaml').replace(/-v1$/, '');

const publishedFilenames = new Map(
  canonicalFiles.map((filename) => [`${slugFromFile(filename)}.yaml`, filename]),
);
const rewritePublishedRefs = (node, seen = new WeakSet()) => {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (typeof node.$ref === 'string') {
    const separator = node.$ref.indexOf('#');
    const document = separator < 0 ? node.$ref : node.$ref.slice(0, separator);
    const fragment = separator < 0 ? '' : node.$ref.slice(separator);
    const prefix = document.startsWith('./') ? './' : '';
    const target = publishedFilenames.get(document.slice(prefix.length));
    if (target) node.$ref = `${prefix}${target}${fragment}`;
  }
  for (const value of Object.values(node)) rewritePublishedRefs(value, seen);
};

// Emit referenced contracts before their consumers. Otherwise imported copies
// win openapi-generator's inline-schema deduplication and rename existing models.
const documents = new Map(sources.map((source) => [source.key, parse(readFileSync(source.filepath, 'utf8'))]));
const canonicalSources = new Map(sources.filter((source) => !source.legacy).map((source) => [source.filename, source]));
const orderedSources = [];
const visited = new Set();
const visitSource = (source) => {
  if (visited.has(source.key)) return;
  visited.add(source.key);
  const doc = documents.get(source.key);
  rewritePublishedRefs(doc);
  const seenNodes = new WeakSet();
  const visitRefs = (node) => {
    if (!node || typeof node !== 'object' || seenNodes.has(node)) return;
    seenNodes.add(node);
    if (typeof node.$ref === 'string') {
      const document = node.$ref.split('#', 1)[0].replace(/^\.\//, '');
      const dependency = canonicalSources.get(document);
      if (dependency) visitSource(dependency);
    }
    for (const value of Object.values(node)) visitRefs(value);
  };
  visitRefs(doc);
  orderedSources.push(source);
};
for (const source of sources) visitSource(source);

// The frozen legacy files stay byte-for-byte copies; these corrections apply
// where they misdescribe what the API serves. Each one asserts the frozen
// shape first, so a changed source fails instead of being silently patched.
const LEGACY_SCHEMA_CORRECTIONS = {
  'simulations-v1.yaml': [
    {
      // GET /simulations/{id} returns fractional seconds, such as 0.7229343.
      schema: 'TranscriptMessage',
      properties: {
        start_offset: {
          frozen: { type: 'integer', description: 'Start offset in milliseconds' },
          corrected: { type: 'number', description: 'Start offset in seconds from the beginning of the conversation', example: 0.0 },
        },
        end_offset: {
          frozen: { type: 'integer', description: 'End offset in milliseconds' },
          corrected: { type: 'number', description: 'End offset in seconds from the beginning of the conversation', example: 2.5 },
        },
      },
    },
  ],
};

const applyLegacyCorrections = (doc, filename) => {
  if (filename === 'monitors-v1.yaml') {
    const create = doc.paths?.['/monitors']?.post?.responses;
    const update = doc.paths?.['/monitors/{monitor_id}']?.patch?.responses;
    if (create?.['409']?.description !== 'Monitor name conflict'
        || create['409'].content?.['application/json']?.example?.error?.code !== 'ALREADY_EXISTS'
        || update?.['409']?.description !== 'Monitor name conflict') {
      throw new Error('Legacy monitor conflicts no longer match their frozen source');
    }
    delete create['409'];
    update['409'].description = 'The monitor changed since the supplied expected_update_time. Read it again before retrying.';
  }
  for (const { schema, properties } of LEGACY_SCHEMA_CORRECTIONS[filename] ?? []) {
    const target = doc.components?.schemas?.[schema]?.properties;
    for (const [name, { frozen, corrected }] of Object.entries(properties)) {
      const current = target?.[name];
      if (!current || current.type !== frozen.type || current.description !== frozen.description) {
        console.error(`Legacy correction for ${filename} ${schema}.${name} no longer matches its frozen source`);
        process.exit(1);
      }
      target[name] = corrected;
      console.log(`Corrected legacy ${filename} ${schema}.${name}: ${frozen.type} -> ${corrected.type}`);
    }
  }
};

// openapi-generator's Python client turns an object schema whose oneOf/anyOf
// branches only list required properties into a model with no fields, which
// then rejects every valid payload. Those branches only constrain which
// optional properties accompany each other, so drop them before generation.
const requiredOnlyBranch = (branch) =>
  branch !== null
  && typeof branch === 'object'
  && Object.keys(branch).length > 0
  && Object.keys(branch).every((key) => key === 'required' || key === 'description');

const dropRequiredOnlyCompositions = (doc, key) => {
  const schemas = doc.components?.schemas ?? {};
  const normalized = new Set();
  for (const [name, schema] of Object.entries(schemas)) {
    if (!schema?.properties) continue;
    for (const composition of ['oneOf', 'anyOf']) {
      const branches = schema[composition];
      if (Array.isArray(branches) && branches.length > 0 && branches.every(requiredOnlyBranch)) {
        delete schema[composition];
        normalized.add(`#/components/schemas/${name}`);
        console.log(`Dropped required-only ${composition} from ${key} ${name}`);
      }
    }
  }
  // The generators treated properties referencing a composed schema as
  // nullable, and the API accepts null there (a PATCH null clears the value).
  // Keep that public type when the composition is dropped.
  for (const schema of Object.values(schemas)) {
    for (const property of Object.values(schema?.properties ?? {})) {
      const refs = [property?.$ref, ...(property?.allOf ?? []).map((part) => part?.$ref)];
      if (refs.some((ref) => normalized.has(ref)) && property.nullable === undefined) {
        property.nullable = true;
      }
    }
  }
};

const seenOperationIds = new Map();
const renamed = [];
const normalizedPaths = [];
const canonicalPaths = new Set();
const canonicalTags = new Set();
const droppedLegacyPaths = [];
const droppedLegacyTags = [];
const tmpFiles = new Map();

const tmpRoot = mkdtempSync(join(tmpdir(), 'coval-sdk-bundle-'));
process.once('exit', () => rmSync(tmpRoot, { recursive: true, force: true }));

for (const { key, filename, legacy } of sources) {
  const doc = documents.get(key);
  const slug = slugFromFile(filename);
  if (legacy) applyLegacyCorrections(doc, filename);
  if (key === 'metrics-v1.yaml') {
    // SDK consumers also construct models and read responses from older servers.
    // Those metric model objects predate the supported_surfaces field.
    const model = doc.components?.schemas?.MetricModelResource;
    if (Array.isArray(model?.required)) {
      model.required = model.required.filter((name) => name !== 'supported_surfaces');
    }
  }
  dropRequiredOnlyCompositions(doc, key);

  const sourceServers = (doc.servers ?? []).map((server) => server?.url).filter(Boolean);
  const unexpectedServers = sourceServers.filter((url) => !ALLOWED_SOURCE_SERVERS.has(url));
  if (unexpectedServers.length > 0) {
    console.error(`Unexpected server URL in ${filename}: ${unexpectedServers.join(', ')}`);
    process.exit(1);
  }

  const paths = {};
  for (const [pathKey, pathItem] of Object.entries(doc.paths ?? {})) {
    const normalized = pathKey === '/v1'
      ? '/'
      : pathKey.startsWith('/v1/')
        ? pathKey.slice(3)
        : pathKey;
    if (Object.hasOwn(paths, normalized)) {
      console.error(`Path collision in ${key}: ${pathKey} normalizes to ${normalized}`);
      process.exit(1);
    }
    if (legacy && canonicalPaths.has(normalized)) {
      droppedLegacyPaths.push({ key, path: normalized });
      continue;
    }
    if (!legacy) canonicalPaths.add(normalized);
    paths[normalized] = pathItem;
    if (normalized !== pathKey) {
      normalizedPaths.push({ key, from: pathKey, to: normalized });
    }
  }
  doc.paths = paths;
  doc.servers = [{ url: CANONICAL_SERVER }];

  const tags = [];
  for (const tag of doc.tags ?? []) {
    if (legacy && canonicalTags.has(tag.name)) {
      droppedLegacyTags.push({ key, tag: tag.name });
      continue;
    }
    if (!legacy) canonicalTags.add(tag.name);
    tags.push(tag);
  }
  if (doc.tags) doc.tags = tags;

  for (const [pathKey, pathItem] of Object.entries(doc.paths ?? {})) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method)) continue;
      const opId = operation?.operationId;
      if (!opId) continue;

      const previous = seenOperationIds.get(opId);
      if (previous === undefined) {
        seenOperationIds.set(opId, key);
        continue;
      }
      if (previous === key) continue;

      const newId = `${slug}_${opId}`;
      operation.operationId = newId;
      seenOperationIds.set(newId, key);
      renamed.push({ key, from: opId, to: newId, pathKey, method });
    }
  }

  const tmpFile = join(tmpRoot, legacy ? `legacy-${filename}` : filename);
  // Redocly mutates local refs while prefixing components. YAML aliases would
  // make it prefix a shared response repeatedly, producing dangling refs.
  writeFileSync(tmpFile, stringify(JSON.parse(JSON.stringify(doc))));
  tmpFiles.set(key, tmpFile);
}

if (renamed.length > 0) {
  console.log('\nResolved operationId conflicts:');
  for (const r of renamed) {
    console.log(`  ${r.key}: ${r.method.toUpperCase()} ${r.pathKey} → ${r.from} → ${r.to}`);
  }
}

if (droppedLegacyPaths.length > 0) {
  console.log('\nDropped legacy paths that a canonical spec defines:');
  for (const dropped of droppedLegacyPaths) {
    console.log(`  ${dropped.key}: ${dropped.path}`);
  }
}

if (droppedLegacyTags.length > 0) {
  console.log('\nDropped legacy tag definitions that a canonical spec defines:');
  for (const dropped of droppedLegacyTags) {
    console.log(`  ${dropped.key}: ${dropped.tag}`);
  }
}

if (normalizedPaths.length > 0) {
  console.log('\nNormalized version-prefixed paths for the canonical /v1 server:');
  for (const path of normalizedPaths) {
    console.log(`  ${path.key}: ${path.from} -> ${path.to}`);
  }
}

mkdirSync(OUT_DIR, { recursive: true });

const redocly = join(repoRoot, 'scripts', 'node_modules', '.bin', 'redocly');
if (!existsSync(redocly)) {
  console.error('Redocly CLI is not installed. Run `npm ci --prefix scripts`.');
  process.exit(1);
}
// An argument array, not a shell string, so no path needs quoting or escaping.
const args = [
  'join',
  ...orderedSources.map((source) => tmpFiles.get(source.key)),
  '-o',
  OUTPUT,
  '--prefix-components-with-info-prop=title',
  // Legacy specs reuse canonical tag names (Audio, Metric Outputs) so their
  // operations stay in the same API classes. x-tagGroups cannot hold one tag in
  // two groups, and openapi-generator ignores them.
  '--without-x-tag-groups',
];

try {
  execFileSync(redocly, args, { stdio: 'inherit', cwd: repoRoot });
} catch (err) {
  console.error(`\n✗ redocly join failed (exit ${err.status})`);
  process.exit(err.status ?? 1);
}

// Retain published model exports independently of current operation schemas.
const bundled = parse(readFileSync(OUTPUT, 'utf8'));
const personaModels = parse(readFileSync(join(repoRoot, 'legacy-specs', 'persona-models.yaml'), 'utf8'));
bundled.components ??= {};
bundled.components.schemas ??= {};
for (const [name, schema] of Object.entries(personaModels)) {
  bundled.components.schemas[name] ??= schema;
}

// Keep the existing operation request names when the body becomes a union.
for (const [path, bodyName, parameterName] of [
  ['/agents', 'CreateAgentBody', 'covalAgentsAPICreateAgentRequest'],
  ['/personas', 'CreatePersonaBody', 'covalPersonasAPICreatePersonaRequest'],
  ['/test-sets', 'CreateTestSetBody', 'testSetsAPICreateTestSetRequest'],
]) {
  const operation = bundled.paths[path]?.post;
  const json = operation?.requestBody?.content?.['application/json'];
  const branches = json?.schema?.oneOf;
  if (!Array.isArray(branches)) continue;
  const keyed = branches.find((branch) => /\/Keyed(?:Agent|Persona|TestSet)Request$|_Keyed(?:Agent|Persona|TestSet)Request$/.test(branch.$ref ?? ''));
  if (!keyed || branches.length !== 2 || bundled.components.schemas[bodyName]) {
    throw new Error(`Unexpected create request schema for ${path}`);
  }
  bundled.components.schemas[bodyName] = json.schema;
  json.schema = { $ref: `#/components/schemas/${bodyName}` };
  operation['x-codegen-request-body-name'] = parameterName;
}
writeFileSync(OUTPUT, stringify(bundled));

console.log(`\n✓ Bundled spec → ${OUTPUT}`);
